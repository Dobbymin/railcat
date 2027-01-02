package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/catalog"
	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/policy"
	"github.com/Dobbymin/railcat/internal/state"
)

// amounts collects repeated dimension=number flags.
type amounts budget.Amounts

func (a amounts) String() string { return "" }

func (a amounts) Set(v string) error {
	name, number, ok := strings.Cut(v, "=")
	n, err := strconv.ParseInt(number, 10, 64)
	if _, dup := a[name]; !ok || name == "" || err != nil || n < 0 || dup {
		return errors.New("want dimension=number")
	}
	a[name] = n
	return nil
}

// The flags of each command; the ones before "|" are required.
var commands = map[string]string{
	"run start":     "|",
	"run next":      "run|",
	"run status":    "|run",
	"run resume":    "run|",
	"run cancel":    "run|",
	"run supervise": "run|ttl",
	"run claim":     "run task owner|amount pid ttl role difficulty model provider available cli",
	"run heartbeat": "run task owner version|ttl",
	"run release":   "run task owner version|",
	"run finish":    "run task owner version status|result used",
	"run intend":    "run task owner version op action target|risk request-id",
	"run resolve":   "run task owner version op state|external-id",
	"model":         "role|difficulty model provider available cli",
	"models":        "|cli",
	"quota":         "|cli",
}

func execute(args []string, settings config.Settings, machine bool, in io.Reader, out io.Writer) int {
	name, rest := args[0], args[1:]
	if name == "run" && len(rest) > 0 {
		name, rest = name+" "+rest[0], rest[1:]
	}
	fail := func(code string) int {
		return print(execution.Response{Status: "BLOCKED", Code: code, NextAction: correct(name)}, machine, out)
	}
	spec, ok := commands[name]
	if !ok {
		return fail("INVALID_COMMAND")
	}
	required, optional, _ := strings.Cut(spec, "|")
	f := flag.NewFlagSet(name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	text := map[string]*string{}
	var version int64
	var pid int
	var ttl = execution.DefaultTTL
	amount := amounts{}
	for _, n := range strings.Fields(required + " " + optional) {
		switch n {
		case "version":
			f.Int64Var(&version, n, 0, "")
		case "pid":
			f.IntVar(&pid, n, 0, "")
		case "ttl":
			f.DurationVar(&ttl, n, ttl, "")
		case "amount", "used":
			f.Var(amount, n, "")
		default:
			text[n] = f.String(n, "", "")
		}
	}
	if f.Parse(rest) != nil || f.NArg() > 0 {
		return fail("INVALID_COMMAND")
	}
	set := map[string]bool{}
	f.Visit(func(v *flag.Flag) { set[v.Name] = true })
	if slices.ContainsFunc(strings.Fields(required), func(n string) bool { return !set[n] }) {
		return fail("INVALID_COMMAND")
	}
	value := func(n string) string {
		if p := text[n]; p != nil {
			return *p
		}
		return ""
	}
	// A scheduled command works on its own run, and what the user decides stays with the user.
	if own := os.Getenv(execution.UnattendedEnv); own != "" && name != "model" && name != "models" && name != "quota" && name != "run next" && name != "run status" &&
		(value("run") != own || name == "run resume" || name == "run cancel") {
		return print(execution.Response{Status: "BLOCKED", Code: "UNATTENDED"}, machine, out)
	}
	model := execution.ModelRequest{Role: value("role"), Difficulty: value("difficulty"), Model: value("model"), Provider: value("provider")}
	if set["available"] {
		model.Available = strings.Split(value("available"), ",")
	}

	if set["cli"] && value("cli") == "" {
		return fail("INVALID_COMMAND")
	}
	if name == "quota" {
		return quota(settings, value("cli"), machine, out)
	}
	if name == "models" {
		return models(settings, value("cli"), machine, out)
	}
	if name == "model" {
		if model.Difficulty == "" {
			model.Difficulty = "medium"
		}
		if set["cli"] {
			return print(selectCLI(settings, model, value("cli")), machine, out)
		}
		rec, code := execution.SelectModel(settings, model, false)
		r := execution.Response{Status: "OK", Code: "OK", Model: &rec}
		if code != "" {
			r.Status, r.Code = "BLOCKED", code
		}
		return print(r, machine, out)
	}

	var plan execution.Plan
	if name == "run start" {
		b, err := io.ReadAll(io.LimitReader(in, 1<<20+1))
		d := json.NewDecoder(strings.NewReader(string(b)))
		d.DisallowUnknownFields() // there is no way to pass an approval
		if err != nil || len(b) > 1<<20 || d.Decode(&plan) != nil || d.Decode(new(any)) != io.EOF {
			return fail("INVALID_PLAN")
		}
	}
	store, err := state.Open(settings.Root)
	if err != nil {
		return print(execution.Failure(err), machine, out)
	}
	defer store.Close()
	e := &execution.Engine{Store: store, Settings: settings, Unattended: os.Getenv(execution.UnattendedEnv) != ""}
	run, task, owner := value("run"), value("task"), value("owner")
	// While a scheduled command works on the run, nobody else starts or reopens work
	// there, also when its lease ran out. Without the lock file there never was one.
	scheduled, takes := false, name == "run claim" || name == "run resume"
	if run != "" && !e.Unattended {
		lock, err := lockRun(store.Dir, run, 0, syscall.LOCK_SH)
		scheduled = errors.Is(err, syscall.EWOULDBLOCK)
		if err == nil && takes {
			defer lock.Close() // so that no scheduler starts in between
		} else if err == nil {
			lock.Close()
		}
	}
	if scheduled && takes {
		return print(execution.Response{Status: "BLOCKED", Code: "AUTOMATION_RUNNING", NextAction: "a scheduled command works on this run; wait until it ends"}, machine, out)
	}
	var r execution.Response
	switch name {
	case "run start":
		r = e.Start(plan)
	case "run next", "run status":
		r = e.Status(run)
	case "run resume":
		r = e.Resume(run)
	case "run cancel":
		r = e.Cancel(run)
	case "run supervise":
		r = e.Supervise(run, ttl)
	case "run claim":
		claim := execution.Claim{Run: run, Task: task, Owner: owner, Amounts: budget.Amounts(amount), PID: pid, TTL: ttl, Model: model}
		if cli := value("cli"); cli != "" {
			provider, failure := cliProvider(name, cli, model.Provider)
			if failure.Code != "" {
				return print(failure, machine, out)
			}
			claim.Model.Provider = provider
			if settings.MaxUsage > 0 && (settings.Providers == nil || slices.Contains(settings.Providers, provider)) {
				q := catalog.Usage(execution.Toplevel(settings.Root), cli, probeTimeout)
				claim.CheckUsage = func(model string, limited bool) execution.Response {
					fallback := ""
					if limited {
						fallback = "only the run budget applies"
					}
					return q.Check(settings, model, fallback)
				}
			}
		}
		r = e.Claim(claim)
	case "run heartbeat":
		if !set["ttl"] {
			ttl = 0 // keep the TTL of the claim
		}
		r = e.Heartbeat(run, task, owner, version, ttl)
	case "run release":
		r = e.Release(run, task, owner, version)
	case "run finish":
		r = e.Finish(run, task, owner, version, value("status"), value("result"), budget.Amounts(amount))
	case "run intend":
		r = e.Intend(run, task, owner, version, value("op"), value("request-id"),
			policy.Request{Action: value("action"), Target: value("target"), Risk: value("risk")})
	case "run resolve":
		r = e.Resolve(run, task, owner, version, value("op"), value("state"), value("external-id"))
	}
	if scheduled && r.Detail == "" {
		r.Detail = "a scheduled command works on this run now"
	}
	return print(r, machine, out)
}

// clean keeps stored text from drawing lines of its own in human output.
func clean(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)
}

