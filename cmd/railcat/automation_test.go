package main

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/execution"
)

const automationConfig = "automation: {enabled: true}\nbudget: {calls: 20}\n"

// starts counts how often the registered command really started.
func (s sandbox) starts() int {
	b, err := os.ReadFile(filepath.Join(s.home, "starts"))
	if err != nil && !os.IsNotExist(err) {
		s.t.Fatal(err)
	}
	return strings.Count(string(b), "\n")
}

// register adds script as the command of run g1. It notes each start first.
func (s sandbox) register(script string, flags ...string) execution.Response {
	s.t.Helper()
	args := append([]string{"automation", "add", "--run", "g1", "--json"}, flags...)
	cmd := s.command(append(args, "--", "sh", "-c", "echo start >> \"$HOME/starts\"\n"+script)...)
	out, err := cmd.Output()
	if err != nil {
		s.t.Fatal(err, string(out))
	}
	return s.cli("OK", "automation list")
}

func (s sandbox) wait(what string, ok func() bool) {
	s.t.Helper()
	for deadline := time.Now().Add(20 * time.Second); !ok(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			s.t.Fatal("timeout: ", what)
		}
	}
}

// engine is the command line with which a registered script calls the CLI.
func engine() string { return quote(os.Args[0]) }

func TestOnlyARegisteredRunStarts(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.cli("NOT_REGISTERED", "automation run --run g1")
	s.cli("UNKNOWN_RUN", "automation run --run other")
	s.cli("ENGINE_ERROR", "automation run --run ../g1")
	s.cli("INVALID_COMMAND", "automation run")
	s.cli("INVALID_COMMAND", "automation run --run g1 --json -- sh -c true")
	s.cli("INVALID_COMMAND", "automation add --run g1")
	s.cli("COMMAND_NOT_FOUND", "automation add --run g1 --json -- no-such-command-142")
	s.cli("UNKNOWN_RUN", "automation add --run other --json -- true")

	if list := s.register("true").Automations; len(list) != 1 || !filepath.IsAbs(list[0].Command[0]) {
		t.Fatal(list)
	}
	if s.starts() != 0 {
		t.Fatal("registering started the command")
	}
	for _, c := range []struct{ file, config, code string }{
		{"config.yaml", "budget: {calls: 20}\n", "AUTOMATION_OFF"},
		{"config.yaml", "automation: {enabled: false}\nbudget: {calls: 20}\n", "AUTOMATION_OFF"},
		{"config.yaml", "execution: {mode: guided}\n" + automationConfig, "MODE_GUIDED"},
		{"local.yaml", "automation: {enabled: false}\n", "AUTOMATION_OFF"},
	} {
		s.write(".railcat/config.yaml", automationConfig)
		s.write(".railcat/"+c.file, c.config)
		s.cli(c.code, "automation run --run g1")
	}
	s.write(".railcat/config.yaml", automationConfig)
	s.write(".railcat/local.yaml", "{}\n")

	// another worktree has its own config and files
	other := s
	other.dir = filepath.Join(filepath.Dir(s.dir), "other")
	s.git("worktree", "add", "-q", other.dir)
	other.cli("OTHER_DIRECTORY", "automation run --run g1")

	s.cli("OK", "automation remove --run g1")
	s.cli("NOT_REGISTERED", "automation remove --run g1")
	s.cli("NOT_REGISTERED", "automation run --run g1")
	if s.starts() != 0 {
		t.Fatal("started", s.starts())
	}
}

