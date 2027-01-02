package catalog

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/Dobbymin/railcat/internal/verification"
)

const (
	OK          = "OK"
	Unavailable = "LIST_UNAVAILABLE"
	SignedOut   = "CLI_SIGNED_OUT"
	Interrupted = "INTERRUPTED"
)

type Listing struct {
	CLI     string   `json:"cli"`
	State   string   `json:"state"`
	Version string   `json:"version,omitempty"`
	Login   string   `json:"login,omitempty"`
	IDs     []string `json:"models"`
}

func (l Listing) NextAction() string {
	switch l.State {
	case "CLI_MISSING":
		return "install " + l.CLI
	case "CLI_UNTRUSTED":
		return "use a trusted " + l.CLI + " outside the project"
	case SignedOut:
		return "sign in to " + l.CLI
	case Unavailable:
		return "try again, or name a model with --model"
	}
	return ""
}

var ModelName = regexp.MustCompile(`^[A-Za-z0-9][\w.:-]*$`)

// LookCLI rejects a program the project itself could have supplied.
func LookCLI(top, name string) (binary, code string) {
	binary, err := exec.LookPath(name)
	if err != nil {
		return name, "CLI_MISSING"
	}
	real, err := filepath.EvalSymlinks(binary)
	if err != nil || !filepath.IsAbs(real) || strings.HasPrefix(real, top+string(filepath.Separator)) {
		return binary, "CLI_UNTRUSTED"
	}
	return binary, ""
}

// Capped drains the pipe even after the limit so the child can exit.
type Capped struct {
	Limit  int
	Over   bool
	Buffer bytes.Buffer
}

func (c *Capped) Write(p []byte) (int, error) {
	n := min(len(p), c.Limit-c.Buffer.Len())
	c.Buffer.Write(p[:n])
	c.Over = c.Over || n < len(p)
	return len(p), nil
}

var version = regexp.MustCompile(`^(?:codex-cli )?([0-9]+\.[0-9]+\.[0-9]+)(?: \(Claude Code\))?$`)

type runner struct {
	cli, binary, message string
	timeout              time.Duration
	state                *string
}

func newRunner(top, cli string, timeout time.Duration, state *string) *runner {
	binary, code := LookCLI(top, cli)
	if code != "" {
		*state = code
		return nil
	}
	return &runner{cli: cli, binary: binary, timeout: timeout, state: state}
}

func (r *runner) run(input string, args ...string) (string, string) {
	r.message = ""
	if *r.state == Interrupted { // the user stopped it: start nothing else
		return "", verification.Blocked
	}
	dir, err := os.MkdirTemp("", "railcat-models-*")
	if err != nil {
		return "", verification.Blocked
	}
	defer os.RemoveAll(dir)
	if r.cli == "gemini" && input != "" {
		cwd, _ := json.Marshal(dir)
		input += fmt.Sprintf(`{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":%s,"mcpServers":[]}}`+"\n", cwd)
	}
	out, stderr := Capped{Limit: 4 << 20}, Capped{Limit: 4 << 20}
	var stdin io.Reader = strings.NewReader(input)
	var stdout io.Writer = &out
	if r.cli == "codex" && args[0] == "app-server" {
		reader, writer, err := os.Pipe()
		if err != nil {
			return "", verification.Blocked
		}
		defer reader.Close()
		defer writer.Close()
		if _, err := writer.WriteString(input); err != nil {
			return "", verification.Blocked
		}
		stdin, stdout = reader, &codexOutput{out: &out, stdin: writer}
	}
	result, reason := verification.Execute(dir, append([]string{r.binary}, args...), stdin, stdout, &stderr, r.timeout)
	if reason == "interrupted" {
		*r.state = Interrupted
	}
	if out.Over || stderr.Over || result == verification.Blocked {
		return "", verification.Blocked
	}
	r.message = strings.TrimSpace(out.Buffer.String() + "\n" + stderr.Buffer.String())
	return strings.TrimSpace(out.Buffer.String()), result
}

func (r *runner) version() string {
	if out, result := r.run("", "--version"); result == verification.Pass {
		if m := version.FindStringSubmatch(out); m != nil {
			return m[1]
		}
	}
	return ""
}

