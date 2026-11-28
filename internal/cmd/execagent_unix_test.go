//go:build unix

package cmd

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

const testContext = "This session runs in an Agent Pane pane tab. Run `agent-pane --skill`."

// paneData is a data folder with the installed context and an empty shims
// folder.
func paneData(t *testing.T) string {
	t.Helper()
	data := t.TempDir()
	writeFile(t, filepath.Join(data, "integrations", "context.md"), testContext+"\n", 0o644)
	if err := os.MkdirAll(filepath.Join(data, "shims"), 0o755); err != nil {
		t.Fatal(err)
	}
	return data
}

// fakeAgentBin puts an executable name in a new folder and returns it.
func fakeAgentBin(t *testing.T, name string) string {
	t.Helper()
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, name), "#!/bin/sh\n", 0o755)
	return dir
}

func TestLoadAgentsReadsPane(t *testing.T) {
	root := t.TempDir()
	writeAgent(t, root, "codex", `{"name":"Codex","command":"codex","pane":{"args":["-c","x={contextTOML}"],"env":{"A":"{data}"},"yield":[{"env":"A"},{"toml":"~/c.toml","key":"x"}]}}`)
	writeAgent(t, root, "plain", `{"name":"Plain","command":"plain"}`)
	byID := map[string]Agent{}
	for _, a := range loadAgents(root, t.TempDir(), nil, "") {
		byID[a.ID] = a
	}
	pane := byID["codex"].Pane
	if pane == nil || strings.Join(pane.Args, " ") != "-c x={contextTOML}" || pane.Env["A"] != "{data}" || len(pane.Yield) != 2 || pane.Yield[0].Env != "A" || pane.Yield[1].Toml != "~/c.toml" || pane.Yield[1].Key != "x" {
		t.Fatalf("pane = %+v", pane)
	}
	if byID["plain"].Pane != nil {
		t.Fatal("a definition without pane got an adapter")
	}
}

// Every shipped definition has an adapter whose placeholders are known.
func TestShippedAgentsHaveAdapters(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	agents := loadAgents(filepath.Join(filepath.Dir(file), "..", "..", "agents"), t.TempDir(), nil, "")
	if len(agents) < 6 {
		t.Fatalf("%d shipped agents", len(agents))
	}
	values, ok := paneValues(paneData(t))
	if !ok {
		t.Fatal("no context")
	}
	for _, a := range agents {
		if a.Pane == nil {
			t.Errorf("%s has no pane adapter", a.ID)
			continue
		}
		for _, v := range append(slices.Clone(a.Pane.Args), mapValues(a.Pane.Env)...) {
			if got := values.Replace(v); strings.ContainsAny(got, "{}") && !strings.HasPrefix(got, `{"`) {
				t.Errorf("%s: %q leaves a placeholder: %q", a.ID, v, got)
			}
		}
	}
}

func mapValues(m map[string]string) []string {
	var out []string
	for _, v := range m {
		out = append(out, v)
	}
	return out
}

func TestAgentInvocationAddsAdapterOnlyInPaneTab(t *testing.T) {
	data := paneData(t)
	bin := fakeAgentBin(t, "claude")
	agent := Agent{ID: "claude", Command: "claude", Pane: &paneAdapter{
		Args: []string{"--append-system-prompt", "{contextText}"},
		Env:  map[string]string{"CTX": "{context}", "DATA": "{data}"},
	}}
	base := []string{"PATH=" + bin, "HOME=/home/me"}

	argv, env, ok := agentInvocation(agent, []string{"--resume"}, base, data, "/home/me")
	if !ok || strings.Join(argv, "|") != filepath.Join(bin, "claude")+"|--resume" {
		t.Fatalf("outside a pane tab: %q %v", argv, ok)
	}
	if envHas(env, "CTX") {
		t.Fatal("adapter env added outside a pane tab")
	}

	argv, env, ok = agentInvocation(agent, []string{"--resume"}, append(base, "AGENT_PANE=1"), data, "/home/me")
	want := []string{filepath.Join(bin, "claude"), "--append-system-prompt", testContext, "--resume"}
	if !ok || !slices.Equal(argv, want) {
		t.Fatalf("in a pane tab: %q, want %q", argv, want)
	}
	if envValue(env, "CTX") != filepath.Join(data, "integrations", "context.md") || envValue(env, "DATA") != data {
		t.Fatalf("env %q", env)
	}

	// No installed context: the agent runs without its adapter.
	os.Remove(filepath.Join(data, "integrations", "context.md"))
	argv, _, _ = agentInvocation(agent, nil, append(base, "AGENT_PANE=1"), data, "/home/me")
	if len(argv) != 1 {
		t.Fatalf("without a context: %q", argv)
	}
}

