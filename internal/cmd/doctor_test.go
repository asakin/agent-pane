//go:build unix

package cmd

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path, content string, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		t.Fatal(err)
	}
}

const (
	testCore        = "core binary"
	testCoreVersion = "0.1.19"
)

func testCoreLock() string {
	sum := sha256.Sum256([]byte(testCore))
	return "# comment\nversion " + testCoreVersion + "\ngeneration 1\n" +
		"linux_amd64 https://example.invalid/core.tar.gz 00 " + hex.EncodeToString(sum[:]) + "\n" +
		"darwin_arm64 https://example.invalid/core.tar.gz 00 " + hex.EncodeToString(sum[:]) + "\n" +
		"windows_amd64 https://example.invalid/core.zip 00 " + hex.EncodeToString(sum[:]) + "\n" +
		"windows_amd64.file conpty/conpty.dll " + hex.EncodeToString(sum[:]) + "\n"
}

// testEnv is a doctorEnv for a healthy install on goos.
func testEnv(goos string) doctorEnv {
	arch := "amd64"
	if goos == "darwin" {
		arch = "arm64"
	}
	return doctorEnv{
		goos: goos, goarch: arch, version: "0.3.0",
		spawnAgent:  func() bool { return true },
		coreVersion: func(string) (string, error) { return "hc " + testCoreVersion, nil },
	}
}

