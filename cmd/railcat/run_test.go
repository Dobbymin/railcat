package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/execution"
)

// The test binary re-executes itself as the CLI, so that every command, caller
// and supervisor is a separate OS process.
func TestMain(m *testing.M) {
	if os.Getenv("RAILCAT_CLI") == "1" {
		main()
	}
	os.Exit(m.Run())
}

type sandbox struct {
	t    *testing.T
	dir  string
	env  []string
	home string
}

// newSandbox is a real repository with its own HOME. It passes both through the
// child environment, so tests can run in parallel.
func newSandbox(t *testing.T, configYAML string) sandbox {
	t.Helper()
	root := t.TempDir()
	s := sandbox{t: t, home: filepath.Join(root, "home"), dir: filepath.Join(root, "repo")}
	s.env = append(os.Environ(), "RAILCAT_CLI=1", "HOME="+s.home, "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1",
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@example.test", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@example.test")
	for _, d := range []string{s.home, filepath.Join(s.dir, ".railcat")} {
		if err := os.MkdirAll(d, 0700); err != nil {
			t.Fatal(err)
		}
	}
	s.write(".railcat/config.yaml", configYAML)
	s.git("init", "-q", "-b", "main")
	s.git("add", "-A")
	s.git("commit", "-q", "-m", "init")
	return s
}

func (s sandbox) write(name, content string) {
	s.t.Helper()
	if err := os.WriteFile(filepath.Join(s.dir, name), []byte(content), 0600); err != nil {
		s.t.Fatal(err)
	}
}

func (s sandbox) git(args ...string) {
	s.t.Helper()
	cmd := exec.Command("git", append([]string{"-C", s.dir}, args...)...)
	cmd.Env = s.env
	if out, err := cmd.CombinedOutput(); err != nil {
		s.t.Fatalf("git %v: %v %s", args, err, out)
	}
}

func (s sandbox) command(args ...string) *exec.Cmd {
	cmd := exec.Command(os.Args[0], args...)
	cmd.Dir, cmd.Env, cmd.Stderr = s.dir, s.env, os.Stderr
	return cmd
}

// send runs one CLI command with --json and checks its reason code.
func (s sandbox) send(stdin, code string, args ...string) execution.Response {
	s.t.Helper()
	cmd := s.command(append(args, "--json")...)
	cmd.Stdin = strings.NewReader(stdin)
	out, err := cmd.Output()
	var r execution.Response
	if e := json.Unmarshal(out, &r); e != nil {
		s.t.Fatalf("%v: %v %v %s", args, err, e, out)
	}
	if r.Code != code {
		s.t.Fatalf("%v: want %s, got %s", args, code, out)
	}
	exit := 0
	var failed *exec.ExitError
	if errors.As(err, &failed) {
		exit = failed.ExitCode()
	}
	if (exit == 0) != (r.Status == "OK") || exit != 0 && exit != 2 {
		s.t.Fatalf("%v: exit %d for %s", args, exit, r.Status)
	}
	return r
}

func (s sandbox) cli(code string, line string, args ...string) execution.Response {
	s.t.Helper()
	return s.send("", code, append(strings.Fields(line), args...)...)
}

// holder renders the flags that prove a lease.
func holder(run string, l *execution.Lease) string {
	return fmt.Sprintf("--run %s --task %s --owner %s --version %d", run, l.Task, l.Owner, l.Version)
}

func task(t *testing.T, r execution.Response, id string) execution.Task {
	t.Helper()
	i := slices.IndexFunc(r.Tasks, func(v execution.Task) bool { return v.ID == id })
	if i < 0 {
		t.Fatal("no task", id, r.Tasks)
	}
	return r.Tasks[i]
}

func remaining(t *testing.T, r execution.Response, scope string) int64 {
	t.Helper()
	for _, b := range r.Budget {
		if b.Scope == scope {
			return b.Remaining
		}
	}
	t.Fatal("no budget", scope, r.Budget)
	return 0
}

const budgetConfig = "budget: {calls: 20}\n"

