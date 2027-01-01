package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/Dobbymin/railcat/internal/execution"
)

// Revisions with the initialize handshake, newest first. 2025-03-26 is left out: it requires batches.
// shortcut: a client that only speaks 2026-07-28 or later cannot connect; add server/discover when one is used.
var protocols = []string{"2025-11-25", "2025-06-18", "2024-11-05"}

type tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Schema      map[string]any `json:"inputSchema"`
	words       []string
}

// Only commands that judge. `verify run` would execute commands out of sight of the command guard,
// and `review cross` sends code to another vendor: both stay in the CLI, like everything that records.
var tools = []tool{
	judge("policy check", "Judge one proposed action before doing it. Only ALLOW permits it; ASK, DENY and BLOCKED do not. Nothing is executed.",
		map[string]any{"request": map[string]any{
			"type": "object", "required": []string{"action", "target"}, "additionalProperties": false,
			"properties": map[string]any{
				"action": text("read test edit commit push merge deploy delete-data change-permissions irreversible-migration force-push skip-checks delete-volume"),
				"target": text("Path from the project root, branch, or what the action is applied to"),
				"risk":   text("low medium high critical"),
			}}}, "request"),
	judge("verify status", "Check whether the named checks passed for the present content of dir. Without require it only lists them.",
		map[string]any{"require": text("Check names, separated by commas"), "run": text("Run id"), "task": text("Task id, with run")}),
	judge("review gate", "Judge whether the commit in dir meets the conditions for a merge without asking the user. ELIGIBLE is not a permission to merge: deployments that no workflow file shows (Vercel and others) are unknown here, so the merge still goes through the check of the railcat-github skill (pr.sh merge).",
		map[string]any{"author": text("Vendor that wrote the change: anthropic, openai or google"), "require": text("Check names, separated by commas"),
			"base": text("Commit to judge from; it can only widen the change"), "risk": text("low medium high critical"), "run": text("Run id"), "task": text("Task id, with run")}, "author"),
}

func text(description string) map[string]any {
	return map[string]any{"type": "string", "description": description}
}

func judge(command, description string, properties map[string]any, required ...string) tool {
	properties["dir"] = text("Absolute path of the worktree to judge. The CLI judges its working directory; this takes its place.")
	return tool{strings.ReplaceAll(command, " ", "_"), description + " Same answer as `railcat " + command + " --json`.",
		map[string]any{"type": "object", "properties": properties, "required": append([]string{"dir"}, required...), "additionalProperties": false}, strings.Fields(command)}
}

// object splits a JSON object without decoding its values. Like request, it refuses duplicate keys and folds no case.
func object(b []byte) (map[string]json.RawMessage, bool) {
	d := json.NewDecoder(bytes.NewReader(b))
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return nil, false
	}
	fields := map[string]json.RawMessage{}
	for d.More() {
		t, err := d.Token()
		k, ok := t.(string)
		var v json.RawMessage
		if err != nil || !ok || fields[k] != nil || d.Decode(&v) != nil {
			return nil, false
		}
		fields[k] = v
	}
	if _, err := d.Token(); err != nil {
		return nil, false
	}
	_, err := d.Token()
	return fields, err == io.EOF
}

func str(b json.RawMessage) (string, bool) {
	var s *string
	if json.Unmarshal(b, &s) != nil || s == nil {
		return "", false
	}
	return *s, true
}

// call runs the CLI command of a tool in dir and returns its JSON answer and exit code.
func (t tool) call(arguments json.RawMessage) (string, int) {
	var out bytes.Buffer
	refuse := func(code, next string) (string, int) {
		exit := print(execution.Response{Status: "BLOCKED", Code: code, NextAction: next}, true, &out)
		return out.String(), exit
	}
	fields, ok := object(arguments)
	dir, isText := str(fields["dir"])
	if !ok || !isText || !filepath.IsAbs(dir) {
		return refuse("INVALID_ARGUMENTS", "pass dir, the absolute path of the worktree, and each argument once")
	}
	delete(fields, "dir")
	var input json.RawMessage
	if t.Name == "policy_check" {
		input = fields["request"] // verbatim: the CLI decoder judges duplicate keys and size
		delete(fields, "request")
	}
	args := slices.Clone(t.words)
	for name, raw := range fields {
		value, ok := str(raw)
		if !ok {
			return refuse("INVALID_ARGUMENTS", name+" must be a string")
		}
		// One token, so that a value is never read as a flag. An unknown name reaches the CLI, which refuses it.
		args = append(args, "--"+name+"="+value)
	}
	// PWD too: like a shell, it keeps the spelling of a path through a link.
	dir = filepath.Clean(dir)
	if err := errors.Join(os.Chdir(dir), os.Setenv("PWD", dir)); err != nil {
		return refuse("INVALID_DIR", "pass dir, the absolute path of an existing worktree")
	}
	exit := run(append(args, "--json"), bytes.NewReader(input), &out)
	return out.String(), exit
}

// serve answers MCP requests, one JSON message per line, until the input ends.
// Calls run one after another, because each one changes the working directory.
func serve(in io.Reader, out io.Writer) int {
	lines, answers := bufio.NewReader(in), json.NewEncoder(out)
	for {
		line, err := lines.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			if reply := answer(line); reply != nil && answers.Encode(reply) != nil {
				return 1
			}
		}
		if err == io.EOF {
			return 0
		}
		if err != nil {
			return 1
		}
	}
}

// answer returns nil for a notification.
func answer(line []byte) map[string]any {
	message, ok := object(line)
	reply := map[string]any{"jsonrpc": "2.0", "id": message["id"]}
	fail := func(code int, text string) map[string]any {
		reply["error"] = map[string]any{"code": code, "message": text}
		return reply
	}
	if !json.Valid(line) {
		reply["id"] = nil
		return fail(-32700, "invalid JSON")
	}
	method, isText := str(message["method"])
	if !ok || !isText {
		if !ok {
			reply["id"] = nil
		}
		return fail(-32600, "invalid request")
	}
	if message["id"] == nil {
		return nil
	}
	params, _ := object(message["params"])
	switch method {
	case "initialize":
		protocol, _ := str(params["protocolVersion"])
		if !slices.Contains(protocols, protocol) {
			protocol = protocols[0]
		}
		reply["result"] = map[string]any{"protocolVersion": protocol, "capabilities": map[string]any{"tools": map[string]any{}},
			"serverInfo": map[string]any{"name": "railcat", "version": version}}
	case "ping":
		reply["result"] = map[string]any{}
	case "tools/list":
		reply["result"] = map[string]any{"tools": tools}
	case "tools/call":
		name, _ := str(params["name"])
		i := slices.IndexFunc(tools, func(t tool) bool { return t.Name == name })
		if i < 0 {
			return fail(-32602, "unknown tool")
		}
		text, exit := tools[i].call(params["arguments"])
		// A refusal is an error here, as it is a nonzero exit code in the CLI.
		reply["result"] = map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}, "isError": exit != 0}
	default:
		return fail(-32601, "method not found")
	}
	return reply
}