func (r *runner) claude(input string) (string, string) {
	return r.run(input, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--tools", "")
}

// Probe keeps raw output local. Even a successful login can include account details.
func Probe(top, cli string, timeout time.Duration) Listing {
	l := Listing{CLI: cli, State: Unavailable, IDs: []string{}}
	r := newRunner(top, cli, timeout, &l.State)
	if r == nil {
		return l
	}
	run := r.run
	l.Version = r.version()
	l.Login = "unknown"
	var out, result string
	switch cli {
	case "claude":
		status, _ := run("", "auth", "status")
		var auth struct{ LoggedIn *bool }
		if json.Unmarshal([]byte(status), &auth) == nil && auth.LoggedIn != nil {
			if !*auth.LoggedIn {
				l.State, l.Login = SignedOut, "signed out"
				return l
			}
			l.Login = "signed in"
		}
		const init = `{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}` + "\n"
		out, result = r.claude(init)
	case "codex":
		_, login := run("", "login", "status")
		if login == verification.Fail && strings.Contains(r.message, "Not logged in") {
			l.State, l.Login = SignedOut, "signed out"
			return l
		}
		if login == verification.Pass && strings.Contains(r.message, "Logged in") {
			l.Login = "signed in"
		}
		out, result = run("", "debug", "models")
	case "agy":
		out, result = run("", "models")
		if result == verification.Fail && strings.Contains(r.message, "Please sign in to view available models") {
			l.State, l.Login = SignedOut, "signed out"
			return l
		}
	case "gemini":
		const init = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}` + "\n"
		out, result = run(init, "--acp", "-e", "none", "--allowed-mcp-server-names", "none")
	}
	ids, signedOut := list(cli, out)
	if signedOut {
		l.State, l.Login = SignedOut, "signed out"
		return l
	}
	if result != verification.Pass {
		return l
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if ModelName.MatchString(id) && !seen[id] {
			l.IDs = append(l.IDs, id)
			seen[id] = true
		}
	}
	if len(l.IDs) > 0 {
		l.State = OK
		if cli == "gemini" || cli == "agy" {
			l.Login = "signed in"
		}
	}
	return l
}

func list(cli, out string) (ids []string, signedOut bool) {
	switch cli {
	case "codex":
		var v struct {
			Models []struct{ Slug, Visibility string }
		}
		if json.Unmarshal([]byte(out), &v) == nil {
			for _, m := range v.Models {
				if m.Visibility == "list" {
					ids = append(ids, m.Slug)
				}
			}
		}
	case "agy":
		for line := range strings.SplitSeq(out, "\n") {
			if id, label, ok := strings.Cut(line, "\t"); ok && label != "" {
				ids = append(ids, id)
			}
		}
	case "claude":
		for line := range strings.SplitSeq(out, "\n") {
			var v struct {
				Type     string
				Response struct {
					Subtype   string
					RequestID string `json:"request_id"`
					Response  struct {
						Models []struct{ Value, ResolvedModel string }
					}
				}
			}
			if json.Unmarshal([]byte(line), &v) != nil || v.Type != "control_response" || v.Response.Subtype != "success" || v.Response.RequestID != "1" {
				continue
			}
			for _, m := range v.Response.Response.Models {
				id := m.ResolvedModel
				if id == "" {
					id = m.Value
				}
				if id != "default" {
					ids = append(ids, strings.TrimSuffix(id, "[1m]"))
				}
			}
			break
		}
	case "gemini":
		for line := range strings.SplitSeq(out, "\n") {
			var v struct {
				ID     int
				Error  struct{ Code int }
				Result struct {
					Models struct{ AvailableModels []struct{ ModelID string } }
				}
			}
			if json.Unmarshal([]byte(line), &v) != nil {
				continue
			}
			if v.Error.Code == -32000 {
				return nil, true
			}
			if v.ID == 2 {
				for _, m := range v.Result.Models.AvailableModels {
					ids = append(ids, m.ModelID)
				}
			}
		}
	}
	return ids, false
}
