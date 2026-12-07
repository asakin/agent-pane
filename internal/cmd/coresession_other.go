//go:build !darwin

package cmd

import (
	"context"

	"github.com/asakin/agent-pane/internal/herdrcore"
)

// coreSessionLost is false: only macOS ends a login session under a core
// that keeps running.
func coreSessionLost(context.Context, herdrcore.Core, []string) bool { return false }
