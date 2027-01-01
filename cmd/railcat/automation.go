package main

import (
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/state"
	"github.com/Dobbymin/railcat/internal/verification"
)

// automation handles `automation add|list|remove|run`. It is the whole adapter
// to cron, launchd or a runtime's own scheduler: those call `automation run`,
// and the engine writes no schedule anywhere.
func automation(args, command []string, settings config.Settings, machine bool, out io.Writer) int {
	fail := func(code string) int {
		r := execution.Response{Status: "BLOCKED", Code: code}
		if code == "INVALID_COMMAND" {
			r.NextAction = correct(args[:min(len(args), 2)]...)
		}
		return print(r, machine, out)
	}
	if len(args) < 2 {
		return fail("INVALID_COMMAND")
	}
	name := args[1]
	f := flag.NewFlagSet("automation "+name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	timeout := execution.DefaultTimeout
	run := ""
	switch name {
	case "add":
		f.DurationVar(&timeout, "timeout", timeout, "")
		fallthrough
	case "remove", "run":
		f.StringVar(&run, "run", "", "")
	case "list":
	default:
		return fail("INVALID_COMMAND")
	}
	if f.Parse(args[2:]) != nil || f.NArg() > 0 || (len(command) > 0) != (name == "add") || (run == "") != (name == "list") {
		return fail("INVALID_COMMAND")
	}
	if os.Getenv(execution.UnattendedEnv) != "" && name != "list" {
		return fail("UNATTENDED")
	}
	store, err := state.Open(settings.Root)
	if err != nil {
		return print(execution.Failure(err), machine, out)
	}
	defer store.Close()
	e := &execution.Engine{Store: store, Settings: settings}
	var r execution.Response
	switch name {
	case "add":
		r = e.Register(run, command, timeout)
		if engine, err := os.Executable(); err == nil && r.Status == "OK" {
			r.NextAction = "the user adds this line to a scheduler: cd " + quote(settings.Root) + " && PATH=" + quote(os.Getenv("PATH")) +
				" " + quote(engine) + " automation run --run " + quote(run)
			if !settings.Automation {
				r.Detail = "nothing starts until the user sets automation.enabled: true in .railcat/config.yaml"
			}
		}
	case "list":
		r = e.Automations()
	case "remove":
		r = e.Unregister(run)
	case "run":
		r = launch(e, run)
	}
	return print(r, machine, out)
}

func quote(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// lockRun opens and locks the automation lock of a run without waiting.
func lockRun(dir, run string, flags, how int) (*os.File, error) {
	if strings.Contains(run, "/") { // no run has such an id, and it names a file here
		return nil, errors.New("invalid run id")
	}
	f, err := os.OpenFile(filepath.Join(dir, "automation-"+run+".lock"), flags|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), how|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, err
	}
	return f, nil
}

// launch runs the registered command in the foreground. The command inherits
// the lock: when this process is killed, it stays held until the command ends too.
func launch(e *execution.Engine, run string) execution.Response {
	lock, err := lockRun(e.Store.Dir, run, os.O_CREATE, syscall.LOCK_EX)
	for range 20 { // a claim holds it for a moment only
		if !errors.Is(err, syscall.EWOULDBLOCK) {
			break
		}
		time.Sleep(50 * time.Millisecond)
		lock, err = lockRun(e.Store.Dir, run, os.O_CREATE, syscall.LOCK_EX)
	}
	if errors.Is(err, syscall.EWOULDBLOCK) {
		return execution.Response{Status: "BLOCKED", Code: "ALREADY_RUNNING"}
	} else if err != nil {
		return execution.Failure(err)
	}
	defer lock.Close()
	r, command, timeout := e.Continue(run)
	if command == nil {
		return r
	}
	if _, _, errno := syscall.Syscall(syscall.SYS_FCNTL, lock.Fd(), syscall.F_SETFD, 0); errno != 0 {
		return execution.Failure(errno)
	}
	os.Setenv(execution.UnattendedEnv, run)
	// stdout carries the answer of the engine.
	result, reason := verification.Execute(e.Settings.Root, command, nil, os.Stderr, os.Stderr, timeout)
	if result != verification.Pass && reason == "" {
		reason = result
	}
	return e.Ended(run, reason)
}