// A stopped run, held or running work and an empty budget wait for the user.
func TestAutomationDoesNotReopenWhatStopped(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		prepare func(s sandbox)
		code    string
	}{
		"blocked": {func(s sandbox) {
			a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1")
			s.cli("RUN_BLOCKED", "run finish "+holder("g1", a.Lease)+" --status BLOCKED")
		}, "RUN_BLOCKED"},
		"failed": {func(s sandbox) {
			a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1")
			s.cli("RUN_FAILED", "run finish "+holder("g1", a.Lease)+" --status FAILED")
		}, "RUN_FAILED"},
		"exhausted": {func(s sandbox) { s.cli("BUDGET_EXCEEDED", "run claim --run g1 --task a --owner x --amount calls=11") }, "RUN_EXHAUSTED"},
		"cancelled": {func(s sandbox) { s.cli("OK", "run cancel --run g1") }, "RUN_CANCELLED"},
		"leased":    {func(s sandbox) { s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1") }, "WORK_IN_PROGRESS"},
		"no budget": {func(s sandbox) {
			s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=10 --ttl 50ms --pid "+s.worker())
			s.gone("a")
		}, "BUDGET_EXCEEDED"},
		"worker alive": {func(s sandbox) {
			pid, _ := sleeper(s.t)
			s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1 --ttl 50ms --pid "+strconv.Itoa(pid))
			s.expired("g1", "a")
		}, "WORK_IN_PROGRESS"},
		"unknown result": {func(s sandbox) {
			a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1 --ttl 2s --pid "+s.worker())
			s.cli("OK", "run intend "+holder("g1", a.Lease)+" --op o1 --action commit --target fix/a --risk low")
			s.gone("a")
		}, "NOTHING_RUNNABLE"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newSandbox(t, automationConfig)
			s.send(threeTasks, "OK", "run", "start")
			s.register("true")
			c.prepare(s)
			before := s.snapshot("run status --run g1")
			s.cli(c.code, "automation run --run g1")
			after := s.snapshot("run status --run g1")
			if s.starts() != 0 || before.Run.State != after.Run.State || task(t, before, "a").Status != task(t, after, "a").Status {
				t.Fatal(s.starts(), before.Run, after.Run)
			}
		})
	}
}

func decode(t *testing.T, out []byte) (r execution.Response) {
	t.Helper()
	if err := json.Unmarshal(out, &r); err != nil {
		t.Fatal(err, string(out))
	}
	return
}

// worker is a process that is gone by the time its lease has expired.
func (s sandbox) worker() string {
	s.t.Helper()
	cmd := exec.Command("sleep", "1")
	if err := cmd.Start(); err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(func() { cmd.Process.Kill() })
	go cmd.Wait()
	return strconv.Itoa(cmd.Process.Pid)
}

// gone waits until the lease expired and the worker ended.
func (s sandbox) gone(id string) {
	s.t.Helper()
	s.expired("g1", id)
	time.Sleep(1200 * time.Millisecond)
}

// snapshot reads a state whatever its code is.
func (s sandbox) snapshot(line string) execution.Response {
	s.t.Helper()
	out, _ := s.command(append(strings.Fields(line), "--json")...).Output()
	return decode(s.t, out)
}