// healthyInstall writes, by hand, what scripts/place.sh leaves behind for a
// release of the given extension version.
func healthyInstall(t *testing.T, goos, extensionVersion string) installLayout {
	t.Helper()
	l := layoutFor(goos, t.TempDir(), "")
	release := map[string]string{
		"agent-pane":              "binary",
		"integrations/context.md": "# Agent Pane\n",
		"integrations/cursor/rules/agent-pane.mdc": "---\nalwaysApply: true\n---\n",
		"shell/bash.sh":                           "# bash\n",
		"shell/zsh/.zshenv":                       "# zsh\n",
		"place.sh":                                "#!/bin/sh\n",
		"agents/enabled.json":                     `{"agents":{"demo":{"enabled":true},"plain":{"enabled":true}}}`,
		"agents/demo/agent.json":                  `{"name":"Demo","command":"demo","pane":{"args":["--context"]}}`,
		"agents/plain/agent.json":                 `{"name":"Plain","command":"plain"}`,
		"skills/agent-pane/SKILL.md":              "name: agent-pane\n",
		"extensions/chrome/manifest.json":         `{"version":"` + extensionVersion + `"}`,
		"extensions/chrome/background.js":         "//\n",
		"herdr-core.lock":                         testCoreLock(),
		"licenses/herdr-core/LICENSE":             "Apache License\n",
		"licenses/herdr-core/THIRD-PARTY-NOTICES": "notices\n",
	}
	for rel, content := range release {
		writeFile(t, filepath.Join(l.release, rel), content, 0o644)
	}
	writeFile(t, filepath.Join(l.release, "libexec", "hc"), testCore, 0o755)
	writeFile(t, l.core, testCore, 0o755)
	writeFile(t, filepath.Join(l.dataDir, "licenses", "herdr-core", "LICENSE"), release["licenses/herdr-core/LICENSE"], 0o644)
	writeFile(t, filepath.Join(l.dataDir, "licenses", "herdr-core", "THIRD-PARTY-NOTICES"), release["licenses/herdr-core/THIRD-PARTY-NOTICES"], 0o644)
	writeFile(t, l.binary, "binary", 0o755)
	writeFile(t, l.host, "#!/bin/sh\nexec "+shQuote(l.binary)+" serve\n", 0o755)
	browser := browserDirs(goos, l.home, "")[0]
	manifest, _ := json.Marshal(map[string]any{
		"name": nativeHostName, "type": "stdio", "path": l.host,
		"allowed_origins": []string{extensionOrigin},
	})
	writeFile(t, filepath.Join(browser.hosts, nativeHostName+".json"), string(manifest), 0o644)
	if goos == "darwin" {
		writeFile(t, filepath.Join(l.home, "Library", "LaunchAgents", spawnAgentLabel+".plist"),
			spawnAgentPlist(l.binary), 0o644)
	}
	writeFile(t, filepath.Join(l.home, ".zshrc"), "# agent-pane:path\n", 0o644)
	for rel, content := range release {
		if strings.HasPrefix(rel, "agents/") || strings.HasPrefix(rel, "integrations/") || strings.HasPrefix(rel, "shell/") {
			writeFile(t, filepath.Join(l.dataDir, rel), content, 0o644)
		}
	}
	if err := os.MkdirAll(filepath.Join(l.dataDir, "shims"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(l.binary, filepath.Join(l.dataDir, "shims", "demo")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(l.dataDir, "skills", "agent-pane", "SKILL.md"), release["skills/agent-pane/SKILL.md"], 0o644)
	for _, dir := range []string{".agents", ".claude"} {
		copyDir := filepath.Join(l.home, dir, "skills", "agent-pane")
		writeFile(t, filepath.Join(copyDir, "SKILL.md"), release["skills/agent-pane/SKILL.md"], 0o644)
		writeFile(t, filepath.Join(copyDir, skillMarker), "ours", 0o644)
	}
	for _, name := range []string{"manifest.json", "background.js"} {
		writeFile(t, filepath.Join(l.dataDir, "extensions", "chrome", name), release["extensions/chrome/"+name], 0o644)
	}
	return l
}

func TestDoctorHealthyInstall(t *testing.T) {
	for _, goos := range []string{"linux", "darwin"} {
		t.Run(goos, func(t *testing.T) {
			l := healthyInstall(t, goos, "0.3.0")
			env := testEnv(goos)
			for _, r := range runChecks(l, env) {
				if r.status != checkOK {
					t.Errorf("%s %s: %s", r.status, r.item, r.detail)
				}
			}
		})
	}
}

func TestDoctorFindsProblems(t *testing.T) {
	cases := []struct {
		name   string
		item   string
		want   checkStatus
		goos   string
		env    func(t *testing.T, e *doctorEnv)
		damage func(t *testing.T, l installLayout)
	}{
		{name: "binary differs", item: "binary", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, l.binary, "old binary", 0o755)
		}},
		{name: "binary missing", item: "binary", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(l.binary)
		}},
		{name: "binary not executable", item: "binary", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Chmod(l.binary, 0o644)
		}},
		{name: "plist without the spawn argument", item: "spawn agent", want: checkFail, goos: "darwin", damage: func(t *testing.T, l installLayout) {
			plist := filepath.Join(l.home, "Library", "LaunchAgents", spawnAgentLabel+".plist")
			writeFile(t, plist, "<string>"+xmlEscape(l.binary)+"</string>", 0o644)
		}},
		{name: "spawn agent restart pending", item: "spawn agent", want: checkFail, goos: "darwin", damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.dataDir, "spawn-restart-pending"), "", 0o644)
		}},
		{name: "integrations context changed", item: "integrations", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.dataDir, "integrations", "context.md"), "edited", 0o644)
		}},
		{name: "integrations rule missing", item: "integrations", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.dataDir, "integrations", "cursor", "rules", "agent-pane.mdc"))
		}},
		{name: "shell startup file changed", item: "integrations", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.dataDir, "shell", "zsh", ".zshenv"), "edited", 0o644)
		}},
		{name: "shim missing", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.dataDir, "shims", "demo"))
		}},
		{name: "shims folder missing", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.RemoveAll(filepath.Join(l.dataDir, "shims"))
		}},
		{name: "extra shim", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			if err := os.Symlink(l.binary, filepath.Join(l.dataDir, "shims", "plain")); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "shim points elsewhere", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			shim := filepath.Join(l.dataDir, "shims", "demo")
			os.Remove(shim)
			if err := os.Symlink("/elsewhere/agent-pane", shim); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "shim is a copy, not a link", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			shim := filepath.Join(l.dataDir, "shims", "demo")
			os.Remove(shim)
			writeFile(t, shim, "binary", 0o755)
		}},
		{name: "shim of a disabled agent", item: "shims", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.configDir, "config.json"), `{"agents":{"demo":{"enabled":false}}}`, 0o644)
		}},
		{name: "host runs another binary", item: "native host", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, l.host, "#!/bin/sh\nexec /elsewhere serve\n", 0o755)
		}},
		{name: "manifest points elsewhere", item: "manifest", want: checkFail, damage: func(t *testing.T, l installLayout) {
			b := browserDirs("linux", l.home, "")[0]
			writeFile(t, filepath.Join(b.hosts, nativeHostName+".json"), `{"name":"com.agentpane.native","type":"stdio","path":"/elsewhere","allowed_origins":["`+extensionOrigin+`"]}`, 0o644)
		}},
		{name: "browser without manifest", item: "manifest", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.MkdirAll(browserDirs("linux", l.home, "")[1].parent, 0o755)
		}},
		{name: "no browser", item: "manifest", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.RemoveAll(filepath.Join(l.home, ".config", "google-chrome"))
		}},
		{name: "spawn agent not loaded", item: "spawn agent", want: checkFail, goos: "darwin",
			env: func(_ *testing.T, e *doctorEnv) { e.spawnAgent = func() bool { return false } }},
		{name: "PATH not set up", item: "PATH", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.home, ".zshrc"))
		}},
		{name: "another agent-pane first on PATH", item: "PATH", want: checkWarn, env: func(t *testing.T, e *doctorEnv) {
			other := t.TempDir()
			writeFile(t, filepath.Join(other, "agent-pane"), "x", 0o755)
			e.path = other
		}},
		{name: "agent catalog stale", item: "agent catalog", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.dataDir, "agents", "extra.json"), "{}", 0o644)
		}},
		{name: "skill copy stale", item: "skill copy", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.home, ".claude", "skills", "agent-pane", "SKILL.md"), "stale", 0o644)
		}},
		{name: "skill copy missing", item: "skill copy", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.RemoveAll(filepath.Join(l.home, ".claude", "skills", "agent-pane"))
		}},
		{name: "skill folder not ours", item: "skill copy", want: checkWarn, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.home, ".claude", "skills", "agent-pane", skillMarker))
		}},
		{name: "extension stale", item: "extension", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(l.dataDir, "extensions", "chrome", "background.js"), "old", 0o644)
		}},
		{name: "core missing", item: "core", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(l.core)
		}},
		{name: "core is another build", item: "core", want: checkFail, damage: func(t *testing.T, l installLayout) {
			writeFile(t, l.core, "other core", 0o755)
		}},
		{name: "core not executable", item: "core", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Chmod(l.core, 0o644)
		}},
		{name: "core reports another version", item: "core", want: checkFail, env: func(_ *testing.T, e *doctorEnv) {
			e.coreVersion = func(string) (string, error) { return "hc 0.1.18", nil }
		}},
		{name: "core does not run", item: "core", want: checkFail, env: func(_ *testing.T, e *doctorEnv) {
			e.coreVersion = func(string) (string, error) { return "", errors.New("exec format error") }
		}},
		{name: "core lock missing", item: "core", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.release, "herdr-core.lock"))
		}},
		{name: "core lock without this platform", item: "core", want: checkFail, env: func(_ *testing.T, e *doctorEnv) {
			e.goarch = "386"
		}},
		{name: "core license missing", item: "core licenses", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.RemoveAll(filepath.Join(l.dataDir, "licenses"))
		}},
		{name: "core notices missing from release and install", item: "core licenses", want: checkFail, damage: func(t *testing.T, l installLayout) {
			os.Remove(filepath.Join(l.release, "licenses", "herdr-core", "THIRD-PARTY-NOTICES"))
			os.Remove(filepath.Join(l.dataDir, "licenses", "herdr-core", "THIRD-PARTY-NOTICES"))
		}},
		{name: "core libexec on PATH", item: "core isolation", want: checkFail, env: func(_ *testing.T, e *doctorEnv) {
			e.path = "/usr/bin" + string(os.PathListSeparator) + "LIBEXEC"
		}},
		{name: "bundled core linked as ~/.local/bin/hc", item: "core isolation", want: checkFail, damage: func(t *testing.T, l installLayout) {
			if err := os.Symlink(l.core, filepath.Join(filepath.Dir(l.binary), "hc")); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "release libexec on PATH", item: "core isolation", want: checkFail, env: func(_ *testing.T, e *doctorEnv) {
			e.path = "/usr/bin" + string(os.PathListSeparator) + "RELEASE_LIBEXEC"
		}},
		{name: "release core linked as ~/.local/bin/hc", item: "core isolation", want: checkFail, damage: func(t *testing.T, l installLayout) {
			if err := os.Symlink(filepath.Join(l.release, "libexec", "hc"), filepath.Join(filepath.Dir(l.binary), "hc")); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "a person's own hc is left alone", item: "core isolation", want: checkOK, damage: func(t *testing.T, l installLayout) {
			writeFile(t, filepath.Join(filepath.Dir(l.binary), "hc"), "their hc", 0o755)
		}},
		{name: "versions differ", item: "versions", want: checkFail, env: func(_ *testing.T, e *doctorEnv) { e.version = "0.4.0" }},
		{name: "dev binary skips the version check", item: "versions", want: "", env: func(_ *testing.T, e *doctorEnv) { e.version = "dev" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			goos := tc.goos
			if goos == "" {
				goos = "linux"
			}
			l := healthyInstall(t, goos, "0.3.0")
			env := testEnv(goos)
			if tc.env != nil {
				tc.env(t, &env)
			}
			env.path = strings.ReplaceAll(env.path, "RELEASE_LIBEXEC", filepath.Join(l.release, "libexec"))
			env.path = strings.ReplaceAll(env.path, "LIBEXEC", filepath.Dir(l.core))
			if tc.damage != nil {
				tc.damage(t, l)
			}
			if got := statuses(runChecks(l, env))[tc.item]; got != tc.want {
				t.Fatalf("%s: got %q, want %q", tc.item, got, tc.want)
			}
		})
	}
}

func TestDoctorWithoutRelease(t *testing.T) {
	l := healthyInstall(t, "linux", "0.3.0")
	os.RemoveAll(l.release)
	results := runChecks(l, doctorEnv{goos: "linux", version: "0.3.0"})
	if len(results) != 1 || results[0].status != checkFail || results[0].item != "release" {
		t.Fatalf("got %+v, want one failed release check", results)
	}
	if err := runPlace(l, nil, nil); err == nil {
		t.Fatal("runPlace succeeded with no release")
	}
}