func TestAgentInvocationSkipsShims(t *testing.T) {
	data := paneData(t)
	shims := filepath.Join(data, "shims")
	if err := os.Symlink("/bin/sh", filepath.Join(shims, "pi")); err != nil {
		t.Fatal(err)
	}
	bin := fakeAgentBin(t, "pi")
	agent := Agent{ID: "pi", Command: "pi"}
	argv, _, ok := agentInvocation(agent, nil, []string{"PATH=" + shims + ":" + bin}, data, "")
	if !ok || argv[0] != filepath.Join(bin, "pi") {
		t.Fatalf("argv %q, want the pi after the shims folder", argv)
	}
	if _, _, ok := agentInvocation(agent, nil, []string{"PATH=" + shims}, data, ""); ok {
		t.Fatal("found the shim itself")
	}

	// A link to the shims folder is the shims folder.
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(shims, alias); err != nil {
		t.Fatal(err)
	}
	argv, _, ok = agentInvocation(agent, nil, []string{"PATH=" + alias + ":" + bin}, data, "")
	if !ok || argv[0] != filepath.Join(bin, "pi") {
		t.Fatalf("argv %q, want the pi after the shims folder's alias", argv)
	}
}

// A relative PATH entry is the pane tab's working folder, which a repository
// controls, so it never supplies the agent.
func TestAgentInvocationSkipsRelativePath(t *testing.T) {
	data := paneData(t)
	bin := fakeAgentBin(t, "claude")
	t.Chdir(fakeAgentBin(t, "claude"))
	agent := Agent{ID: "claude", Command: "claude"}
	argv, _, ok := agentInvocation(agent, nil, []string{"PATH=.:bin:" + bin}, data, "")
	if !ok || argv[0] != filepath.Join(bin, "claude") {
		t.Fatalf("argv %q, want %s", argv, filepath.Join(bin, "claude"))
	}
}

func TestAgentInvocationYields(t *testing.T) {
	data := paneData(t)
	bin := fakeAgentBin(t, "codex")
	home := t.TempDir()
	agent := Agent{ID: "codex", Command: "codex", Pane: &paneAdapter{
		Args:  []string{"-c", "developer_instructions={contextTOML}"},
		Yield: []paneYield{{Env: "MINE"}, {Toml: "${CODEX_HOME:-~/.codex}/config.toml", Key: "developer_instructions"}},
	}}
	base := []string{"PATH=" + bin, "AGENT_PANE=1"}
	run := func(env ...string) []string {
		argv, _, _ := agentInvocation(agent, nil, append(slices.Clone(base), env...), data, home)
		return argv
	}
	if got := run(); len(got) != 3 || got[2] != "developer_instructions='"+testContext+"'" {
		t.Fatalf("no yield: %q", got)
	}
	if got := run("MINE="); len(got) != 1 {
		t.Fatalf("env yield: %q", got)
	}
	writeFile(t, filepath.Join(home, ".codex", "config.toml"), "model = \"x\"\n[profiles.a]\ndeveloper_instructions = \"p\"\n", 0o644)
	if got := run(); len(got) != 3 {
		t.Fatalf("a key in a table yielded: %q", got)
	}
	writeFile(t, filepath.Join(home, ".codex", "config.toml"), "  developer_instructions = \"mine\"\n", 0o644)
	if got := run(); len(got) != 1 {
		t.Fatalf("toml yield: %q", got)
	}
	codexHome := t.TempDir()
	if got := run("CODEX_HOME=" + codexHome); len(got) != 3 {
		t.Fatalf("CODEX_HOME without the key yielded: %q", got)
	}
	writeFile(t, filepath.Join(codexHome, "config.toml"), "\"developer_instructions\" = 'x'\n", 0o644)
	if got := run("CODEX_HOME=" + codexHome); len(got) != 1 {
		t.Fatalf("CODEX_HOME yield: %q", got)
	}
}

func TestTomlHasTopKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.toml")
	for text, want := range map[string]bool{
		"k = 1\n":          true,
		"# k = 1\nk = 2\n": true,
		"[t]\nk = 1\n":     false,
		"a = \"\"\"\n[Summary]\n\"\"\"\nk = 'mine'\n": true,
		"a = '''\n[x]\n'''''\nk = 1\n":                true,
		"a = \"\"\"\nk = 1\n\"\"\"\n":                 false,
		"a = \"\"\"\\\"\"\"\n[x]\n\"\"\"\nk = 1\n":    true,
		"a = [\n  [1, 2],\n  \"]\",\n]\nk = 1\n":      true,
		"a = { b = \"[\" }\n[t]\nk = 1\n":             false,
		"a = \"x # y\" # [z]\nk = 1\n":                true,
		"'k' = 1\n":                                   true,
		"\"a=b\" = 1\nk = 1\n":                        true,
	} {
		writeFile(t, path, text, 0o644)
		if got := tomlHasTopKey(path, "k"); got != want {
			t.Errorf("tomlHasTopKey(%q) = %v, want %v", text, got, want)
		}
	}
}

