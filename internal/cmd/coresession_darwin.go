//go:build darwin

package cmd

import (
	"context"
	"os/exec"
	"strings"

	"github.com/asakin/agent-pane/internal/herdrcore"
)

// coreSessionLost reports whether the running core outlived the macOS login
// session it started in. When WindowServer dies, macOS ends the session at
// once, without the logout the core watches for, and the core keeps running.
// Every program it starts after that is cut off from launchd: user lookups
// fail (so ssh does), and so do the clipboard and the keychain. launchctl
// managername names the session of whatever runs it, and fails only when
// that session is gone. Any other failure, such as a core that does not
// answer, proves nothing, so it counts as not lost.
func coreSessionLost(ctx context.Context, core herdrcore.Core, base []string) bool {
	cmd := exec.CommandContext(ctx, core.Binary, "exec", "/bin/launchctl", "managername")
	cmd.Env = core.Env(base)
	out, err := cmd.CombinedOutput()
	return err != nil && strings.Contains(string(out), "Could not get manager name")
}