const threeTasks = `{"run_id":"g1","goal":"ship it","criteria":["tests pass"],"limits":{"calls":10},"tasks":[
	{"id":"a","playbook":"investigate","role":"researcher"},
	{"id":"b","playbook":"feature","depends_on":["a"]},
	{"id":"c","playbook":"fix","depends_on":["b"]}]}`

// T05: the budget runs out, another runtime resumes, and neither the budget nor
// the finished node starts over.
func TestBudgetExhaustionAndResumeByAnotherRuntime(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	s.send(threeTasks, "OK", "run", "start")
	s.cli("PREREQUISITE_NOT_DONE", "run claim --run g1 --task b --owner claude --amount calls=1")
	a := s.cli("OK", "run claim --run g1 --task a --owner claude --amount calls=7")
	if a.Model == nil || a.Model.Tier != "light" {
		t.Fatal(a.Model)
	}
	s.cli("LEASE_HELD", "run claim --run g1 --task a --owner codex --amount calls=1")
	done := s.cli("OK", "run finish "+holder("g1", a.Lease)+" --status DONE --result found --used calls=7")
	if !slices.Equal(done.Runnable, []string{"b"}) || remaining(t, done, "run") != 3 {
		t.Fatal(done.Runnable, done.Budget)
	}
	out := s.cli("BUDGET_EXCEEDED", "run claim --run g1 --task b --owner claude --amount calls=4")
	if out.Run.State != execution.RunExhausted {
		t.Fatal(out.Run)
	}
	s.cli("RUN_EXHAUSTED", "run claim --run g1 --task b --owner codex --amount calls=1")
	// Nothing resumes by itself; status only reports.
	list := s.cli("OK", "run status")
	if len(list.Runs) != 1 || list.Runs[0].State != execution.RunExhausted {
		t.Fatal(list.Runs)
	}

	resumed := s.cli("OK", "run resume --run g1")
	if task(t, resumed, "a").Status != "DONE" || remaining(t, resumed, "run") != 3 || remaining(t, resumed, "project") != 13 {
		t.Fatal(resumed.Tasks, resumed.Budget)
	}
	s.cli("TASK_DONE", "run claim --run g1 --task a --owner codex --amount calls=1")
	b := s.cli("OK", "run claim --run g1 --task b --owner codex --amount calls=2")
	if b.Model.Tier != "standard" && b.Model.Tier != "light" {
		t.Fatal(b.Model)
	}
	s.cli("LEASE_HELD", "run claim --run g1 --task b --owner antigravity --amount calls=1")
	// A resume keeps the lease: the task is not run twice.
	again := s.cli("OK", "run resume --run g1")
	if task(t, again, "b").LeasedBy != "codex" || task(t, again, "b").Runnable {
		t.Fatal(again.Tasks)
	}
	// Unreported use stays counted at the reservation, which uses up the budget.
	s.cli("OK", "run finish "+holder("g1", b.Lease)+" --status DONE")
	c := s.cli("OK", "run claim --run g1 --task c --owner codex --amount calls=1")
	last := s.cli("OK", "run finish "+holder("g1", c.Lease)+" --status DONE --used calls=1")
	if last.Run.State != execution.RunDone || remaining(t, last, "run") != 0 || len(last.Evidence) != 3 {
		t.Fatal(last.Run, last.Budget, last.Evidence)
	}
}

// sleeper stands in for a worker process. It is killed and reaped at cleanup.
func sleeper(t *testing.T) (pid int, kill func()) {
	t.Helper()
	cmd := exec.Command("sleep", "120")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	stopped := false
	kill = func() {
		if !stopped {
			stopped = true
			cmd.Process.Signal(syscall.SIGKILL)
			cmd.Wait()
		}
	}
	t.Cleanup(kill)
	return cmd.Process.Pid, kill
}

type supervisor struct {
	cmd  *exec.Cmd
	done chan string // its output, after it exits
}

