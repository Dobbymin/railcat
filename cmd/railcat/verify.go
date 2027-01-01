package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/state"
	"github.com/Dobbymin/railcat/internal/verification"
)

// verify handles `verify run|record|status`. command is what follows "--", or
// nil without it: requiring it lets the command guard see what will run.
func verify(args, command []string, settings config.Settings, machine bool, out io.Writer) int {
	fail := func(code string) int {
		r := verification.Response{Status: "BLOCKED", Code: code}
		if code == "INVALID_COMMAND" {
			r.NextAction = correct(args[:min(len(args), 2)]...)
		}
		return printChecks(r, machine, out)
	}
	if len(args) < 2 {
		return fail("INVALID_COMMAND")
	}
	name := args[1]
	f := flag.NewFlagSet("verify "+name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	var t verification.Target
	var check, result, reason, require string
	f.StringVar(&t.Run, "run", "", "")
	f.StringVar(&t.Task, "task", "", "")
	switch name {
	case "run":
		f.StringVar(&check, "check", "", "")
	case "record":
		f.StringVar(&check, "check", "", "")
		f.StringVar(&result, "result", "", "")
		f.StringVar(&reason, "reason", "", "")
	case "status":
		f.StringVar(&require, "require", "", "")
	default:
		return fail("INVALID_COMMAND")
	}
	if f.Parse(args[2:]) != nil || f.NArg() > 0 || (command != nil) != (name == "run") {
		return fail("INVALID_COMMAND")
	}
	// An empty value, as from an unset shell variable, must not turn into a listing.
	var required []string
	f.Visit(func(v *flag.Flag) {
		if v.Name == "require" {
			required = strings.Split(require, ",")
		}
	})
	dir, err := os.Getwd()
	if err != nil {
		return fail("ENGINE_ERROR")
	}
	store, err := state.Open(settings.Root)
	if err != nil {
		return printChecks(verification.Response{Status: "BLOCKED", Code: "ENGINE_ERROR", Detail: err.Error()}, machine, out)
	}
	defer store.Close()
	e := &verification.Engine{Store: store, Dir: dir}
	var r verification.Response
	switch name {
	case "run":
		r = e.Run(t, check, slices.Clone(command))
	case "record":
		r = e.Record(t, check, result, reason)
	case "status":
		r = e.Status(t, required)
	}
	return printChecks(r, machine, out)
}

func printChecks(r verification.Response, machine bool, out io.Writer) int {
	var b strings.Builder
	line := func(format string, a ...any) { b.WriteString(clean(fmt.Sprintf(format, a...)) + "\n") }
	if machine {
		if json.NewEncoder(&b).Encode(r) != nil {
			return 1
		}
	} else {
		line("%s %s", r.Status, r.Code)
		if r.Detail != "" {
			line("detail: %s", r.Detail)
		}
		if r.Version != "" {
			line("target: %s", r.Version)
		}
		for _, c := range r.Checks {
			line("check %s result=%s source=%s code=%s reason=%s", c.Name, c.Result, c.Source, c.Code, c.Reason)
			if c.Log != "" {
				line("log: %s", c.Log)
			}
		}
		if r.NextAction != "" {
			line("next: %s", r.NextAction)
		}
	}
	if _, err := io.WriteString(out, b.String()); err != nil {
		return 1
	}
	if r.Status == "OK" {
		return 0
	}
	return 2
}