func TestTomlString(t *testing.T) {
	for in, want := range map[string]string{
		"plain `x`":  "'plain `x`'",
		"it's":       `"it's"`,
		"a\nb \"c\"": `"a\nb \"c\""`,
		`back\slash`: `'back\slash'`,
	} {
		if got := tomlString(in); got != want {
			t.Errorf("tomlString(%q) = %s, want %s", in, got, want)
		}
	}
}

func TestShimsFolder(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "shims")
	binary := "/home/me/.local/bin/agent-pane"
	pane := &paneAdapter{}
	agents := []Agent{
		{ID: "claude", Command: "claude", Enabled: true, Pane: pane},
		{ID: "goose", Command: "goose", Enabled: false, Pane: pane},
		{ID: "plain", Command: "plain", Enabled: true},
		{ID: "local", Command: "./run", Enabled: true, Pane: pane},
	}
	if p := checkShims(dir, binary, "linux", agents); !strings.Contains(p, "missing") {
		t.Fatalf("check before = %q", p)
	}
	changed, err := syncShims(dir, binary, "linux", agents)
	if err != nil || !changed {
		t.Fatal(changed, err)
	}
	if target, _ := os.Readlink(filepath.Join(dir, "claude")); target != binary {
		t.Fatalf("claude -> %q", target)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("%d entries", len(entries))
	}
	if p := checkShims(dir, binary, "linux", agents); p != "" {
		t.Fatal(p)
	}
	if changed, err := syncShims(dir, binary, "linux", agents); err != nil || changed {
		t.Fatal("second sync changed", changed, err)
	}

	// Turning goose on adds its shim; a stray entry and a wrong link are
	// what doctor reports and the next sync repairs.
	agents[1].Enabled = true
	if p := checkShims(dir, binary, "linux", agents); !strings.Contains(p, "goose is missing") {
		t.Fatalf("check = %q", p)
	}
	os.Symlink("/bin/sh", filepath.Join(dir, "stray"))
	if p := checkShims(dir, binary, "linux", agents); !strings.Contains(p, "stray") {
		t.Fatalf("check = %q", p)
	}
	os.Remove(filepath.Join(dir, "claude"))
	os.Symlink("/bin/sh", filepath.Join(dir, "claude"))
	if _, err := syncShims(dir, binary, "linux", agents); err != nil {
		t.Fatal(err)
	}
	if p := checkShims(dir, binary, "linux", agents); p != "" {
		t.Fatal(p)
	}
}

func TestShimsForWindowsCommands(t *testing.T) {
	pane := &paneAdapter{}
	agents := []Agent{
		{ID: "a", Command: "codex.exe", Enabled: true, Pane: pane},
		{ID: "b", Command: "Claude.CMD", Enabled: true, Pane: pane},
		{ID: "c", Command: "goose", Enabled: true, Pane: pane},
		{ID: "d", Command: "agent-pane.exe", Enabled: true, Pane: pane},
	}
	if got, want := shimNames("windows", agents), []string{"Claude.exe", "codex.exe", "goose.exe"}; !slices.Equal(got, want) {
		t.Fatalf("shimNames = %q, want %q", got, want)
	}
	for name, id := range map[string]string{"codex": "a", "claude": "b", "GOOSE": "c"} {
		if agent, ok := shimAgent("windows", agents, name); !ok || agent.ID != id {
			t.Errorf("shimAgent(%q) = %q, %v, want %q", name, agent.ID, ok, id)
		}
	}
	if got := shimNames("linux", agents[:1]); !slices.Equal(got, []string{"codex.exe"}) {
		t.Fatalf("linux shimNames = %q", got)
	}
}

