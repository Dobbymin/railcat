// Package verification runs checks and keeps what they showed, bound to the
// content of the worktree they ran on.
package verification

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unicode"

	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/state"
)

const (
	Pass          = "PASS"
	Fail          = "FAIL"
	Blocked       = "BLOCKED"
	Skipped       = "SKIPPED"
	NotApplicable = "NOT_APPLICABLE"

	observed = "observed" // the engine ran the command
	reported = "reported" // somebody said so

	maxLine = 16 << 10
	maxLog  = 1 << 20 // bytes of output kept, from the end
)

type Response struct {
	Status     string  `json:"status"`
	Code       string  `json:"code"`
	Detail     string  `json:"detail,omitempty"`
	Version    string  `json:"target_version,omitempty"`
	Checks     []Check `json:"checks,omitempty"`
	NextAction string  `json:"next_action,omitempty"`
}

type Check struct {
	Name    string `json:"check"`
	Code    string `json:"code,omitempty"` // why it does not hold
	Result  string `json:"result,omitempty"`
	Source  string `json:"source,omitempty"`
	Reason  string `json:"reason,omitempty"`
	Command string `json:"command,omitempty"`
	Version string `json:"target_version,omitempty"`
	Log     string `json:"log,omitempty"`
	At      int64  `json:"at_unix_ms,omitempty"`
}

// Target is where a check belongs: a task of a run, or with both empty the
// project.
type Target struct{ Run, Task string }

type Engine struct {
	Store *state.Store
	Dir   string // the caller's working directory
}

func refuse(code string) Response { return Response{Status: Blocked, Code: code} }

func failure(err error) Response {
	return Response{Status: Blocked, Code: "ENGINE_ERROR", Detail: err.Error()}
}

func validName(name string) bool {
	return name != "" && len(name) <= 100 && name == strings.TrimSpace(name) &&
		!strings.ContainsFunc(name, func(r rune) bool { return r == ',' || unicode.IsControl(r) })
}

// toplevel is the worktree root of dir, or dir itself without Git.
func toplevel(dir string) string {
	if dir, err := filepath.Abs(dir); err == nil {
		for p := dir; p != filepath.Dir(p); p = filepath.Dir(p) {
			if _, err := os.Lstat(filepath.Join(p, ".git")); !errors.Is(err, fs.ErrNotExist) {
				dir = p
				break
			}
		}
		if real, err := filepath.EvalSymlinks(dir); err == nil {
			return real
		}
		return dir
	}
	return ""
}

// Target refuses an unknown task, and a task of another worktree: its evidence
// is judged against that worktree.
func (e *Engine) Target(t Target) (code string, err error) {
	if (t.Run == "") != (t.Task == "") {
		return "INVALID_REQUEST", nil
	}
	if t.Run == "" {
		return "", nil
	}
	worktree := ""
	err = e.Store.Update(func(tx *state.Tx) error {
		tasks, err := tx.Tasks(t.Run)
		for _, v := range tasks {
			if v.ID == t.Task {
				worktree = v.Worktree
			}
		}
		return err
	})
	switch {
	case err != nil:
		return "", err
	case worktree == "":
		return "UNKNOWN_TASK", nil
	case toplevel(worktree) != toplevel(e.Dir):
		return "WRONG_WORKTREE", nil
	}
	return "", nil
}

// Run executes the command with the caller's own rights and records what it
// saw. No transaction is open while the command runs.
func (e *Engine) Run(t Target, name string, args []string) Response {
	if !validName(name) || len(args) == 0 {
		return refuse("INVALID_REQUEST")
	}
	if code, err := e.Target(t); err != nil {
		return failure(err)
	} else if code != "" {
		return refuse(code)
	}
	before := execution.Fingerprint(e.Dir)
	if before == "" {
		return refuse("UNKNOWN_TARGET")
	}
	m := newMasker()
	command, err := json.Marshal(m.command(args))
	if err != nil {
		return failure(err)
	}
	out := &tail{mask: m}
	result, reason := Execute(e.Dir, args, nil, out, out, 0)
	c := state.Check{Run: t.Run, Task: t.Task, Name: name, Source: observed, Command: string(command),
		// Its own masker: m still holds the state of the output it is reading.
		Result: result, Reason: newMasker().text(reason), Version: before}
	// Bound to the content it started on, so a failure is not lost with what the command wrote.
	if execution.Fingerprint(e.Dir) != before {
		c.Invalidated = true
		if c.Result == Pass {
			c.Result, c.Reason = Blocked, "TARGET_CHANGED: the content changed while the command ran"
		}
	}
	var logErr error
	c.Log, logErr = e.writeLog(t.Run, out.bytes(c))
	if logErr != nil {
		c.Log = "" // the result still counts without its log
	}
	r := e.add(c)
	if logErr != nil {
		r.Detail = strings.TrimSpace(r.Detail + " log not written: " + logErr.Error())
	}
	if r.Status == "OK" && c.Result != Pass {
		r.Status, r.Code = Blocked, "CHECK_"+word(c.Result)
	}
	return r
}

