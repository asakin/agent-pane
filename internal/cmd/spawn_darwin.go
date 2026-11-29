//go:build darwin

package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"syscall"
	"time"

	"github.com/asakin/agent-pane/internal/herdrcore"
	"github.com/asakin/agent-pane/internal/peercred"
	"github.com/aymanbagabas/go-pty"
	"github.com/spf13/cobra"
)

type spawnRequest struct {
	Path string   `json:"path"`
	Args []string `json:"args"`
	Env  []string `json:"env"`
	Dir  string   `json:"dir"`
	// Run asks for the command to run with no terminal, its output
	// returned in spawnExit, instead of on the terminal sent with the
	// request.
	Run bool `json:"run,omitempty"`
}

type spawnAck struct {
	OK    bool   `json:"ok"`
	Error string `json:"error"`
	// PID is the started command's process id.
	PID int `json:"pid,omitempty"`
}

type spawnExit struct {
	Exit int `json:"exit"`
	// Output is a Run command's combined output.
	Output string `json:"output,omitempty"`
}

func spawnSocketPath() string {
	return dataDir + "/spawn.sock"
}

func NewCmdSpawn() *cobra.Command {
	return &cobra.Command{
		Use:    "spawn",
		Hidden: true,
		RunE: func(cmd *cobra.Command, args []string) error {
			return serveSpawnSocket(context.Background(), spawnSocketPath())
		},
	}
}

func startPty(tty pty.Pty, cmd *pty.Cmd, extra *os.File) (func() error, int, error) {
	return dialSpawn(spawnSocketPath(), tty, cmd, extra)
}

// dialSpawn hands the terminal, and the page channel when there is one, to
// the spawn agent, which starts cmd with them as its tty and fd 3. It
// returns the wait and the command's pid (0 from an older spawn agent).
func dialSpawn(path string, tty pty.Pty, cmd *pty.Cmd, extra *os.File) (func() error, int, error) {
	// The helper writes the child's stdout through this fd, so it has to be
	// writable. O_NOCTTY keeps the host from adopting the slave.
	slave, err := os.OpenFile(tty.Name(), os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		return nil, 0, err
	}
	defer slave.Close()

	conn, err := net.Dial("unix", path)
	if err != nil {
		return nil, 0, fmt.Errorf("spawn agent is not running; re-run the installer")
	}
	uc, ok := conn.(*net.UnixConn)
	if !ok {
		conn.Close()
		return nil, 0, fmt.Errorf("spawn agent is not running; re-run the installer")
	}

	fds := []int{int(slave.Fd())}
	if extra != nil {
		fds = append(fds, int(extra.Fd()))
	}
	rights := syscall.UnixRights(fds...)
	if _, _, err := uc.WriteMsgUnix([]byte{0}, rights, nil); err != nil {
		conn.Close()
		return nil, 0, err
	}

	argv := cmd.Args
	if len(argv) == 0 {
		argv = []string{cmd.Path}
	}
	if err := json.NewEncoder(conn).Encode(spawnRequest{
		Path: cmd.Path,
		Args: argv,
		Env:  cmd.Env,
		Dir:  cmd.Dir,
	}); err != nil {
		conn.Close()
		return nil, 0, err
	}

	dec := json.NewDecoder(conn)
	var ack spawnAck
	if err := dec.Decode(&ack); err != nil {
		conn.Close()
		return nil, 0, err
	}
	if !ack.OK {
		conn.Close()
		if ack.Error == "" {
			ack.Error = "spawn agent did not start the shell"
		}
		return nil, 0, fmt.Errorf("%s", ack.Error)
	}

	return func() error {
		defer conn.Close()
		var done spawnExit
		if err := dec.Decode(&done); err != nil {
			return err
		}
		if done.Exit != 0 {
			return fmt.Errorf("exit status %d", done.Exit)
		}
		return nil
	}, ack.PID, nil
}

// launchCore starts the core through the spawn agent, so launchd, not the
// browser, is the core's ancestor. A program the browser starts carries
// Chrome's quarantine attribute, and the core and every program in its
// terminals would inherit it: each file they write is quarantined, and
// Gatekeeper refuses to run what they build. With no spawn agent, or one
// from before Run, it starts the core as a child.
func launchCore(ctx context.Context, newCmd func() *exec.Cmd) ([]byte, error) {
	out, ran, err := runSpawn(ctx, spawnSocketPath(), newCmd())
	if ran {
		return out, err
	}
	return herdrcore.RunStart(newCmd)
}

// runSpawn has the spawn agent run cmd with no terminal and returns its
// combined output. ran is false when the agent did not start it.
func runSpawn(ctx context.Context, path string, cmd *exec.Cmd) (out []byte, ran bool, err error) {
	var d net.Dialer
	conn, err := d.DialContext(ctx, "unix", path)
	if err != nil {
		return nil, false, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	// The agent reads one byte that would carry the terminal, then the
	// request.
	if _, err := conn.Write([]byte{0}); err != nil {
		return nil, false, err
	}
	if err := json.NewEncoder(conn).Encode(spawnRequest{
		Path: cmd.Path,
		Args: cmd.Args,
		Env:  cmd.Env,
		Dir:  cmd.Dir,
		Run:  true,
	}); err != nil {
		return nil, false, err
	}
	dec := json.NewDecoder(conn)
	var ack spawnAck
	// The agent may have started cmd before the acknowledgement was lost,
	// so only a refusal it sends says cmd did not run. Running it here as
	// well could start the core as the browser's child after all.
	if err := dec.Decode(&ack); err != nil {
		return nil, true, fmt.Errorf("no answer from the spawn agent: %w", err)
	}
	if !ack.OK {
		return nil, false, fmt.Errorf("spawn agent did not run %s: %s", cmd.Path, ack.Error)
	}
	var done spawnExit
	if err := dec.Decode(&done); err != nil {
		return nil, true, err
	}
	if done.Exit != 0 {
		return []byte(done.Output), true, fmt.Errorf("exit status %d", done.Exit)
	}
	return []byte(done.Output), true, nil
}

// serveSpawnSocket accepts only the agent-pane binary itself (the serve host)
// running as this user.
func serveSpawnSocket(ctx context.Context, path string) error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	return serveSpawnSocketFor(ctx, path, peercred.Policy{Executables: []string{self}})
}