func print(r execution.Response, machine bool, out io.Writer) int {
	var b strings.Builder
	line := func(format string, a ...any) { b.WriteString(clean(fmt.Sprintf(format, a...)) + "\n") }
	if machine {
		if json.NewEncoder(&b).Encode(r) != nil {
			return 1
		}
	} else {
		head := r.Status + " " + r.Code
		if r.Run != nil {
			head += " run=" + r.RunID + " state=" + r.Run.State
		}
		line("%s", head)
		if r.Detail != "" {
			line("detail: %s", r.Detail)
		}
		if r.Run != nil {
			line("goal: %s", r.Run.Goal)
			if in := r.Run.Integration; in != nil {
				line("integration %s checks=%s", in.Worktree, strings.Join(in.Checks, ","))
			}
		}
		if r.Parallel != nil {
			line("parallel limit=%d running=%d (whole project)", r.Parallel.Limit, r.Parallel.Running)
		}
		for _, v := range r.Runs {
			line("run %s state=%s interrupted=%t goal: %s", v.ID, v.State, v.Interrupted, v.Goal)
		}
		for _, a := range r.Automations {
			line("automation %s state=%s dir=%s timeout=%s starts_without_progress=%d command: %s", a.Run, a.State, a.Dir, a.Timeout, a.Stalls, strings.Join(a.Command, " "))
		}
		for _, f := range r.Failures {
			line("%s %s times=%d", f.Kind, f.Subject, f.Times)
			for _, o := range f.Latest {
				line("  %s %s %s %s %s", time.UnixMilli(o.At).Format(time.RFC3339), o.Where, o.Detail, o.Version, o.Log)
			}
		}
		if r.Omitted > 0 {
			line("omitted=%d (less frequent)", r.Omitted)
		}
		for _, t := range r.Tasks {
			line("task %s %s playbook=%s runnable=%t held=%t leased_by=%s", t.ID, t.Status, t.Playbook, t.Runnable, t.Held, t.LeasedBy)
		}
		for _, v := range r.Budget {
			line("budget %s %s cap=%d used=%d reserved=%d remaining=%d", v.Scope, v.Dimension, v.Cap, v.Used, v.Reserved, v.Remaining)
		}
		for _, a := range r.Actions {
			line("action %s %s target=%s external_id=%s", a.ID, a.State, a.Target, a.ExternalID)
		}
		for _, v := range r.Evidence {
			line("statement %s valid=%t %s (reported at finish, not a check)", v.Task, v.Valid, v.Version)
		}
		for _, v := range r.Approvals {
			line("approval %s valid=%t %s", v.Task, v.Valid, v.Detail)
		}
		if r.Lease != nil {
			line("lease task=%s owner=%s version=%d", r.Lease.Task, r.Lease.Owner, r.Lease.Version)
		}
		if r.Model != nil {
			line("model tier=%s model=%s reason=%s", r.Model.Tier, r.Model.Model, r.Model.Reason)
		}
		if r.Action != nil {
			line("blocking action %s %s run=%s resource=%s target=%s", r.Action.ID, r.Action.State, r.Action.Run, r.Action.Resource, r.Action.Target)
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
