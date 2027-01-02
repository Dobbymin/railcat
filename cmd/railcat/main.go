package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/policy"
	"github.com/Dobbymin/railcat/internal/state"
)

var version = "dev"

// Decode a flat request explicitly: duplicate and case-folded keys are ambiguous.
func request(in io.Reader) (policy.Request, error) {
	var r policy.Request
	bad := errors.New("invalid policy request")
	const limit = 16384
	b, err := io.ReadAll(io.LimitReader(in, limit+1))
	if err != nil || len(b) > limit || !utf8.Valid(b) {
		return r, bad
	}
	d := json.NewDecoder(bytes.NewReader(b))
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return r, bad
	}
	fields := map[string]*string{"action": &r.Action, "target": &r.Target, "risk": &r.Risk}
	for d.More() {
		k, err := d.Token()
		name, ok := k.(string)
		if err != nil || !ok || fields[name] == nil {
			return r, bad
		}
		v, err := d.Token()
		value, ok := v.(string)
		if err != nil || !ok || value == "" || strings.ContainsRune(value, utf8.RuneError) {
			return r, bad
		}
		*fields[name] = value
		delete(fields, name)
	}
	if t, err := d.Token(); err != nil || t != json.Delim('}') {
		return r, bad
	}
	if _, err := d.Token(); err != io.EOF {
		return r, bad
	}
	return r, nil
}

func run(args []string, in io.Reader, out io.Writer) int {
	// What follows "--" belongs to the command `verify run` executes.
	var command []string
	if i := slices.Index(args, "--"); i >= 0 {
		args, command = slices.Clone(args[:i]), args[i+1:]
	}
	machine := slices.Contains(args, "--json")
	if machine {
		args = slices.DeleteFunc(args, func(a string) bool { return a == "--json" })
	}
	// Only right after the command words: behind another flag it may be a value, or belong to a check that then would not run.
	if i := slices.IndexFunc(args, func(a string) bool { return strings.HasPrefix(a, "-") }); i >= 0 && i == len(args)-1 && (args[i] == "--help" || args[i] == "-h") {
		args = append([]string{"help"}, args[:i]...)
	}
	if len(args) > 0 && args[0] == "help" {
		if _, err := io.WriteString(out, help(args[1:])); err != nil {
			return 1
		}
		return 0
	}
	result := policy.Result{Status: "BLOCKED", Code: "INVALID_COMMAND"}
	settings, configErr := config.Load()
	switch {
	case slices.Equal(args, []string{"version"}):
		result = policy.Result{Status: "OK", Code: version}
	case command == nil && slices.Equal(args, []string{"mcp"}): // each call reads the config again
		return serve(in, out)
	case configErr != nil:
		result.Code = "INVALID_CONFIG"
	case len(args) > 0 && args[0] == "verify":
		return verify(args, command, settings, machine, out)
	case len(args) > 0 && args[0] == "automation":
		return automation(args, command, settings, machine, out)
	case command != nil:
	case len(args) > 0 && args[0] == "review":
		return reviews(args, settings, machine, in, out)
	case len(args) > 0 && (args[0] == "run" || args[0] == "model" || args[0] == "models" || args[0] == "quota"):
		return execute(args, settings, machine, in, out)
	case slices.Equal(args, []string{"failures"}):
		store, err := state.Open(settings.Root)
		if err != nil {
			return print(execution.Failure(err), machine, out)
		}
		defer store.Close()
		return print((&execution.Engine{Store: store, Settings: settings}).Failures(), machine, out)
	case slices.Equal(args, []string{"config"}):
		if json.NewEncoder(out).Encode(settings) != nil {
			return 1
		}
		return 0
	case slices.Equal(args, []string{"setup"}) || slices.Equal(args, []string{"setup", "--dry-run"}):
		result.Code = "SETUP_FAILED"
		if action, e := config.Setup(len(args) == 2); e == nil {
			result = policy.Result{Status: "OK", Code: action}
		}
	case slices.Equal(args, []string{"doctor"}):
		var available []string
		for _, name := range []string{"claude", "codex", "agy"} {
			if _, err := exec.LookPath(name); err == nil {
				available = append(available, name)
			}
		}
		result = policy.Result{Status: "OK", Code: "ENGINE_ONLY"}
		if len(available) > 0 {
			result.Code = "FOUND:" + strings.Join(available, ",")
		}
	case slices.Equal(args, []string{"policy", "check"}):
		result.Code = "INVALID_REQUEST"
		if r, err := request(in); err == nil {
			result = policy.Check(r, settings)
		}
	}
	next := ""
	if result.Code == "INVALID_COMMAND" || result.Code == "INVALID_REQUEST" {
		next = correct(args[:min(len(args), 2)]...)
	}
	var err error
	if machine {
		err = json.NewEncoder(out).Encode(struct {
			policy.Result
			NextAction string `json:"next_action,omitempty"`
		}{result, next})
	} else {
		_, err = fmt.Fprintln(out, strings.TrimSpace(result.Status+" "+result.Code+" "+result.Risk))
		if err == nil && next != "" {
			_, err = fmt.Fprintln(out, "next: "+next)
		}
	}
	if err != nil {
		return 1
	}
	if result.Status == "OK" || result.Status == "ALLOW" {
		return 0
	}
	return 2
}
func main() { os.Exit(run(os.Args[1:], os.Stdin, os.Stdout)) }
