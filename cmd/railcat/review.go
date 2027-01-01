package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/review"
	"github.com/Dobbymin/railcat/internal/state"
)

// reviews handles `review record|cross|status|gate`.
func reviews(args []string, settings config.Settings, machine bool, in io.Reader, out io.Writer) int {
	fail := func(code, detail string) int {
		r := review.Response{Status: "BLOCKED", Code: code, Detail: detail}
		if code == "INVALID_COMMAND" {
			r.NextAction = correct(args[:min(len(args), 2)]...)
		}
		return printReview(r, machine, out)
	}
	if len(args) < 2 {
		return fail("INVALID_COMMAND", "")
	}
	name := args[1]
	f := flag.NewFlagSet("review "+name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	var t review.Target
	var author, reviewer, provider, model, require, base, risk string
	timeout := review.DefaultTimeout
	f.StringVar(&t.Run, "run", "", "")
	f.StringVar(&t.Task, "task", "", "")
	switch name {
	case "record":
		f.StringVar(&author, "author", "", "")
		f.StringVar(&reviewer, "reviewer", "", "")
	case "cross":
		f.StringVar(&author, "author", "", "")
		f.StringVar(&provider, "provider", "", "")
		f.StringVar(&model, "model", "", "")
		f.DurationVar(&timeout, "timeout", timeout, "")
	case "gate":
		f.StringVar(&author, "author", "", "")
		f.StringVar(&require, "require", "", "")
		f.StringVar(&base, "base", "", "")
		f.StringVar(&risk, "risk", "", "")
	case "status":
	default:
		return fail("INVALID_COMMAND", "")
	}
	if f.Parse(args[2:]) != nil || f.NArg() > 0 {
		return fail("INVALID_COMMAND", "")
	}
	dir, err := os.Getwd()
	if err != nil {
		return fail("ENGINE_ERROR", err.Error())
	}
	store, err := state.Open(settings.Root)
	if err != nil {
		return fail("ENGINE_ERROR", err.Error())
	}
	defer store.Close()
	e := &review.Engine{Store: store, Settings: settings, Dir: dir}
	var r review.Response
	switch name {
	case "record":
		r = e.Record(t, author, reviewer, in)
	case "cross":
		r = e.Cross(t, author, provider, model, timeout)
	case "status":
		r = e.List(t)
	case "gate":
		var required []string
		if require != "" {
			required = strings.Split(require, ",")
		}
		r = e.Gate(t, required, author, base, risk)
	}
	return printReview(r, machine, out)
}

func printReview(r review.Response, machine bool, out io.Writer) int {
	var b strings.Builder
	line := func(format string, a ...any) { b.WriteString(clean(fmt.Sprintf(format, a...)) + "\n") }
	if machine {
		if json.NewEncoder(&b).Encode(r) != nil {
			return 1
		}
	} else {
		line("%s %s", r.Status, r.Code)
		for _, v := range r.Reasons {
			line("reason: %s", v)
		}
		if r.Detail != "" {
			line("detail: %s", r.Detail)
		}
		if r.Risk != "" {
			line("risk: %s", r.Risk)
		}
		if r.Version != "" {
			line("target: %s base: %s", r.Version, r.Base)
		}
		if v := r.Review; v != nil {
			line("review %d reviewer=%s source=%s result=%s round=%d", v.ID, v.Reviewer, v.Source, v.Result, v.Round)
			if v.Log != "" {
				line("log: %s", v.Log)
			}
		}
		for _, v := range r.Open {
			line("open %d %s %s %s evidence: %s", v.ID, v.Grade, v.Location, v.Summary, v.Evidence)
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
