package cmd

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
)

// runAgentProcess starts argv, waits, and returns its exit status: Windows
// has no exec. A batch file runs through cmd.exe as the launcher runs one.
func runAgentProcess(argv, env []string, stderr io.Writer) int {
	cmd := exec.Command(argv[0], argv[1:]...)
	if isBatchFile(argv[0]) {
		shell := windowsCmdExe()
		line, err := batchCommandLine(shell, argv)
		if err != nil {
			fmt.Fprintf(stderr, "agent-pane: %v\n", err)
			return 126
		}
		cmd = exec.Command(shell)
		setExecCmdLine(cmd, line)
	}
	cmd.Env = env
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			return exit.ExitCode()
		}
		fmt.Fprintf(stderr, "agent-pane: %s: %v\n", argv[0], err)
		return 126
	}
	return 0
}
