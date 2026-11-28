package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"

	"github.com/spf13/cobra"
)

// paneAdapter is an agent definition's adapter: how that agent is told, in a
// pane tab only, that it runs in Agent Pane (docs/rfcs/0005).
type paneAdapter struct {
	// Args go before the arguments the agent is started with.
	Args []string `json:"args"`
	// Env is added to the agent's environment.
	Env map[string]string `json:"env"`
	// Yield lists conditions under which the adapter is skipped, because
	// the person set the same thing for their own reasons.
	Yield []paneYield `json:"yield"`
}

// paneYield holds when Env is set in the environment, or when the TOML
// file Toml sets Key at its top level.
type paneYield struct {
	Env  string `json:"env"`
	Toml string `json:"toml"`
	Key  string `json:"key"`
}

// shimsDir is the folder of links that make a typed agent command in a pane
// tab run exec-agent; only pane tabs have it on PATH.
var shimsDir = filepath.Join(dataDir, "shims")

// integrationsDir holds the pane-tab context the adapters point agents at.
var integrationsDir = filepath.Join(dataDir, "integrations")

const exitCommandNotFound = 127

func NewCmdExecAgent() *cobra.Command {
	return &cobra.Command{
		Use:   "exec-agent <id> [args...]",
		Short: "Run an agent definition's command, with its pane-tab adapter in a pane tab",
		Long: `Runs the command of agent definition <id> with args. In a pane tab
(AGENT_PANE=1) it first adds the definition's pane adapter, which tells the
agent it runs in Agent Pane. The launcher starts agents this way, and the
links in ~/.local/share/agent-pane/shims run it for a typed agent command.`,
		Hidden:             true,
		DisableFlagParsing: true,
		Args:               cobra.MinimumNArgs(1),
		PersistentPreRunE:  func(*cobra.Command, []string) error { return nil },
		RunE: func(cmd *cobra.Command, args []string) error {
			agent, ok := definitionByID(args[0])
			if !ok {
				return fmt.Errorf("no agent definition %q", args[0])
			}
			os.Exit(execAgent(agent, args[1:], cmd.ErrOrStderr()))
			return nil
		},
	}
}

// NewCmdRefreshShims rebuilds the shims folder; place.sh runs it.
func NewCmdRefreshShims() *cobra.Command {
	return &cobra.Command{
		Use:               "refresh-shims",
		Short:             "Rebuild the pane-tab shims folder from the enabled agent definitions",
		Hidden:            true,
		Args:              cobra.NoArgs,
		PersistentPreRunE: func(*cobra.Command, []string) error { return nil },
		RunE: func(cmd *cobra.Command, _ []string) error {
			l := currentLayout()
			changed, err := syncShims(filepath.Join(l.dataDir, "shims"), l.binary, l.goos, l.agents())
			if err != nil {
				return err
			}
			if changed {
				fmt.Fprintf(cmd.OutOrStdout(), "agent-pane: updated %s\n", l.show(filepath.Join(l.dataDir, "shims")))
			}
			return nil
		},
	}
}

// refreshInstalledShims rebuilds an installed Agent Pane's shims folder, so
// an agent turned on or off in config.json gets or loses its shim. It does
// nothing where no install has made the folder.
func refreshInstalledShims() {
	// One at a time, each reading config.json afresh, so the last refresh
	// applies the latest file and an older one cannot undo it.
	refreshShimsMu.Lock()
	defer refreshShimsMu.Unlock()
	l := currentLayout()
	dir := filepath.Join(l.dataDir, "shims")
	if !isRegularFile(l.binary) || !isDir(dir) {
		return
	}
	if _, err := syncShims(dir, l.binary, l.goos, l.agents()); err != nil {
		log.Printf("could not rebuild %s: %v", dir, err)
	}
}

var refreshShimsMu sync.Mutex

