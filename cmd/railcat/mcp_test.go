package main

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// mcp is a running server, started outside the project it is asked about.
type mcp struct {
	sandbox
	in  io.WriteCloser
	out *bufio.Reader
}

func (s sandbox) mcp() mcp {
	s.t.Helper()
	cmd := s.command("mcp")
	cmd.Dir = s.t.TempDir()
	in, _ := cmd.StdinPipe()
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(func() {
		in.Close()
		if err := cmd.Wait(); err != nil {
			s.t.Error("server:", err)
		}
	})
	return mcp{s, in, bufio.NewReader(out)}
}

// ask sends one line and returns the answer to it.
func (m mcp) ask(line string) string {
	m.t.Helper()
	if _, err := io.WriteString(m.in, line+"\n"); err != nil {
		m.t.Fatal(err)
	}
	reply, err := m.out.ReadString('\n')
	if err != nil {
		m.t.Fatal(line, err)
	}
	return reply
}

func (m mcp) tool(name, arguments string) (string, bool) {
	m.t.Helper()
	reply := m.ask(`{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"` + name + `","arguments":` + arguments + `}}`)
	var r struct {
		ID     int
		Result struct {
			Content []struct{ Type, Text string }
			IsError *bool
		}
	}
	if err := json.Unmarshal([]byte(reply), &r); err != nil || r.ID != 7 || len(r.Result.Content) != 1 || r.Result.IsError == nil {
		m.t.Fatal(name, arguments, reply)
	}
	return r.Result.Content[0].Text, *r.Result.IsError
}

// same wants code from both, the same bytes, and an error exactly where the CLI exits nonzero.
// arguments and flags say the same thing; request goes to stdin and to the request argument.
func (m mcp) same(code, name, arguments, request string, flags ...string) {
	m.t.Helper()
	cmd := m.command(append(append(strings.Split(name, "_"), flags...), "--json")...)
	cmd.Stdin = strings.NewReader(request)
	cli, _ := cmd.Output()
	if request != "" {
		arguments += `,"request":` + request
	}
	got, refused := m.tool(name, `{"dir":"`+m.dir+`"`+arguments+`}`)
	if got != string(cli) || refused != (cmd.ProcessState.ExitCode() != 0) || !strings.Contains(got, `"code":"`+code+`"`) {
		m.t.Errorf("%s%s %s: want %s\ncli %d %s\nmcp %t %s", name, arguments, request, code, cmd.ProcessState.ExitCode(), cli, refused, got)
	}
	if allowed := code == "OK" || code == "ELIGIBLE" || code == "LISTED"; refused == allowed {
		m.t.Errorf("%s%s: %s refused=%t", name, arguments, code, refused)
	}
}

func TestMCPPolicyAnswersLikeTheCLI(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "schema_version: 2\nrisk: {critical: [data]}\n")
	m := s.mcp()
	for request, code := range map[string]string{
		`{"action":"edit","target":"src/a.go"}`:                             "OK",
		`{"action":"edit","target":"auth/a.go","risk":"low"}`:               "REVIEW_REQUIRED",
		`{"action":"commit","target":"main"}`:                               "PROTECTED_BRANCH",
		`{"action":"force-push","target":"x"}`:                              "PROHIBITED",
		`{"action":"merge","target":"x"}`:                                   "EVIDENCE_REQUIRED",
		`{"action":"edit","target":"data/x"}`:                               "DIRECT_APPROVAL_REQUIRED",
		`{"action":"edit","target":"../x"}`:                                 "INVALID_REQUEST",
		`{"action":"edit","action":"read","target":"x"}`:                    "INVALID_REQUEST",
		`{"action":"read","Target":"x"}`:                                    "INVALID_REQUEST",
		`{"action":"delete-data","target":"prod","approval":"yes"}`:         "INVALID_REQUEST",
		`{"action":"read","target":"x"` + strings.Repeat(" ", 16384) + `}`:  "INVALID_REQUEST",
		`{"action":"read","target":"<x>&"}`:                                 "OK",
		`"{\"action\":\"read\",\"target\":\"x\"}"`:                          "INVALID_REQUEST",
		"{\"action\":\"read\",\"target\":\"\xff\"}":                         "INVALID_REQUEST",
		`{"action":"edit","target":"` + strings.Repeat("a/", 40000) + `b"}`: "INVALID_REQUEST",
	} {
		m.same(code, "policy_check", "", request)
	}
	m.same("INVALID_REQUEST", "policy_check", "", "")
	m.same("INVALID_COMMAND", "policy_check", `,"risk":"low"`, `{"action":"read","target":"x"}`, "--risk=low")

	// the server holds no old settings
	s.write(".railcat/config.yaml", "schema_version: 2\nexecution: {mode: guided}\n")
	m.same("REVIEW_REQUIRED", "policy_check", "", `{"action":"edit","target":"src/a.go"}`)
	s.write(".railcat/config.yaml", "[")
	m.same("INVALID_CONFIG", "policy_check", "", `{"action":"read","target":"x"}`)
	m.same("INVALID_CONFIG", "review_gate", `,"author":"anthropic"`, "", "--author=anthropic")
}