// The shim runs the definition that made it, not an earlier one with the
// same command and no adapter.
func TestShimAgentMatchesShimNames(t *testing.T) {
	pane := &paneAdapter{}
	agents := []Agent{
		{ID: "aaa", Command: "claude", Enabled: true},
		{ID: "claude", Command: "claude", Enabled: true, Pane: pane},
		{ID: "plain", Command: "plain", Enabled: true},
	}
	if agent, ok := shimAgent("linux", agents, "claude"); !ok || agent.ID != "claude" {
		t.Fatalf("shimAgent(claude) = %q, %v", agent.ID, ok)
	}
	if agent, ok := shimAgent("linux", agents, "plain"); !ok || agent.ID != "plain" {
		t.Fatalf("shimAgent(plain) = %q, %v", agent.ID, ok)
	}
	if _, ok := shimAgent("linux", agents, "Claude"); ok {
		t.Fatal("matched a name in another case outside Windows")
	}
}

// A shim a sync moved aside is no stray, and goes once it can.
func TestShimsFolderOldCopies(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "shims")
	binary := "/home/me/.local/bin/agent-pane"
	agents := []Agent{{ID: "claude", Command: "claude", Enabled: true, Pane: &paneAdapter{}}}
	if _, err := syncShims(dir, binary, "linux", agents); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "claude.old-1"), "", 0o755)
	if p := checkShims(dir, binary, "linux", agents); p != "" {
		t.Fatal(p)
	}
	if changed, err := syncShims(dir, binary, "linux", agents); err != nil || changed {
		t.Fatal(changed, err)
	}
	if exists(filepath.Join(dir, "claude.old-1")) {
		t.Fatal("the old copy is still there")
	}
}

func TestShimName(t *testing.T) {
	for _, c := range []struct{ goos, argv0, want string }{
		{"linux", "/home/me/.local/share/agent-pane/shims/claude", "claude"},
		{"darwin", "agent-pane", "agent-pane"},
		{"windows", "codex.exe", "codex"},
		{"windows", "Codex.EXE", "Codex"},
		{"windows", "codex.exe.exe", "codex.exe"},
	} {
		if got := shimName(c.goos, c.argv0); got != c.want {
			t.Errorf("shimName(%q) = %q, want %q", c.argv0, got, c.want)
		}
	}
	if _, ok := RunShim("/usr/local/bin/agent-pane", nil); ok {
		t.Fatal("agent-pane ran as a shim")
	}
	if _, ok := RunShim("/tmp/no-such-agent-command", nil); ok {
		t.Fatal("a name no definition has ran as a shim")
	}
}

func TestShimsFirstOnPath(t *testing.T) {
	shims := filepath.Join(t.TempDir(), "shims")
	env := []string{"HOME=/h", "PATH=/a:" + shims + ":/b:" + shims}
	if got := withShimsFirst("linux", env, shims); !slices.Equal(got, env) {
		t.Fatalf("without the folder: %q", got)
	}
	os.MkdirAll(shims, 0o755)
	got := withShimsFirst("linux", env, shims)
	if envValue(got, "PATH") != shims+":/a:/b" || envValue(got, "HOME") != "/h" {
		t.Fatalf("PATH = %q", got)
	}

	old := shimsDir
	shimsDir = shims
	t.Cleanup(func() { shimsDir = old })
	if path := helperEnv([]string{"PATH=/a:" + shims}, "tab-1", "")["PATH"]; path != shims+":/a" {
		t.Fatalf("helper PATH = %q", path)
	}
}

// The launcher starts exec-agent by this binary's path, with the
// definition's args before the invocation's.
func TestLauncherRunsExecAgent(t *testing.T) {
	root := t.TempDir()
	bin := fakeAgentBin(t, "claude")
	writeAgent(t, root, "claude", `{"name":"Claude","command":"`+filepath.Join(bin, "claude")+`","args":["--def"]}`)
	writeFile(t, filepath.Join(root, "enabled.json"), `{"agents":{"claude":{"enabled":true}}}`, 0o644)
	oldShipped, oldUser := shippedAgentsDir, userAgentsDir
	shippedAgentsDir, userAgentsDir = root, t.TempDir()
	t.Cleanup(func() { shippedAgentsDir, userAgentsDir = oldShipped, oldUser })
	cfg().Set("command", "/bin/sh")
	t.Cleanup(func() { cfg().Delete("command") })

	cmd, err := buildTerminalCommand("app", "claude", []string{"--typed"}, "")
	if err != nil {
		t.Fatal(err)
	}
	self, _ := os.Executable()
	if got := strings.Join(cmd.Args[len(cmd.Args)-5:], " "); got != self+" exec-agent claude --def --typed" {
		t.Fatalf("argv %q", cmd.Args)
	}
}

