//go:build darwin

package cmd

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/asakin/agent-pane/internal/herdrcore"
)

const (
	inSession   = "echo Aqua"
	sessionGone = "echo 'Could not get manager name.'; exit 153"
)

// fakeSessionCore is a core whose hc logs each command line, answers
// `hc exec` with probe and `hc server` with server.
func fakeSessionCore(t *testing.T, probe, server string) (herdrcore.Core, []string, func() []string) {
	t.Helper()
	dir := t.TempDir()
	log := filepath.Join(dir, "calls")
	script := "#!/bin/sh\necho \"$*\" >> \"$FAKE_HC_LOG\"\ncase \"$1\" in\n" +
		"exec) " + probe + " ;;\nserver) " + server + " ;;\nesac\n"
	core := herdrcore.Bundled(dir)
	core.Binary = filepath.Join(dir, "hc")
	if err := os.WriteFile(core.Binary, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	calls := func() []string {
		data, err := os.ReadFile(log)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return strings.Split(strings.TrimSpace(string(data)), "\n")
	}
	return core, append(os.Environ(), "FAKE_HC_LOG="+log), calls
}

func TestReplaceStaleCore(t *testing.T) {
	const probe = "exec /bin/launchctl managername"
	for _, tc := range []struct {
		name    string
		probe   string
		server  string
		calls   []string
		started bool
		wantErr bool
	}{
		{name: "a core in this login session is kept", probe: inSession, server: "true",
			calls: []string{probe}},
		{name: "a core from an ended login session is replaced", probe: sessionGone, server: "true",
			calls: []string{probe, "server stop"}, started: true},
		{name: "a core that does not answer is kept", probe: "echo 'hc: no core' >&2; exit 1", server: "true",
			calls: []string{probe}},
		{name: "a failed stop starts nothing", probe: sessionGone, server: "exit 1",
			calls: []string{probe, "server stop"}, wantErr: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			core, base, calls := fakeSessionCore(t, tc.probe, tc.server)
			started := false
			err := replaceStaleCore(context.Background(), discardLogger(), core, base, func(context.Context) error {
				started = true
				return nil
			})
			if (err != nil) != tc.wantErr {
				t.Fatalf("err = %v, want error %v", err, tc.wantErr)
			}
			if got := calls(); strings.Join(got, "|") != strings.Join(tc.calls, "|") {
				t.Fatalf("hc calls %q, want %q", got, tc.calls)
			}
			if started != tc.started {
				t.Fatalf("started = %v, want %v", started, tc.started)
			}
		})
	}
}

// TestCoreSessionLostRealCore asks a real core started from this login
// session, which must not count as lost.
func TestCoreSessionLostRealCore(t *testing.T) {
	binary := os.Getenv("AGENT_PANE_TEST_HC")
	if binary == "" {
		t.Skip("set AGENT_PANE_TEST_HC to the pinned hc to run against a real core")
	}
	binary, err := filepath.Abs(binary)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.MkdirTemp("", "apsess")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(data) })
	core := herdrcore.Bundled(data)
	core.Binary = binary
	t.Cleanup(func() {
		cmd := exec.Command(core.Binary, "server", "stop")
		cmd.Env = core.Env(os.Environ())
		cmd.Run()
	})
	if err := core.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if coreSessionLost(context.Background(), core, os.Environ()) {
		t.Fatal("a core started in this login session counts as lost")
	}
}