// A killed worker is continued with its finished work and used budget kept, by
// the minimal environment of a scheduler, and only on its own run.
func TestAutomationContinuesAnInterruptedRun(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.send(strings.Replace(threeTasks, `"g1"`, `"g2"`, 1), "OK", "run", "start")
	a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=2")
	s.cli("OK", "run finish "+holder("g1", a.Lease)+" --status DONE --used calls=2")
	s.cli("OK", "run claim --run g1 --task b --owner x --amount calls=3 --ttl 50ms --pid "+s.worker())
	s.gone("b")

	s.register(engine() + ` run claim --run g1 --task a --owner cron --amount calls=1 --json >> "$HOME/log"
` + engine() + ` run claim --run g2 --task a --owner cron --amount calls=1 --json >> "$HOME/log"
` + engine() + ` run resume --run g1 --json >> "$HOME/log"
` + engine() + ` automation add --run g2 --json -- true >> "$HOME/log"
` + engine() + ` run claim --run g1 --task b --owner cron --amount calls=1 &&
` + engine() + ` run finish --run g1 --task b --owner cron --version 2 --status DONE --used calls=1`)
	cmd := exec.Command(os.Args[0], "automation", "run", "--run", "g1", "--json")
	cmd.Dir = s.dir
	cmd.Env = []string{"HOME=" + s.home, "PATH=/usr/bin:/bin", "RAILCAT_CLI=1", "GOCOVERDIR=" + t.TempDir()}
	cmd.Stderr = os.Stderr
	out, err := cmd.Output()
	r := decode(t, out)
	if err != nil || r.Code != "OK" || task(t, r, "a").Status != "DONE" || task(t, r, "b").Status != "DONE" || remaining(t, r, "run") != 4 {
		t.Fatal(err, string(out))
	}
	log, err := os.ReadFile(filepath.Join(s.home, "log"))
	if err != nil || strings.Count(string(log), "\n") != 4 || !strings.Contains(strings.SplitN(string(log), "\n", 2)[0], "TASK_DONE") || strings.Count(string(log), `"UNATTENDED"`) != 3 {
		t.Fatal(err, string(log))
	}
	if g2 := s.cli("OK", "run status --run g2"); task(t, g2, "a").LeasedBy != "" {
		t.Fatal(g2.Tasks)
	}
	if s.starts() != 1 {
		t.Fatal(s.starts())
	}
}