func TestPaneShellArgs(t *testing.T) {
	data := t.TempDir()
	if got := strings.Join(paneShellArgs("/bin/bash", nil, data), " "); got != "-l" {
		t.Fatalf("no shims folder: %q", got)
	}
	os.MkdirAll(filepath.Join(data, "shims"), 0o755)
	writeFile(t, filepath.Join(data, "shell", "bash.sh"), "", 0o644)
	writeFile(t, filepath.Join(data, "shell", "zsh", ".zshenv"), "", 0o644)
	if got := strings.Join(paneShellArgs("/bin/bash", nil, data), " "); got != "--init-file "+filepath.Join(data, "shell", "bash.sh") {
		t.Fatalf("bash: %q", got)
	}
	if got := strings.Join(paneShellArgs("/bin/bash", []string{"--norc"}, data), " "); got != "-l --norc" {
		t.Fatalf("bash with args: %q", got)
	}
	if got := paneShellArgs("/usr/bin/fish", nil, data); len(got) != 3 || got[1] != "-C" || !strings.Contains(got[2], "--move --path '"+filepath.Join(data, "shims")+"'") {
		t.Fatalf("fish: %q", got)
	}
	if got := strings.Join(paneShellArgs("/bin/zsh", nil, data), " "); got != "-l" {
		t.Fatalf("zsh: %q", got)
	}
	env := withPaneZDOTDIR("/bin/zsh", nil, []string{"ZDOTDIR=/mine", "A=1"}, data)
	if envValue(env, "ZDOTDIR") != filepath.Join(data, "shell", "zsh") || envValue(env, paneZDOTDIR) != "/mine" {
		t.Fatalf("zsh env %q", env)
	}
	env = withPaneZDOTDIR("/bin/zsh", nil, []string{"A=1"}, data)
	if envHas(env, paneZDOTDIR) {
		t.Fatalf("zsh env without ZDOTDIR %q", env)
	}
	if env := withPaneZDOTDIR("/bin/bash", nil, []string{"A=1"}, data); envHas(env, "ZDOTDIR") {
		t.Fatalf("bash got ZDOTDIR %q", env)
	}
}

// A pane tab's zsh, bash and fish run the person's startup files, which
// here put a folder in front of PATH, and still have the shims folder first.
func TestShellStartupKeepsShimsFirst(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	shellSrc := filepath.Join(filepath.Dir(file), "..", "..", "scripts", "shell")
	for _, name := range []string{"zsh", "bash", "fish"} {
		t.Run(name, func(t *testing.T) {
			shell, err := exec.LookPath(name)
			if err != nil {
				t.Skipf("no %s", name)
			}
			data := t.TempDir()
			if err := copyTree(shellSrc, filepath.Join(data, "shell")); err != nil {
				t.Fatal(err)
			}
			shims := filepath.Join(data, "shims")
			front := t.TempDir()
			os.MkdirAll(shims, 0o755)
			home := t.TempDir()
			switch name {
			case "zsh":
				writeFile(t, filepath.Join(home, ".zprofile"), "path=("+front+" $path)\n", 0o644)
				writeFile(t, filepath.Join(home, ".zshrc"), "typeset -g MINE=rc\n", 0o644)
			case "bash":
				writeFile(t, filepath.Join(home, ".bash_profile"), "export PATH="+front+":$PATH\nMINE=rc\n", 0o644)
			case "fish":
				writeFile(t, filepath.Join(home, ".config", "fish", "config.fish"), "set -gx PATH "+front+" $PATH\nset -g MINE rc\n", 0o644)
			}
			env := []string{"HOME=" + home, "TERM=dumb", "PATH=" + shims + ":/usr/bin:/bin"}
			env = withPaneZDOTDIR(shell, nil, env, data)
			args := append(paneShellArgs(shell, nil, data), "-i")
			c := exec.Command(shell, args...)
			c.Env = env
			c.Stdin = strings.NewReader("echo \"PATH=$PATH MINE=$MINE ZDOTDIR=$ZDOTDIR\"; exit\n")
			out, _ := c.CombinedOutput()
			line := ""
			for _, l := range strings.Split(string(out), "\n") {
				if i := strings.Index(l, "PATH="); i >= 0 && strings.Contains(l, "MINE=") {
					line = l[i:]
				}
			}
			path, _, _ := strings.Cut(strings.TrimPrefix(line, "PATH="), " ")
			first := strings.FieldsFunc(path, func(r rune) bool { return r == ':' || r == ' ' })
			if len(first) < 2 || first[0] != shims || first[1] != front || !strings.Contains(line, "MINE=rc") {
				t.Fatalf("%s: %q\n%s", name, line, out)
			}
			if strings.Contains(line, "ZDOTDIR="+data) {
				t.Fatalf("ZDOTDIR left pointing at Agent Pane's files: %q", line)
			}
		})
	}
}
