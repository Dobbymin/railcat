package catalog

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestProbe(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("TMPDIR", t.TempDir())
	top := t.TempDir()
	for _, tc := range []struct {
		cli, version, login, args, input, list, signedOut, empty string
		ids                                                      []string
	}{
		{"claude", "2.1.345 (Claude Code)", `auth:status) echo '{"loggedIn":true,"email":"user@example.test"}';;`,
			"-p --input-format stream-json --output-format stream-json --verbose --safe-mode --strict-mcp-config --no-session-persistence --tools ",
			`test "$input" = '{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}' || exit 2`,
			`{"type":"control_response","response":{"subtype":"success","request_id":"1","response":{"models":[{"value":"default"},{"value":"default","resolvedModel":"claude-opus-9-10"},{"value":"opus","resolvedModel":"claude-opus-9-10[1m]"},{"value":"claude-opus-9-10"},{"value":"haiku"},{"value":"user@example.test"}]}}}`,
			`echo '{"loggedIn":false}'; exit 1`, `{"type":"control_response","response":{"subtype":"success","request_id":"1","response":{"models":[]}}}`, []string{"claude-opus-9-10", "haiku"}},
		{"codex", "codex-cli 0.180.0", `login:status) echo 'Logged in using ChatGPT' >&2;;`, "debug models", "",
			`{"models":[{"slug":"gpt-6.3-astra","visibility":"list"},{"slug":"hidden","visibility":"hide"},{"slug":"gpt-reserve","visibility":"list"}]}`,
			`echo 'Not logged in' >&2; exit 1`, `{"models":[]}`, []string{"gpt-6.3-astra", "gpt-reserve"}},
		{"agy", "1.6.7", "", "models", "", "Fetching available models...\ngemini-helium-high\tLabel\nclaude-opus-5-5-low\tOther",
			`echo 'Error: Please sign in to view available models.' >&2; exit 1`, "Fetching available models...", []string{"gemini-helium-high", "claude-opus-5-5-low"}},
		{"gemini", "0.66.0", "", "--acp -e none --allowed-mcp-server-names none",
			`test "$input" = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}
{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":"'"$PWD"'","mcpServers":[]}}' || exit 2`,
			`{"id":2,"result":{"models":{"availableModels":[{"modelId":"gemini-pro"}]}}}
{"method":"notification"}
{"id":1,"result":{}}`, `echo '{"id":2,"error":{"code":-32000}}'`, `{"id":2,"result":{"models":{"availableModels":[]}}}`, []string{"gemini-pro"}},
	} {
		t.Run(tc.cli, func(t *testing.T) {
			file := filepath.Join(dir, tc.cli)
			if l := Probe(top, tc.cli, time.Second); l.State != "CLI_MISSING" {
				t.Fatal(l)
			}
			check := func(login, body, state string, timeout time.Duration) Listing {
				t.Helper()
				script := `#!/bin/sh
for f in * .[!.]*; do test ! -e "$f" || exit 2; done
echo 'user@example.test' >&2
case "$1:$2" in
--version:) echo '` + tc.version + `';;
` + login + `
*) test "$*" = '` + tc.args + `' || exit 2
input=$(/bin/cat)
` + tc.input + "\n" + body + ";;\nesac\n"
				if err := os.WriteFile(file, []byte(script), 0700); err != nil {
					t.Fatal(err)
				}
				l := Probe(top, tc.cli, timeout)
				if l.State != state {
					t.Fatal(l)
				}
				return l
			}
			good := "printf '%s\\n' '" + tc.list + "'"
			if l := check(tc.login, good, OK, 5*time.Second); !slices.Equal(l.IDs, tc.ids) || l.Version == "" || l.Login != "signed in" {
				t.Fatal(l)
			}
			if tc.login != "" {
				check(tc.login[:strings.IndexByte(tc.login, ')')+1]+tc.signedOut+";;", "exit 2", SignedOut, 5*time.Second)
				if l := check("auth:*|login:*) echo bad; exit 1;;", good, OK, 5*time.Second); l.Login != "unknown" {
					t.Fatal(l)
				}
			} else {
				check("", tc.signedOut, SignedOut, 5*time.Second)
			}
			for _, body := range []string{"echo malformed", "echo '" + tc.empty + "'", "exit 1", good + "; printf '%4194304s' x"} {
				check(tc.login, body, Unavailable, 5*time.Second)
			}
			check(tc.login, "/bin/sleep 3", Unavailable, 100*time.Millisecond)
		})
	}
}