func serveSpawnSocketFor(ctx context.Context, path string, policy peercred.Policy) error {
	// MkdirAll leaves an existing folder's mode alone, and older installs
	// made it 0755.
	dir := dirOf(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return err
	}
	_ = os.Remove(path)
	ln, err := net.Listen("unix", path)
	if err != nil {
		return err
	}
	_ = os.Chmod(path, 0600)
	go func() {
		<-ctx.Done()
		ln.Close()
	}()
	for {
		conn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		uc, ok := conn.(*net.UnixConn)
		if !ok {
			conn.Close()
			continue
		}
		if _, err := peercred.Check(uc, policy); err != nil {
			uc.Close()
			continue
		}
		go handleSpawnConn(uc)
	}
}

func dirOf(path string) string {
	for i := len(path) - 1; i >= 0; i-- {
		if path[i] == '/' {
			return path[:i]
		}
	}
	return "."
}

func handleSpawnConn(conn *net.UnixConn) {
	defer conn.Close()
	buf := make([]byte, 1)
	oob := make([]byte, syscall.CmsgSpace(2*4))
	_, oobn, _, _, err := conn.ReadMsgUnix(buf, oob)
	if err != nil {
		return
	}
	scms, err := syscall.ParseSocketControlMessage(oob[:oobn])
	if err == nil && len(scms) == 0 {
		runSpawnRequest(conn)
		return
	}
	if err != nil {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: "missing terminal"})
		return
	}
	fds, err := syscall.ParseUnixRights(&scms[0])
	if err != nil || len(fds) == 0 {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: "missing terminal"})
		return
	}
	slave := os.NewFile(uintptr(fds[0]), "slave")
	defer slave.Close()
	var extra []*os.File
	for i, fd := range fds[1:] {
		f := os.NewFile(uintptr(fd), "page")
		defer f.Close()
		if i == 0 {
			extra = append(extra, f)
		}
	}

	var req spawnRequest
	if err := json.NewDecoder(conn).Decode(&req); err != nil {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: err.Error()})
		return
	}
	argv := req.Args
	if len(argv) == 0 {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: "missing command"})
		return
	}
	cmd := exec.Command(argv[0], argv[1:]...)
	if req.Path != "" {
		cmd.Path = req.Path
	}
	cmd.Env = req.Env
	cmd.Dir = req.Dir
	cmd.Stdin = slave
	cmd.Stdout = slave
	cmd.Stderr = slave
	cmd.ExtraFiles = extra
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err := cmd.Start(); err != nil {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: err.Error()})
		return
	}
	if err := json.NewEncoder(conn).Encode(spawnAck{OK: true, PID: cmd.Process.Pid}); err != nil {
		_ = cmd.Process.Kill()
		return
	}
	err = cmd.Wait()
	code := 0
	if err != nil {
		if ee, ok := err.(*exec.ExitError); ok {
			code = ee.ExitCode()
		} else {
			code = 1
		}
	}
	_ = json.NewEncoder(conn).Encode(spawnExit{Exit: code})
}

// runSpawnRequest serves a request sent with no terminal, which must ask to
// Run: the command starts in a session of its own, with no input, and its
// combined output goes back in spawnExit. The client sends nothing more, so
// its closing the connection cancels the run: the command is killed if it
// is still running. A daemon it already started runs on.
func runSpawnRequest(conn *net.UnixConn) {
	var req spawnRequest
	if err := json.NewDecoder(conn).Decode(&req); err != nil {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: err.Error()})
		return
	}
	if !req.Run {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: "missing terminal"})
		return
	}
	if len(req.Args) == 0 {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: "missing command"})
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cmd := exec.CommandContext(ctx, req.Args[0], req.Args[1:]...)
	if req.Path != "" {
		cmd.Path = req.Path
	}
	cmd.Env = req.Env
	cmd.Dir = req.Dir
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	// A daemon that inherits the output pipe must not hold the run past
	// the command's own exit.
	cmd.WaitDelay = 5 * time.Second
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		_ = json.NewEncoder(conn).Encode(spawnAck{Error: err.Error()})
		return
	}
	if err := json.NewEncoder(conn).Encode(spawnAck{OK: true, PID: cmd.Process.Pid}); err != nil {
		cancel()
		_ = cmd.Wait()
		return
	}
	go func() {
		_, _ = conn.Read(make([]byte, 1))
		cancel()
	}()
	code := 0
	if err := cmd.Wait(); err != nil {
		if ee, ok := err.(*exec.ExitError); ok && ee.ExitCode() >= 0 {
			code = ee.ExitCode()
		} else {
			code = 1
		}
	}
	_ = json.NewEncoder(conn).Encode(spawnExit{Exit: code, Output: out.String()})
}