func (s sandbox) supervise(run string, ttl string) supervisor {
	s.t.Helper()
	cmd := s.command("run", "supervise", "--run", run, "--ttl", ttl, "--json")
	out, err := cmd.StdoutPipe()
	if err != nil {
		s.t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		s.t.Fatal(err)
	}
	v := supervisor{cmd, make(chan string, 1)}
	go func() {
		b, _ := io.ReadAll(bufio.NewReader(out))
		cmd.Wait()
		v.done <- string(b)
	}()
	s.t.Cleanup(func() { cmd.Process.Kill() })
	return v
}

func (v supervisor) exit(t *testing.T, code string) {
	t.Helper()
	select {
	case out := <-v.done:
		var r execution.Response
		if json.Unmarshal([]byte(out), &r) != nil || r.Code != code {
			t.Fatal("want", code, "got", out)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("supervisor did not exit")
	}
}

// held waits until the lease of a task has been renewed past its first expiry.
func (s sandbox) held(run, id string, after int64) {
	s.t.Helper()
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		v := task(s.t, s.cli("OK", "run status --run "+run), id)
		if v.LeasedBy == "" {
			s.t.Fatal("lease expired under a live worker")
		}
		if v.ExpiresAt > after && time.Now().UnixMilli() > after {
			return
		}
		if time.Now().After(deadline) {
			s.t.Fatal("no heartbeat")
		}
	}
}

func (s sandbox) expired(run, id string) execution.Response {
	s.t.Helper()
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(100 * time.Millisecond) {
		r := s.cli("OK", "run status --run "+run)
		if task(s.t, r, id).LeasedBy == "" {
			return r
		}
		if time.Now().After(deadline) {
			s.t.Fatal("lease did not expire")
		}
	}
}

const longRun = `{"run_id":"l1","goal":"long","criteria":["done"],"long":true,"limits":{"calls":10},"tasks":[
	{"id":"merge","playbook":"pr"},{"id":"other","playbook":"fix"},{"id":"next","playbook":"fix","depends_on":["merge"]}]}`

// T08: a long run is killed, another owner takes over after expiry, the late
// result is rejected and an unknown external result is not re-run.
func TestKilledLongRunIsTakenOver(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	s.send(longRun, "OK", "run", "start")
	pid, killWorker := sleeper(t)
	// The TTL leaves room for slow process starts under -race.
	first := s.cli("OK", "run claim --run l1 --task merge --owner first --amount calls=3 --ttl 3s --pid "+strconv.Itoa(pid))
	sup := s.supervise("l1", "3s")
	expiry := task(t, first, "merge").ExpiresAt
	s.held("l1", "merge", expiry) // heartbeats carry it past the claim TTL
	s.cli("SUPERVISOR_RUNNING", "run supervise --run l1 --ttl 3s")
	s.cli("OK", "run intend "+holder("l1", first.Lease)+" --op op-1 --action commit --target refs/heads/feat/x --request-id req-1")

	if err := sup.cmd.Process.Kill(); err != nil { // SIGKILL
		t.Fatal(err)
	}
	killWorker()
	<-sup.done
	dead := s.expired("l1", "merge")
	if !task(t, dead, "merge").Held || slices.Contains(dead.Runnable, "merge") {
		t.Fatal(dead.Tasks)
	}
	// Detection only reports; the run stays as it was.
	if list := s.cli("OK", "run status"); len(list.Runs) != 1 || !list.Runs[0].Interrupted {
		t.Fatal(list.Runs)
	}
	s.cli("STALE_LEASE", "run finish "+holder("l1", first.Lease)+" --status DONE")

	// The same external target is blocked for other tasks and names its holder.
	o := s.cli("OK", "run claim --run l1 --task other --owner second --amount calls=1")
	blocked := s.cli("UNRESOLVED_ACTION", "run intend "+holder("l1", o.Lease)+" --op op-2 --action commit --target feat/x")
	if blocked.Action == nil || blocked.Action.ID != "op-1" || blocked.Action.Resource != "task:l1/merge" {
		t.Fatal(blocked.Action)
	}
	s.cli("OK", "run release "+holder("l1", o.Lease))

	rec := s.cli("UNKNOWN_RESULT", "run claim --run l1 --task merge --owner second --amount calls=1")
	if rec.Lease == nil || rec.Lease.Version != first.Lease.Version+1 || rec.Action.ID != "op-1" || rec.Action.State != "BLOCKED" {
		t.Fatal(rec.Lease, rec.Action)
	}
	if remaining(t, rec, "run") != 6 { // 3 of the dead owner and 1 of "other" stay counted
		t.Fatal(rec.Budget)
	}
	s.cli("NOT_CLAIMED", "run intend "+holder("l1", rec.Lease)+" --op op-3 --action commit --target feat/y")
	s.cli("UNRESOLVED_ACTION", "run finish "+holder("l1", rec.Lease)+" --status DONE")
	s.cli("STALE_LEASE", "run finish "+holder("l1", first.Lease)+" --status DONE")
	// Checked outside: it happened. The record is recovered, not re-run.
	s.cli("OK", "run resolve "+holder("l1", rec.Lease)+" --op op-1 --state DONE --external-id abc123")
	end := s.cli("OK", "run finish "+holder("l1", rec.Lease)+" --status DONE --result recovered --used calls=2")
	if remaining(t, end, "run") != 7 { // the use settles the 3 the dead owner reserved
		t.Fatal(end.Budget)
	}
	if task(t, end, "merge").Status != "DONE" || end.Actions[0].ExternalID != "abc123" || !slices.Contains(end.Runnable, "next") {
		t.Fatal(end.Tasks, end.Actions)
	}
}