func TestMCPGateAnswersLikeTheCLI(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	m := b.mcp()
	gate := func(code string) {
		t.Helper()
		m.same(code, "review_gate", `,"author":"anthropic","require":"unit"`, "", "--author=anthropic", "--require=unit")
	}
	m.same("CHECK_MISSING", "verify_status", `,"require":"unit"`, "", "--require=unit")
	gate("NOT_ELIGIBLE")
	b.check()
	b.record("OK", `{"findings":[]}`)
	gate("NOT_ELIGIBLE")
	b.cross("OK")
	gate("ELIGIBLE")
	m.same("OK", "verify_status", `,"require":"unit"`, "", "--require=unit")
	m.same("LISTED", "verify_status", "", "")
	m.same("INVALID_REQUEST", "verify_status", `,"require":""`, "", "--require=")
	m.same("NOT_ELIGIBLE", "review_gate", `,"author":"anthropic","require":"unit","risk":"critical"`, "", "--author=anthropic", "--require=unit", "--risk=critical")
	m.same("NOT_ELIGIBLE", "review_gate", `,"author":"anthropic","require":"unit","risk":"--json"`, "", "--author=anthropic", "--require=unit", "--risk=--json")
	// a misspelled or help flag never turns into an answer without it
	m.same("INVALID_COMMAND", "review_gate", `,"author":"anthropic","require":"unit","rsik":"critical"`, "", "--author=anthropic", "--require=unit", "--rsik=critical")
	m.same("INVALID_COMMAND", "review_gate", `,"author":"anthropic","require":"unit","help":""`, "", "--author=anthropic", "--require=unit", "--help=")

	// each worktree is judged by itself, in any order
	main, linked := m.dir, filepath.Join(t.TempDir(), "linked")
	b.git("worktree", "add", "-q", "-b", "feat/y", linked)
	m.dir = linked
	gate("ELIGIBLE")
	m.write("a.txt", "x")
	gate("NOT_ELIGIBLE")
	m.dir = main
	gate("ELIGIBLE")
	// a path through a link keeps its spelling, as in a shell
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(filepath.Join(main, "auth"), link); err != nil {
		t.Fatal(err)
	}
	m.dir = link
	m.env = append(m.env, "PWD="+link)
	if err := os.Symlink("login.go", filepath.Join(main, "auth/alias")); err != nil {
		t.Fatal(err)
	}
	m.same("INVALID_REQUEST", "policy_check", "", `{"action":"read","target":"alias"}`) // the root is the link, not the repository

	// without a usable dir there is no answer about the last one
	for arguments, code := range map[string]string{
		`{"author":"anthropic","require":"unit"}`:                                             "INVALID_ARGUMENTS",
		`{"dir":"repo","author":"anthropic","require":"unit"}`:                                "INVALID_ARGUMENTS",
		`{"dir":"` + main + `/none","author":"anthropic","require":"unit"}`:                   "INVALID_DIR",
		`{"dir":"` + main + `","dir":"` + linked + `","author":"anthropic","require":"unit"}`: "INVALID_ARGUMENTS",
		`{"dir":"` + main + `","author":"anthropic","require":["unit"]}`:                      "INVALID_ARGUMENTS",
		`null`: "INVALID_ARGUMENTS",
	} {
		if got, refused := m.tool("review_gate", arguments); !refused || !strings.Contains(got, `"status":"BLOCKED","code":"`+code+`"`) {
			t.Errorf("%s: %t %s", arguments, refused, got)
		}
	}
}

func TestMCPProtocol(t *testing.T) {
	t.Parallel()
	m := newSandbox(t, "schema_version: 2\n").mcp()
	for _, c := range [][2]string{
		{`{"jsonrpc":"2.0","id":"d","method":"server/discover","params":{}}`, `"error":{"code":-32601`}, // newer clients then use initialize
		{`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`, `"protocolVersion":"2025-06-18"`},
		{`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2099-01-01"}}`, `"protocolVersion":"2025-11-25"`},
		{`{"jsonrpc":"2.0","method":"notifications/initialized"}` + "\n\n" + `{"jsonrpc":"2.0","id":"a","method":"ping"}`, `"id":"a","jsonrpc":"2.0","result":{}`}, // no answer to the first
		{`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"verify_run","arguments":{}}}`, `"error":{"code":-32602`},
		{`{"jsonrpc":`, `"error":{"code":-32700`},
		{`[]`, `"error":{"code":-32600`},
		{`{"id":3}`, `"error":{"code":-32600`},
	} {
		if got := m.ask(c[0]); !strings.Contains(got, c[1]) {
			t.Errorf("%s: %s", c[0], got)
		}
	}
	// nothing that runs, records, merges or sends code
	list := m.ask(`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	var r struct {
		Result struct{ Tools []struct{ Name string } }
	}
	if err := json.Unmarshal([]byte(list), &r); err != nil || len(r.Result.Tools) != 3 ||
		r.Result.Tools[0].Name != "policy_check" || r.Result.Tools[1].Name != "verify_status" || r.Result.Tools[2].Name != "review_gate" {
		t.Error(list)
	}
}
