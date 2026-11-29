package main

import (
	"os"

	"github.com/asakin/agent-pane/internal/cmd"
)

var (
	version = "dev"
)

func main() {
	// Started through a pane tab's shim, named after an agent's command.
	if code, ok := cmd.RunShim(os.Args[0], os.Args[1:]); ok {
		os.Exit(code)
	}
	root := cmd.NewCmdRoot(version)
	root.SetArgs(cmd.HostArgs(os.Args[1:]))

	if err := root.Execute(); err != nil {
		os.Exit(1)
	}
}