func TestSupervisorFollowsTheWorker(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	s.send(longRun, "OK", "run", "start")
	pid, killWorker := sleeper(t)
	c := s.cli("OK", "run claim --run l1 --task merge --owner first --amount calls=1 --ttl 3s --pid "+strconv.Itoa(pid))
	sup := s.supervise("l1", "3s")
	s.held("l1", "merge", task(t, c, "merge").ExpiresAt)
	killWorker() // the supervisor stays, the heartbeats stop
	s.expired("l1", "merge")
	sup.exit(t, "IDLE")
	s.cli("STALE_LEASE", "run heartbeat "+holder("l1", c.Lease))
	s.cli("WORKER_NOT_RUNNING", "run claim --run l1 --task merge --owner x --amount calls=1 --pid "+strconv.Itoa(pid))

	// It exits when the run stops.
	sup = s.supervise("l1", "3s")
	time.Sleep(500 * time.Millisecond)
	s.cli("OK", "run cancel --run l1")
	sup.exit(t, "RUN_CANCELLED")
	s.cli("RUN_CANCELLED", "run supervise --run l1")

	short := strings.Replace(strings.Replace(longRun, `"l1"`, `"s1"`, 1), `"long":true,`, "", 1)
	s.send(short, "OK", "run", "start")
	s.cli("NOT_LONG_RUN", "run supervise --run s1")
}