// RunShim runs exec-agent for the definition the name this program was
// started as is a shim for, when there is one, and reports whether it did.
// A shim is a link to the binary named after an agent's command.
func RunShim(argv0 string, args []string) (int, bool) {
	name := shimName(runtime.GOOS, argv0)
	if name == "agent-pane" || name == "" {
		return 0, false
	}
	if agent, ok := shimAgent(runtime.GOOS, definitions(), name); ok {
		return execAgent(agent, args, os.Stderr), true
	}
	return 0, false
}

func shimName(goos, argv0 string) string {
	name := filepath.Base(argv0)
	if goos == "windows" && strings.EqualFold(filepath.Ext(name), ".exe") {
		name = name[:len(name)-len(".exe")]
	}
	return name
}

// shimBase is the name of command's shim without the .exe a Windows shim
// adds: on Windows command without a program extension, so "codex.exe" and
// "codex.cmd" get the shim "codex.exe", which typing "codex" runs first.
func shimBase(goos, command string) string {
	if goos == "windows" {
		if ext := strings.ToLower(filepath.Ext(command)); slices.Contains([]string{".com", ".exe", ".bat", ".cmd"}, ext) {
			return command[:len(command)-len(ext)]
		}
	}
	return command
}

// hasShim reports whether agent gets a shim: enabled, with an adapter, and a
// bare command name other than agent-pane's own.
func hasShim(goos string, agent Agent) bool {
	return agent.Enabled && agent.Pane != nil && !strings.ContainsAny(agent.Command, `/\`) && shimBase(goos, agent.Command) != "agent-pane"
}

// shimAgent is the definition the shim name runs: the first that has a shim
// under that name, so it is the one that made it, else the first enabled one
// with that command, for a shim not yet removed.
func shimAgent(goos string, agents []Agent, name string) (Agent, bool) {
	same := func(a, b string) bool { return a == b || goos == "windows" && strings.EqualFold(a, b) }
	for _, agent := range agents {
		if hasShim(goos, agent) && same(shimBase(goos, agent.Command), name) {
			return agent, true
		}
	}
	for _, agent := range agents {
		if agent.Enabled && same(shimBase(goos, agent.Command), name) {
			return agent, true
		}
	}
	return Agent{}, false
}

// definitions is the agent catalog without looking any command up, which
// exec-agent and the shims need and which would cost a login shell.
func definitions() []Agent {
	overrides := map[string]*bool{}
	if cfg, err := readConfigMap(); err == nil {
		overrides = agentEnabledOverrides(cfg)
	}
	return loadAgents(shippedAgentsDir, userAgentsDir, overrides, "")
}

// agents is the catalog of the installation l describes, for its shims.
func (l installLayout) agents() []Agent {
	overrides := map[string]*bool{}
	if data, err := os.ReadFile(filepath.Join(l.configDir, "config.json")); err == nil {
		var cfg map[string]any
		if json.Unmarshal(data, &cfg) == nil {
			overrides = agentEnabledOverrides(cfg)
		}
	}
	return loadAgents(filepath.Join(l.dataDir, "agents"), filepath.Join(l.configDir, "agents"), overrides, "")
}

func definitionByID(id string) (Agent, bool) {
	for _, agent := range definitions() {
		if agent.ID == id {
			return agent, true
		}
	}
	return Agent{}, false
}

// execAgent runs agent's command with args, and the adapter in a pane tab,
// and returns the exit status when it does not replace this process.
func execAgent(agent Agent, args []string, stderr io.Writer) int {
	env := os.Environ()
	argv, env, ok := agentInvocation(agent, args, env, dataDir, homeDir)
	if !ok {
		fmt.Fprintf(stderr, "%s: command not found\n", agent.Command)
		return exitCommandNotFound
	}
	return runAgentProcess(argv, env, stderr)
}

// agentInvocation is the command line and environment exec-agent runs:
// agent's command found on env's PATH (see agentLookupPATH), then the
// adapter's args when env is a pane tab's and no yield condition holds,
// then args. ok is false when the command is not found.
func agentInvocation(agent Agent, args, env []string, data, home string) (argv, outEnv []string, ok bool) {
	shims := filepath.Join(data, "shims")
	lookEnv := []string{"PATH=" + agentLookupPATH(runtime.GOOS, envValueFold(env, "PATH"), shims), "PATHEXT=" + envValueFold(env, "PATHEXT")}
	bin, ok := resolveCommand(agent.Dir, agent.Command, lookEnv)
	if !ok {
		return nil, nil, false
	}
	argv = []string{bin}
	if agent.Pane != nil && envValue(env, envPresence) == "1" && !yields(agent.Pane.Yield, env, home) {
		if values, ok := paneValues(data); ok {
			for _, arg := range agent.Pane.Args {
				argv = append(argv, values.Replace(arg))
			}
			keys := make([]string, 0, len(agent.Pane.Env))
			for key := range agent.Pane.Env {
				keys = append(keys, key)
			}
			slices.Sort(keys)
			for _, key := range keys {
				env = setEnvFold(env, key, values.Replace(agent.Pane.Env[key]))
			}
		}
	}
	return append(argv, args...), env, true
}

// paneValues fills the placeholders adapters use. ok is false when the
// context is not installed, and the agent then runs without its adapter.
func paneValues(data string) (*strings.Replacer, bool) {
	context := filepath.Join(data, "integrations", "context.md")
	raw, err := os.ReadFile(context)
	if err != nil {
		return nil, false
	}
	text := strings.TrimRight(string(raw), "\r\n")
	return strings.NewReplacer(
		"{contextText}", text,
		"{contextTOML}", tomlString(text),
		"{contextJSON}", jsonString(context),
		"{context}", context,
		"{data}", data,
	), true
}

// tomlString is s as a TOML string: a literal string when s allows one, so
// it holds no quote a Windows batch file could not be given.
func tomlString(s string) string {
	if !strings.ContainsAny(s, "'\r\n") && !strings.ContainsFunc(s, isControl) {
		return "'" + s + "'"
	}
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			if isControl(r) {
				fmt.Fprintf(&b, `\u%04X`, r)
			} else {
				b.WriteRune(r)
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}

func isControl(r rune) bool {
	return r < 0x20 && r != '\t' || r == 0x7f
}

func jsonString(s string) string {
	var b bytes.Buffer
	b.WriteByte('"')
	for _, r := range s {
		switch {
		case r == '"' || r == '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r < 0x20:
			fmt.Fprintf(&b, `\u%04x`, r)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

// yields reports whether any condition holds: an env condition when the
// variable is set, a toml condition when the file sets the key at its top
// level.
func yields(conds []paneYield, env []string, home string) bool {
	for _, c := range conds {
		if c.Env != "" && envHas(env, c.Env) {
			return true
		}
		if c.Toml != "" && c.Key != "" && tomlHasTopKey(expandPath(c.Toml, env, home), c.Key) {
			return true
		}
	}
	return false
}

func envHas(env []string, key string) bool {
	for _, e := range env {
		k, _, _ := strings.Cut(e, "=")
		if k == key || runtime.GOOS == "windows" && strings.EqualFold(k, key) {
			return true
		}
	}
	return false
}

func envValueFold(env []string, key string) string {
	if runtime.GOOS != "windows" {
		return envValue(env, key)
	}
	for _, e := range env {
		if k, v, ok := strings.Cut(e, "="); ok && strings.EqualFold(k, key) {
			return v
		}
	}
	return ""
}

// expandPath expands $NAME, ${NAME} and ${NAME:-default} from env, then a
// leading ~/ to home.
func expandPath(path string, env []string, home string) string {
	path = os.Expand(path, func(name string) string {
		name, def, hasDef := strings.Cut(name, ":-")
		if v := envValueFold(env, name); v != "" || !hasDef {
			return v
		}
		return def
	})
	if rest, ok := strings.CutPrefix(path, "~/"); ok {
		return filepath.Join(home, rest)
	}
	return path
}

// tomlHasTopKey reports whether the TOML file at path sets key before its
// first table header. It reads bare and quoted keys, which is all a top-level
// assignment of a plain key can be, and steps over strings, comments, arrays
// and inline tables, so a value's lines are never taken for a key or a header.
func tomlHasTopKey(path, key string) bool {
	data, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	s := string(data)
	depth := 0    // brackets and braces open in the current value
	start := true // at the start of a key/value pair or a header
	for i := 0; i < len(s); {
		switch c := s[i]; {
		case c == '\n':
			start = depth == 0
			i++
		case c == ' ' || c == '\t' || c == '\r':
			i++
		case c == '#':
			for i < len(s) && s[i] != '\n' {
				i++
			}
		case start:
			if c == '[' {
				return false
			}
			start = false
			end := tomlKeyEnd(s, i)
			if end < 0 {
				return false
			}
			name := strings.TrimSpace(s[i:end])
			if name == key || name == `"`+key+`"` || name == "'"+key+"'" {
				return true
			}
			i = end + 1
		case c == '"' || c == '\'':
			i = tomlStringEnd(s, i)
		case c == '[' || c == '{':
			depth++
			i++
		case c == ']' || c == '}':
			if depth > 0 {
				depth--
			}
			i++
		default:
			i++
		}
	}
	return false
}

// tomlKeyEnd is the index of the = that ends the key starting at s[i], or -1
// when the line has none.
func tomlKeyEnd(s string, i int) int {
	for i < len(s) {
		switch s[i] {
		case '=':
			return i
		case '\n':
			return -1
		case '"', '\'':
			i = tomlStringEnd(s, i)
		default:
			i++
		}
	}
	return -1
}

// tomlStringEnd is the index just past the string that opens at s[i]: basic
// or literal, on one line or multiline.
func tomlStringEnd(s string, i int) int {
	q := s[i]
	if triple := strings.Repeat(string(q), 3); strings.HasPrefix(s[i:], triple) {
		for j := i + 3; j < len(s); j++ {
			if q == '"' && s[j] == '\\' {
				j++
				continue
			}
			if strings.HasPrefix(s[j:], triple) {
				// Up to two more quotes belong to the string.
				end := j + 3
				for n := 0; n < 2 && end < len(s) && s[end] == q; n++ {
					end++
				}
				return end
			}
		}
		return len(s)
	}
	for j := i + 1; j < len(s); j++ {
		switch {
		case q == '"' && s[j] == '\\':
			j++
		case s[j] == q:
			return j + 1
		case s[j] == '\n':
			return j
		}
	}
	return len(s)
}

// withoutPathEntry is list without the entries that name dir.
func withoutPathEntry(goos, list, dir string) string {
	sep := string(os.PathListSeparator)
	if goos == "windows" {
		sep = ";"
	}
	var out []string
	for _, entry := range splitPathList(goos, list) {
		if entry != "" && samePath(goos, entry, dir) {
			continue
		}
		out = append(out, entry)
	}
	return strings.Join(out, sep)
}

// agentLookupPATH is list as exec-agent searches it for an agent's command:
// without the shims folder under any spelling or link to it, so a shim never
// finds itself, and without relative entries, which the pane tab's working
// folder would decide, so a repository cannot stand in for the agent.
func agentLookupPATH(goos, list, shims string) string {
	sep := string(os.PathListSeparator)
	if goos == "windows" {
		sep = ";"
	}
	shimsInfo, _ := os.Stat(shims)
	var out []string
	for _, entry := range splitPathList(goos, list) {
		if entry == "" || !filepath.IsAbs(entry) || samePath(goos, entry, shims) {
			continue
		}
		if info, err := os.Stat(entry); err == nil && shimsInfo != nil && os.SameFile(info, shimsInfo) {
			continue
		}
		out = append(out, entry)
	}
	return strings.Join(out, sep)
}

// withShimsFirst puts dir at the front of env's PATH, removing any other copy
// of it, when dir exists.
func withShimsFirst(goos string, env []string, dir string) []string {
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return env
	}
	sep := string(os.PathListSeparator)
	if goos == "windows" {
		sep = ";"
	}
	rest := withoutPathEntry(goos, envValueFold(env, "PATH"), dir)
	path := dir
	if rest != "" {
		path += sep + rest
	}
	if goos == "windows" {
		return setEnvFold(env, "PATH", path)
	}
	out := make([]string, 0, len(env)+1)
	for _, e := range env {
		if !strings.HasPrefix(e, "PATH=") {
			out = append(out, e)
		}
	}
	return append(out, "PATH="+path)
}

// shimNames are the entries the shims folder should hold: one per enabled
// definition with an adapter, named after its command.
func shimNames(goos string, agents []Agent) []string {
	var out []string
	for _, agent := range agents {
		if !hasShim(goos, agent) {
			continue
		}
		name := shimBase(goos, agent.Command)
		if goos == "windows" {
			name += ".exe"
		}
		if !slices.ContainsFunc(out, func(n string) bool { return n == name || goos == "windows" && strings.EqualFold(n, name) }) {
			out = append(out, name)
		}
	}
	slices.Sort(out)
	return out
}

// syncShims makes dir hold exactly the shims for agents, each a symlink to
// binary, or on Windows a hard link (a copy when linking fails). A Windows
// shim still running is moved aside, and removed by a later sync once it has
// exited. It reports whether it changed anything.
func syncShims(dir, binary, goos string, agents []Agent) (bool, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false, err
	}
	want := shimNames(goos, agents)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false, err
	}
	changed := false
	for _, entry := range entries {
		if oldCopy.MatchString(entry.Name()) {
			os.Remove(filepath.Join(dir, entry.Name()))
			continue
		}
		if !slices.Contains(want, entry.Name()) {
			if err := removeShim(goos, filepath.Join(dir, entry.Name())); err != nil {
				return changed, err
			}
			changed = true
		}
	}
	for _, name := range want {
		path := filepath.Join(dir, name)
		if shimPointsAt(goos, path, binary) {
			continue
		}
		if err := removeShim(goos, path); err != nil {
			return changed, err
		}
		if err := makeShim(goos, path, binary); err != nil {
			return changed, fmt.Errorf("could not write %s: %w", path, err)
		}
		changed = true
	}
	return changed, nil
}

// removeShim removes path, or on Windows, where a running program's file
// cannot be deleted, moves it aside when it cannot.
func removeShim(goos, path string) error {
	err := os.RemoveAll(path)
	if err != nil && goos == "windows" {
		_, err = moveAside(path)
	}
	return err
}

func makeShim(goos, path, binary string) error {
	if goos != "windows" {
		return os.Symlink(binary, path)
	}
	if err := os.Link(binary, path); err == nil {
		return nil
	}
	data, err := os.ReadFile(binary)
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o755)
}

// shimPointsAt reports whether path is a shim for binary: a symlink to it,
// or on Windows the same file or a copy of it.
func shimPointsAt(goos, path, binary string) bool {
	if goos != "windows" {
		target, err := os.Readlink(path)
		return err == nil && target == binary
	}
	a, err := os.Stat(path)
	if err != nil || !a.Mode().IsRegular() {
		return false
	}
	b, err := os.Stat(binary)
	if err != nil {
		return false
	}
	if os.SameFile(a, b) {
		return true
	}
	same, err := sameFile(binary, path)
	return err == nil && same
}

// checkShims is doctor's shims check: "" when dir holds exactly the shims
// for agents, each pointing at binary.
func checkShims(dir, binary, goos string, agents []Agent) string {
	want := shimNames(goos, agents)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return dir + " is missing"
	}
	if err != nil {
		return err.Error()
	}
	for _, entry := range entries {
		if !slices.Contains(want, entry.Name()) && !oldCopy.MatchString(entry.Name()) {
			return fmt.Sprintf("%s is not a shim for an enabled agent", filepath.Join(dir, entry.Name()))
		}
	}
	for _, name := range want {
		path := filepath.Join(dir, name)
		if _, err := os.Lstat(path); err != nil {
			return path + " is missing"
		}
		if !shimPointsAt(goos, path, binary) {
			return fmt.Sprintf("%s does not point at %s", path, binary)
		}
	}
	return ""
}
