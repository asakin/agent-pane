//go:build !windows

package cmd

import (
	"fmt"
	"io"
	"syscall"
)

// runAgentProcess replaces this process with argv, so signals, the exit
// status and the terminal go straight to the agent.
func runAgentProcess(argv, env []string, stderr io.Writer) int {
	err := syscall.Exec(argv[0], argv, env)
	fmt.Fprintf(stderr, "agent-pane: %s: %v\n", argv[0], err)
	return 126
}