func TestFailureCancelAndGitChanges(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	plan := `{"run_id":"f1","goal":"g","criteria":["c"],"limits":{"calls":10},"tasks":[
		{"id":"bad","playbook":"fix"},{"id":"child","playbook":"fix","depends_on":["bad"]},
		{"id":"grandchild","playbook":"fix","depends_on":["child"]},
		{"id":"good","playbook":"fix"},{"id":"wait","playbook":"fix"}]}`
	s.send(plan, "OK", "run", "start")
	claim := func(id string) *execution.Lease {
		return s.cli("OK", "run claim --run f1 --owner me --amount calls=1 --task "+id).Lease
	}
	s.cli("OK", "run finish "+holder("f1", claim("bad"))+" --status FAILED")
	s.write("new.txt", "one") // untracked content is part of the target
	r := s.cli("OK", "run finish "+holder("f1", claim("good"))+" --status DONE")
	if task(t, r, "child").Status != "BLOCKED" || task(t, r, "grandchild").Status != "BLOCKED" || !slices.Equal(r.Runnable, []string{"wait"}) {
		t.Fatal(r.Tasks)
	}
	// Nothing else can run: the failure decides the stop state.
	r = s.cli("RUN_FAILED", "run finish "+holder("f1", claim("wait"))+" --status BLOCKED")
	if r.Run.State != execution.RunFailed {
		t.Fatal(r.Run)
	}

	same := s.cli("OK", "run resume --run f1")
	if slices.Contains(same.Changed, "good") || !same.Evidence[0].Valid || task(t, same, "wait").Status != "PENDING" {
		t.Fatal(same.Changed, same.Evidence, same.Tasks)
	}
	s.write("new.txt", "two")
	moved := s.cli("OK", "run resume --run f1")
	if moved.Evidence[0].Valid || !slices.Contains(moved.Changed, "good") || task(t, moved, "good").Status != "DONE" {
		t.Fatal(moved.Changed, moved.Evidence)
	}

	w := claim("wait")
	s.cli("OK", "run cancel --run f1")
	s.cli("RUN_CANCELLED", "run heartbeat "+holder("f1", w))
	late := s.cli("RUN_CANCELLED", "run finish "+holder("f1", w)+" --status DONE --used calls=1")
	if late.Run.State != execution.RunCancelled || task(t, late, "wait").Status != "PENDING" {
		t.Fatal(late.Run, late.Tasks)
	}
	s.cli("RUN_CANCELLED", "run resume --run f1")
}

// Recovering a held task records what happened; it does not reopen a stopped run.
func TestRecoveryDoesNotResumeAStoppedRun(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	s.send(longRun, "OK", "run", "start")
	a := s.cli("OK", "run claim --run l1 --task merge --owner first --amount calls=1 --ttl 2s")
	s.cli("OK", "run intend "+holder("l1", a.Lease)+" --op op-1 --action commit --target feat/x")
	s.expired("l1", "merge")
	s.cli("BUDGET_EXCEEDED", "run claim --run l1 --task other --owner second --amount calls=100")
	// A checkout that raises the project cap mid-run does not loosen it.
	s.write(".railcat/config.yaml", "budget: {calls: 1000}\n")

	rec := s.cli("UNKNOWN_RESULT", "run claim --run l1 --task merge --owner second")
	s.cli("RUN_EXHAUSTED", "run resolve "+holder("l1", rec.Lease)+" --op op-1 --state NOT_EXECUTED")
	end := s.cli("RUN_EXHAUSTED", "run release "+holder("l1", rec.Lease))
	if end.Run.State != execution.RunExhausted || len(end.Runnable) != 0 {
		t.Fatal(end.Run, end.Runnable)
	}
	s.cli("RUN_EXHAUSTED", "run claim --run l1 --task other --owner second --amount calls=1")
	s.cli("OK", "run resume --run l1")
	s.write(".railcat/config.yaml", "budget: {calls: 1000}\n")
	if v := s.cli("OK", "run claim --run l1 --task other --owner second --amount calls=1"); remaining(t, v, "project") != 998 {
		t.Fatal(v.Budget) // raised by resume, the user's choice
	}
}