// Record stores a result nothing observed. It cannot override a command that
// did not pass on the same content.
func (e *Engine) Record(t Target, name, result, reason string) Response {
	if !validName(name) || !slices.Contains([]string{Pass, Fail, Blocked, Skipped, NotApplicable}, result) {
		return refuse("INVALID_REQUEST")
	}
	if result != Pass && strings.TrimSpace(reason) == "" {
		return refuse("REASON_REQUIRED")
	}
	if code, err := e.Target(t); err != nil {
		return failure(err)
	} else if code != "" {
		return refuse(code)
	}
	version := execution.Fingerprint(e.Dir)
	if version == "" {
		return refuse("UNKNOWN_TARGET")
	}
	if result == Pass || result == NotApplicable {
		var all []state.Check
		if err := e.Store.Update(func(tx *state.Tx) (err error) { all, err = tx.Checks("", ""); return }); err != nil {
			return failure(err)
		}
		failed := false
		for _, v := range all {
			if v.Name == name && v.Version == version && v.Source == observed {
				failed = v.Result != Pass
			}
		}
		if failed {
			return refuse("OBSERVED_NOT_PASSED")
		}
	}
	m := newMasker()
	return e.add(state.Check{Run: t.Run, Task: t.Task, Name: name, Source: reported, Result: result,
		Reason: m.text(reason), Version: version})
}

func (e *Engine) add(c state.Check) Response {
	if err := e.Store.Update(func(tx *state.Tx) error { c.At = tx.Now.UnixMilli(); return tx.AddCheck(c) }); err != nil {
		return failure(err)
	}
	return Response{Status: "OK", Code: "OK", Version: c.Version, Checks: []Check{e.view(c)}}
}

// Status judges the latest record of each check on the current content. With
// no required checks it only lists them.
func (e *Engine) Status(t Target, require []string) Response {
	for _, name := range require {
		if !validName(name) {
			return refuse("INVALID_REQUEST")
		}
	}
	if code, err := e.Target(t); err != nil {
		return failure(err)
	} else if code != "" {
		return refuse(code)
	}
	var all []state.Check
	if err := e.Store.Update(func(tx *state.Tx) (err error) { all, err = tx.Checks(t.Run, t.Task); return }); err != nil {
		return failure(err)
	}
	version := execution.Fingerprint(e.Dir)
	latest, current := map[string]state.Check{}, map[string]state.Check{}
	var names []string
	for _, c := range all {
		if _, ok := latest[c.Name]; !ok {
			names = append(names, c.Name)
		}
		latest[c.Name] = c
		if version != "" && c.Version == version {
			current[c.Name] = c
		}
	}
	r := Response{Status: "OK", Code: "OK", Version: version}
	if require == nil {
		r.Code = "LISTED"
		r.NextAction = "nothing was required, so this is no verdict: name the checks with --require"
	} else {
		names = require
	}
	for _, name := range names {
		v := Check{Name: name, Code: "CHECK_MISSING"}
		if c, ok := current[name]; ok {
			v = e.view(c)
			switch {
			case c.Result != Pass && (c.Result != NotApplicable || c.Reason == ""):
				v.Code = "CHECK_" + word(c.Result)
			case c.Invalidated:
				v.Code = "CHECK_STALE"
			}
		} else if c, ok := latest[name]; ok {
			v = e.view(c)
			v.Code = "CHECK_STALE"
		}
		if version == "" {
			v.Code = "UNKNOWN_TARGET"
		}
		if require != nil && v.Code != "" && r.Status == "OK" {
			r.Status, r.Code = Blocked, v.Code
		}
		r.Checks = append(r.Checks, v)
	}
	return r
}

