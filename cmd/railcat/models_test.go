package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Dobbymin/railcat/internal/execution"
)

func TestModels(t *testing.T) {
	s := newSandbox(t, "models: {providers: [anthropic, google], roles: {debater: anthropic/pinned}}\n")
	dir := t.TempDir()
	s.env = append(s.env, "PATH="+dir, "FAKE="+dir, execution.UnattendedEnv+"=scheduled")
	fake := func(name, body string) {
		t.Helper()
		script := `#!/bin/sh
echo "$*" >> "$FAKE/` + name + `.calls"
echo "user@example.test" >&2
` + body
		if err := os.WriteFile(filepath.Join(dir, name), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	check := func(args string, want ...string) string {
		t.Helper()
		cmd := s.command(strings.Fields(args)...)
		cmd.Stderr = nil
		out, err := cmd.CombinedOutput()
		got := string(out)
		if err != nil || strings.Contains(got, "user@example.test") {
			t.Fatal(args, err, got)
		}
		for _, w := range want {
			if !strings.Contains(got, w) {
				t.Errorf("%s: missing %s in %s", args, w, got)
			}
		}
		return got
	}
	fake("claude", `case "$1" in
--version) echo '2.1.345 (Claude Code)';;
auth) echo '{"loggedIn":true,"email":"user@example.test"}';;
-p) echo '{"type":"control_response","response":{"subtype":"success","request_id":"1","response":{"models":[{"value":"claude-opus-9-10"},{"value":"user@example.test"}]}}}';;
*) exit 1;;
esac`)
	fake("codex", "exit 1")
	fake("agy", `case "$1" in
--version) echo 1.6.7;;
models) printf 'claude-opus-5-5-low\tuser@example.test\ngemini-neon-high\tNeon\n';;
esac`)
	if got := check("model --role reviewer --provider anthropic"); got != "OK OK\nmodel tier=deep model= reason=role reviewer, difficulty medium\n" {
		t.Fatal(got)
	}
	s.cli("PROVIDER_NOT_ALLOWED", "model --role worker --cli codex")
	s.cli("MODEL_UNSUPPORTED", "model --role worker --cli claude --provider google")
	s.cli("MODEL_UNSUPPORTED", "model --role debater --cli claude --available anthropic/other")
	s.cli("INVALID_MODEL_REQUEST", "model --role invalid --cli claude")
	for _, name := range []string{"codex", "claude"} {
		if _, err := os.Stat(filepath.Join(dir, name+".calls")); !os.IsNotExist(err) {
			t.Fatal(name, err)
		}
	}
	check("models", "PROVIDER_NOT_ALLOWED", "CLI_MISSING", "install gemini", "claude-opus-5-6", "claude-sonnet-5-6", "claude update", "Claude Code", "google/gemini-neon-high", "anthropic/claude-opus-9-10")
	check("models --json", "\"version\":\"2.1.345\"", "\"tiers\"", "\"models\"", "\"notices\"")
	check("model --role reviewer --cli claude", "tier=deep", "anthropic/claude-opus-9-10", "newest listed opus", "claude update")
	check("model --role debater --cli claude --json", "anthropic/pinned", "not in the list", "claude update")
	check("model --role debater --cli claude --model anthropic/claude-opus-5-6", "anthropic/claude-opus-5-6", "not in the list", "claude update")
	check("model --role debater --cli claude --model anthropic/claude-opus-9-10", "model=anthropic/claude-opus-9-10", "set by the user")
	for _, name := range []string{"claude", "agy"} {
		calls, err := os.ReadFile(filepath.Join(dir, name+".calls"))
		if err != nil || strings.Contains(string(calls), "update") {
			t.Fatal(err, string(calls))
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "codex.calls")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	for _, code := range []string{"CLI_MISSING", "CLI_UNTRUSTED", "CLI_SIGNED_OUT"} {
		switch code {
		case "CLI_UNTRUSTED":
			s.write("gemini", "#!/bin/sh\nexit 1")
			if err := os.Chmod(filepath.Join(s.dir, "gemini"), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(filepath.Join(s.dir, "gemini"), filepath.Join(dir, "gemini")); err != nil {
				t.Fatal(err)
			}
		case "CLI_SIGNED_OUT":
			if err := os.Remove(filepath.Join(dir, "gemini")); err != nil {
				t.Fatal(err)
			}
			fake("gemini", `echo '{"id":2,"error":{"code":-32000}}'`)
		}
		if r := s.cli(code, "model --role worker --cli gemini"); r.NextAction == "" {
			t.Fatal(r)
		}
	}
	fake("agy", "echo malformed")
	check("model --role worker --cli agy", "model= reason=", "list unavailable", "CLI default")
}