func TestPolicyModelAndPlanRefusals(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 20}\nmodels: {providers: [anthropic], roles: {reviewer: anthropic/big, worker: openai/gpt}}\n")
	plan := `{"run_id":"p1","goal":"g","criteria":["c"],"limits":{"calls":5},"tasks":[{"id":"a","playbook":"pr"}]}`
	s.send(strings.Replace(plan, `"goal"`, `"approval":"yes","goal"`, 1), "INVALID_PLAN", "run", "start")
	s.send(strings.Replace(plan, `{"calls":5}`, `{"usd":5}`, 1), "NO_PROJECT_LIMIT", "run", "start")
	s.send(strings.Replace(plan, `"pr"}`, `"pr","depends_on":["a"]}`, 1), "DEPENDENCY_CYCLE", "run", "start")
	s.send(plan, "OK", "run", "start")
	s.send(plan, "RUN_EXISTS", "run", "start")
	s.cli("UNKNOWN_RUN", "run status --run nope")
	s.cli("INVALID_COMMAND", "run claim --run p1 --task a --owner me --approve yes")

	claim := "run claim --run p1 --task a --owner me --amount calls=1"
	// The user's model is reported when it cannot be used, never replaced.
	r := s.cli("PROVIDER_NOT_ALLOWED", claim)
	if r.Model.Model != "openai/gpt" || r.Lease != nil {
		t.Fatal(r.Model, r.Lease)
	}
	s.cli("MODEL_UNSUPPORTED", claim+" --model anthropic/big --available anthropic/small")
	s.cli("PROVIDER_NOT_ALLOWED", claim+" --role researcher --provider google")
	s.cli("PROVIDER_REQUIRED", claim+" --role researcher")
	if v := s.cli("OK", "model --role reviewer"); v.Model.Model != "anthropic/big" || v.Model.Tier != "deep" {
		t.Fatal(v.Model)
	}
	l := s.cli("OK", claim+" --role researcher --provider anthropic").Lease

	for args, code := range map[string]string{
		"--action push --target feat/x":   "REVIEW_REQUIRED",
		"--action merge --target feat/x":  "EVIDENCE_REQUIRED",
		"--action commit --target main":   "PROTECTED_BRANCH",
		"--action delete-data --target x": "DIRECT_APPROVAL_REQUIRED",
	} {
		s.cli(code, "run intend "+holder("p1", l)+" --op x "+args)
	}
	if v := s.cli("OK", "run status --run p1"); len(v.Actions) != 0 {
		t.Fatal(v.Actions)
	}
	human := s.command("run", "status", "--run", "p1")
	out, err := human.Output()
	if err != nil || !strings.HasPrefix(string(out), "OK OK run=p1 state=ACTIVE\n") {
		t.Fatal(err, string(out))
	}
}

// A run is bound by the dimensions of its own plan, so editing the configured
// dimensions later neither stops it nor leaks an old one into new plans.
func TestChangedBudgetDimensions(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	plan := `{"run_id":"%s","goal":"g","criteria":["c"],"limits":%s,"tasks":[{"id":"a","playbook":"fix"},{"id":"b","playbook":"fix"}]}`
	start := func(code, run, limits string) {
		s.t.Helper()
		s.send(fmt.Sprintf(plan, run, limits), code, "run", "start")
	}
	start("OK", "old", `{"calls":5}`)

	s.write(".railcat/config.yaml", "budget: {calls: 20, seconds: 0}\n")
	start("LIMIT_REQUIRED", "both", `{"calls":5}`)
	start("RUN_EXHAUSTED", "both", `{"calls":5,"seconds":9}`)
	l := s.cli("OK", "run claim --run old --task a --owner me --amount calls=1").Lease
	if r := s.cli("OK", "run finish "+holder("old", l)+" --status DONE --used calls=1"); r.Run.State != execution.RunActive {
		t.Fatal("stopped by a dimension it does not have:", r.Run, r.Budget)
	}

	s.write(".railcat/config.yaml", "budget: {requests: 10}\n")
	start("NO_PROJECT_LIMIT", "new", `{"calls":5}`)
	start("OK", "new", `{"requests":5}`)
	l = s.cli("OK", "run claim --run new --task a --owner me --amount requests=1").Lease
	s.cli("OK", "run release "+holder("new", l)) // both runs write in this worktree
	// The removed dimension still bounds the run that was started with it.
	s.cli("BUDGET_EXCEEDED", "run claim --run old --task b --owner me --amount calls=5")
	s.cli("OK", "run resume --run old")
	s.cli("OK", "run claim --run old --task b --owner me --amount calls=4")
}

func TestReleasedWorkIsNotInterrupted(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, budgetConfig)
	s.send(threeTasks, "OK", "run", "start")
	l := s.cli("OK", "run claim --run g1 --task a --owner me --amount calls=1").Lease
	if r := s.cli("OK", "run release "+holder("g1", l)); r.Run.Interrupted {
		t.Fatal(r.Run)
	}
}