func word(result string) string {
	if result == Fail {
		return "FAILED"
	}
	return result
}

func (e *Engine) view(c state.Check) Check {
	v := Check{Name: c.Name, Result: c.Result, Source: c.Source, Reason: c.Reason, Command: c.Command, Version: c.Version, At: c.At}
	if c.Log != "" {
		v.Log = filepath.Join(e.Store.Dir, c.Log)
	}
	return v
}

// Execute runs the command in its own process group. A signal to the engine or
// the timeout (0 is none) stops the group, and the command counts as not run.
func Execute(dir string, args []string, stdin io.Reader, stdout, stderr io.Writer, timeout time.Duration) (result, reason string) {
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Dir, cmd.Stdin, cmd.Stdout, cmd.Stderr = dir, stdin, stdout, stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.WaitDelay = 5 * time.Second // a background child may keep the pipe open
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer signal.Stop(signals)
	if err := cmd.Start(); err != nil {
		return Blocked, "could not start: " + err.Error()
	}
	var interrupted, expired atomic.Bool
	done := make(chan struct{})
	defer close(done)
	var after <-chan time.Time
	if timeout > 0 {
		after = time.After(timeout)
	}
	go func() {
		select {
		case <-signals:
			interrupted.Store(true)
		case <-after:
			expired.Store(true)
		case <-done:
			return
		}
		syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		}
	}()
	err := cmd.Wait() // judged by the process state: a leftover pipe is an error too
	switch {
	case interrupted.Load():
		return Blocked, "interrupted"
	case expired.Load():
		return Blocked, "timed out"
	case cmd.ProcessState == nil:
		return Blocked, fmt.Sprintf("no exit state: %v", err)
	case cmd.ProcessState.ExitCode() == 0:
		return Pass, ""
	case cmd.ProcessState.ExitCode() < 0:
		return Blocked, "killed: " + cmd.ProcessState.String()
	}
	return Fail, cmd.ProcessState.String()
}

// tail keeps the masked end of the output. Whole lines are masked before
// anything is cut, and an overlong line is dropped rather than split.
type tail struct {
	mask      *masker
	line, out []byte
	long, cut bool
}

func (t *tail) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) > 0 {
		part, rest, end := bytes.Cut(p, []byte{'\n'})
		p = rest
		if !t.long {
			t.line = append(t.line, part...)
			t.long = len(t.line) > maxLine
		}
		if end {
			t.flush()
		}
	}
	return n, nil
}

func (t *tail) flush() {
	s := "[long line omitted]"
	if !t.long {
		s = t.mask.line(string(t.line))
	}
	t.line, t.long = t.line[:0], false
	t.out = append(append(t.out, s...), '\n')
	if len(t.out) > 2*maxLog {
		t.trim()
	}
}

func (t *tail) trim() {
	if len(t.out) > maxLog {
		_, rest, _ := bytes.Cut(t.out[len(t.out)-maxLog:], []byte{'\n'})
		t.out, t.cut = append(t.out[:0], rest...), true
	}
}

func (t *tail) bytes(c state.Check) []byte {
	if len(t.line) > 0 || t.long {
		t.flush()
	}
	t.trim()
	head := fmt.Sprintf("check: %s\ncommand: %s\nresult: %s %s\ntarget: %s\n\n", c.Name, c.Command, c.Result, c.Reason, c.Version)
	if t.cut {
		head += "[earlier output omitted]\n"
	}
	return append([]byte(head), t.out...)
}

// writeLog keeps a log under evidence/<run>/. Nothing deletes it: the design
// has no retention period yet.
func (e *Engine) writeLog(run string, content []byte) (string, error) {
	sub := run
	if sub == "." || !filepath.IsLocal(sub) {
		sub = "_" // no run, or an id that is not a directory name
	}
	dir, err := e.Store.PrivateDir("evidence", sub)
	if err != nil {
		return "", err
	}
	var b [8]byte
	rand.Read(b[:])
	name := fmt.Sprintf("%x.log", b)
	f, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	_, err = f.Write(content)
	if e := f.Close(); err == nil {
		err = e
	}
	return filepath.Join("evidence", sub, name), err
}