func TestSimultaneousSchedulersStartOnce(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register(`until [ -e "$HOME/go" ]; do sleep 0.05; done`)
	var wg sync.WaitGroup
	codes := make(chan string, 6)
	for range cap(codes) {
		wg.Go(func() {
			out, _ := s.command("automation", "run", "--run", "g1", "--json").Output()
			codes <- decode(t, out).Code
		})
	}
	for range cap(codes) - 1 {
		if code := <-codes; code != "ALREADY_RUNNING" {
			t.Error(code)
		}
	}
	if err := os.WriteFile(filepath.Join(s.home, "go"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	wg.Wait()
	if code := <-codes; code != "OK" || s.starts() != 1 {
		t.Fatal(code, s.starts())
	}
}

// The command outlives a killed engine. Until it ends nothing else starts.
func TestKilledAutomationDoesNotStartTwice(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register(`echo $$ > "$HOME/pid.tmp"; mv "$HOME/pid.tmp" "$HOME/pid"; until [ -e "$HOME/go" ]; do sleep 0.05; done`)
	first := s.command("automation", "run", "--run", "g1", "--json")
	first.Stderr = nil // the command keeps it open
	if err := first.Start(); err != nil {
		t.Fatal(err)
	}
	pidFile := filepath.Join(s.home, "pid")
	s.wait("the command", func() bool { _, err := os.Stat(pidFile); return err == nil })
	b, _ := os.ReadFile(pidFile)
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { syscall.Kill(-pid, syscall.SIGKILL) })
	first.Process.Kill()
	first.Wait()
	s.cli("ALREADY_RUNNING", "automation run --run g1")
	if s.starts() != 1 {
		t.Fatal(s.starts())
	}
	if err := os.WriteFile(filepath.Join(s.home, "go"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	s.wait("its end", func() bool { return errors.Is(syscall.Kill(pid, 0), syscall.ESRCH) })
	s.cli("OK", "automation run --run g1")
	if s.starts() != 2 {
		t.Fatal(s.starts())
	}
}

// A command that gets nowhere stops being started, until progress or the user.
func TestAutomationStopsWithoutProgress(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register("exit 3")
	for range 2 {
		s.cli("COMMAND_FAILED", "automation run --run g1")
	}
	a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1")
	s.cli("OK", "run finish "+holder("g1", a.Lease)+" --status DONE")
	for range 3 {
		s.cli("COMMAND_FAILED", "automation run --run g1")
	}
	s.cli("NO_PROGRESS", "automation run --run g1")
	if s.starts() != 5 {
		t.Fatal(s.starts())
	}
	s.register("sleep 60", "--timeout", "200ms")
	if r := s.cli("COMMAND_FAILED", "automation run --run g1"); r.Detail != "timed out" || s.starts() != 6 {
		t.Fatal(r.Detail, s.starts())
	}
}

// A session that forgot its heartbeat may still edit the files. Neither the
// scheduler nor a command it already started takes its task; the user may.
func TestAutomationLeavesAnUnknownWorkerAlone(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register(engine() + " run claim --run g1 --task a --owner cron --amount calls=1 --ttl 50ms")
	s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1 --ttl 50ms")
	s.expired("g1", "a")
	s.cli("WORKER_UNKNOWN", "automation run --run g1")
	inside := s
	inside.env = append(append([]string{}, s.env...), "RAILCAT_AUTOMATION=g1")
	inside.cli("WORKER_UNKNOWN", "run claim --run g1 --task a --owner cron --amount calls=1")
	if s.starts() != 0 {
		t.Fatal(s.starts())
	}
	s.cli("OK", "run resume --run g1")
	s.cli("OK", "automation run --run g1")
	s.expired("g1", "a")
	s.cli("OK", "automation run --run g1") // the claim of an ended scheduled command
	if s.starts() != 2 {
		t.Fatal(s.starts())
	}
}

// Resuming vouches for a worker nobody can look at, never for a living one.
func TestResumeDoesNotGiveAwayALivingWorker(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register("true")
	pid, _ := sleeper(t)
	s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1 --ttl 50ms --pid "+strconv.Itoa(pid))
	s.expired("g1", "a")
	s.cli("OK", "run resume --run g1")
	s.cli("WORK_IN_PROGRESS", "automation run --run g1")
	if s.starts() != 0 {
		t.Fatal(s.starts())
	}
}

// The task of a scheduled command stays its own, also after its lease ran out.
func TestNobodyTakesTheTaskOfAScheduledCommand(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register(engine() + ` run claim --run g1 --task a --owner cron --amount calls=1 --ttl 50ms
touch "$HOME/claimed"; until [ -e "$HOME/go" ]; do sleep 0.05; done`)
	tick := s.command("automation", "run", "--run", "g1", "--json")
	if err := tick.Start(); err != nil {
		t.Fatal(err)
	}
	s.wait("the claim", func() bool { _, err := os.Stat(filepath.Join(s.home, "claimed")); return err == nil })
	s.expired("g1", "a")
	if r := s.cli("OK", "run status --run g1"); r.Detail == "" {
		t.Error("status does not tell")
	}
	s.cli("AUTOMATION_RUNNING", "run resume --run g1")
	s.cli("AUTOMATION_RUNNING", "run claim --run g1 --task a --owner x --amount calls=1")
	if err := os.WriteFile(filepath.Join(s.home, "go"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := tick.Wait(); err != nil {
		t.Fatal(err)
	}
	s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1")
}

// Watching a long run is not work on it.
func TestASupervisorDoesNotBlockTheScheduler(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(strings.Replace(threeTasks, `"goal"`, `"long":true,"goal"`, 1), "OK", "run", "start")
	s.register("true")
	s.cli("OK", "automation run --run g1")
	s.supervise("g1", "20s")
	time.Sleep(300 * time.Millisecond)
	s.cli("OK", "automation run --run g1")
}

// A finished claim is given back, although the session behind its pid lives on.
func TestAReopenedTaskIsFreeForTheScheduler(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.register("true")
	pid, _ := sleeper(t)
	a := s.cli("OK", "run claim --run g1 --task a --owner x --amount calls=1 --pid "+strconv.Itoa(pid))
	s.cli("RUN_BLOCKED", "run finish "+holder("g1", a.Lease)+" --status BLOCKED --result question")
	s.cli("RUN_BLOCKED", "automation run --run g1")
	s.cli("OK", "run resume --run g1")
	s.cli("OK", "automation run --run g1")
}
