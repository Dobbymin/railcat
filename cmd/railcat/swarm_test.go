package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/Dobbymin/railcat/internal/execution"
)

// at is the same project seen from another worktree.
func (s sandbox) at(dir string) sandbox { s.dir = dir; return s }

func (s sandbox) worktree(name string) sandbox {
	s.t.Helper()
	dir := filepath.Join(filepath.Dir(s.dir), name)
	s.git("worktree", "add", "-q", "-b", name, dir)
	return s.at(dir)
}

func (s sandbox) commit(name, content string) {
	s.t.Helper()
	s.write(name, content)
	s.git("add", "-A")
	s.git("commit", "-q", "-m", name)
}

func (s sandbox) claim(code, run, id string) string {
	s.t.Helper()
	r := s.cli(code, fmt.Sprintf("run claim --run %s --task %s --owner %s --amount calls=1", run, id, id))
	if r.Lease == nil {
		return ""
	}
	return holder(run, r.Lease)
}

func (s sandbox) finish(code, held, status string) execution.Response {
	s.t.Helper()
	return s.cli(code, "run finish "+held+" --status "+status)
}

// A swarm of four: a and b change the same line, c is independent, d needs b.
func TestConflictStopsOnlyItsTaskAndResultIsRechecked(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 20}\n")
	s.commit("app.txt", "start\n")
	in, a, b, c, d := s.worktree("integration"), s.worktree("a"), s.worktree("b"), s.worktree("c"), s.worktree("d")
	s.send(`{"run_id":"s","goal":"g","criteria":["c"],"limits":{"calls":20},"integration":{"worktree":"../integration","checks":["test"]},"tasks":[
		{"id":"a","playbook":"fix","worktree":"../a"},{"id":"b","playbook":"fix","worktree":"../b"},
		{"id":"c","playbook":"fix","worktree":"../c"},{"id":"d","playbook":"fix","worktree":"../d","depends_on":["b"]}]}`, "OK", "run", "start")
	// three at once; the check fails when two results only break together
	heldA, heldB, heldC := s.claim("OK", "s", "a"), s.claim("OK", "s", "b"), s.claim("OK", "s", "c")
	s.claim("PREREQUISITE_NOT_DONE", "s", "d")
	test := func(code string) {
		t.Helper()
		in.want(code, "run", "--check", "test", "--", "sh", "-c", "! test -e broken.txt")
	}

	a.write("app.txt", "from a\n")
	s.finish("UNCOMMITTED_CHANGES", heldA, "DONE")
	a.commit("app.txt", "from a\n")
	s.finish("NOT_INTEGRATED", heldA, "DONE")
	in.git("merge", "-q", "--no-ff", "--no-edit", "a")
	s.finish("CHECK_MISSING", heldA, "DONE")
	in.want("OK", "record", "--check", "test", "--result", "PASS")
	s.finish("CHECK_NOT_PASSED", heldA, "DONE") // a claim is no check
	test("OK")
	s.finish("OK", heldA, "DONE")

	// c merges cleanly but breaks the combined result; fixed, it passes
	c.commit("broken.txt", "x")
	in.git("merge", "-q", "--no-ff", "--no-edit", "c")
	s.finish("CHECK_MISSING", heldC, "DONE") // the pass of a is from before this merge
	test("CHECK_FAILED")
	s.finish("CHECK_NOT_PASSED", heldC, "DONE")
	in.git("reset", "-q", "--hard", "HEAD~1")
	c.git("mv", "broken.txt", "c.txt")
	c.git("commit", "-q", "-m", "fix")

	b.commit("app.txt", "from b\n")
	merge := exec.Command("git", "-C", in.dir, "merge", "--no-ff", "--no-edit", "b")
	merge.Env = s.env
	if out, err := merge.CombinedOutput(); err == nil || !strings.Contains(string(out), "CONFLICT") {
		t.Fatal(err, string(out))
	}
	s.finish("INTEGRATION_DIRTY", heldB, "DONE")
	in.git("merge", "--abort")
	s.finish("OK", heldB, "BLOCKED")

	// the independent task goes on
	in.git("merge", "-q", "--no-ff", "--no-edit", "c")
	test("OK")
	r := s.finish("RUN_BLOCKED", heldC, "DONE")
	for id, want := range map[string]string{"a": "DONE", "b": "BLOCKED", "c": "DONE", "d": "PENDING"} {
		if got := task(t, r, id); got.Status != want || got.Runnable {
			t.Fatal(id, got)
		}
	}
	if app, _ := os.ReadFile(filepath.Join(in.dir, "app.txt")); string(app) != "from a\n" {
		t.Fatal(string(app))
	}

	// resolved in its own worktree, b and then d follow
	s.cli("OK", "run resume --run s")
	heldB = s.claim("OK", "s", "b")
	b.git("merge", "-q", "-X", "ours", "--no-edit", "integration")
	in.git("merge", "-q", "--no-ff", "--no-edit", "b")
	test("OK")
	s.finish("OK", heldB, "DONE")
	d.git("merge", "-q", "--ff-only", "integration")
	heldD := s.claim("OK", "s", "d")
	d.commit("d.txt", "d")
	// an integration that lost finished work is refused, even with a passing check
	in.git("reset", "-q", "--hard", "a")
	in.git("merge", "-q", "--no-edit", "c")
	test("OK")
	s.finish("NOT_INTEGRATED", heldD, "DONE")
	in.git("merge", "-q", "--no-edit", "d")
	test("OK")
	if r = s.finish("OK", heldD, "DONE"); r.Run.State != execution.RunDone {
		t.Fatal(r.Run)
	}
}

func TestLostIntegrationAndPlanRefusals(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 20}\n")
	in, a, b := s.worktree("integration"), s.worktree("a"), s.worktree("b")
	os.Mkdir(filepath.Join(a.dir, "sub"), 0700)
	plan := func(code, integration, first, second, role string) {
		t.Helper()
		s.send(fmt.Sprintf(`{"run_id":"s","goal":"g","criteria":["c"],"limits":{"calls":20},"integration":%s,"tasks":[
			{"id":"a","playbook":"fix","worktree":%q},{"id":"b","playbook":"fix","worktree":%q,"role":%q}]}`, integration, first, second, role), code, "run", "start")
	}
	good := `{"worktree":"../integration","checks":["test"]}`
	plan("INVALID_PLAN", `{"worktree":"../integration","checks":[]}`, "../a", "../b", "worker")
	plan("INVALID_PLAN", `{"worktree":"../integration","checks":["a,b"]}`, "../a", "../b", "worker")
	plan("WORKTREE_MISSING", `{"worktree":"../none","checks":["test"]}`, "../a", "../b", "worker")
	plan("WORKTREE_SHARED", good, "../a", "../a/sub", "worker")
	plan("WORKTREE_SHARED", good, "../a", "../integration", "worker")
	if _, err := os.Stat(filepath.Join(filepath.Dir(s.dir), "A")); err == nil { // macOS: one folder, two spellings
		plan("WORKTREE_SHARED", good, "../a", "../A", "worker")
	}
	plan("OK", good, "../a", "../b", "worker")
	heldA, heldB := s.claim("OK", "s", "a"), s.claim("OK", "s", "b")
	a.commit("a.txt", "a")
	in.git("merge", "-q", "--no-ff", "--no-edit", "a")
	in.want("OK", "run", "--check", "test", "--", "true")
	s.finish("OK", heldA, "DONE")
	b.commit("b.txt", "b")
	in.git("reset", "-q", "--hard", "HEAD~1")
	in.git("merge", "-q", "--no-ff", "--no-edit", "b")
	in.want("OK", "run", "--check", "test", "--", "true")
	s.finish("INTEGRATION_LOST", heldB, "DONE")
	// a cancelled run still takes the usage, without the gate
	s.cli("OK", "run cancel --run s")
	s.finish("RUN_CANCELLED", heldB, "DONE")
}

func TestParallelLimitAndBusyWorktree(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 50}\ngithub: {parallel: 2}\n")
	var dirs []sandbox
	for _, run := range []string{"x", "y"} {
		var tasks []string
		for i := range 4 {
			w := s.worktree(fmt.Sprint(run, i))
			dirs = append(dirs, w)
			tasks = append(tasks, fmt.Sprintf(`{"id":"t%d","playbook":"fix","worktree":%q}`, i, w.dir))
		}
		s.send(fmt.Sprintf(`{"run_id":%q,"goal":"g","criteria":["c"],"limits":{"calls":20},"tasks":[%s]}`, run, strings.Join(tasks, ",")), "OK", "run", "start")
	}
	// eight separate processes of two runs, each from its own worktree
	codes := make([]execution.Response, len(dirs))
	var wg sync.WaitGroup
	for i, w := range dirs {
		wg.Go(func() {
			out, _ := w.command("run", "claim", "--run", []string{"x", "y"}[i/4], "--task", fmt.Sprint("t", i%4), "--owner", "o", "--amount", "calls=1", "--json").Output()
			json.Unmarshal(out, &codes[i])
		})
	}
	wg.Wait()
	var won []execution.Response
	for _, r := range codes {
		switch r.Code {
		case "OK":
			won = append(won, r)
		case "PARALLEL_LIMIT":
			if r.Run.State != execution.RunActive {
				t.Fatal(r.Run) // a full project does not stop the run
			}
		default:
			t.Fatal(r.Code, r.Detail)
		}
	}
	if len(won) != 2 {
		t.Fatal(len(won), "claims won")
	}
	free := ""
	for i := range 4 {
		if id := fmt.Sprint("t", i); task(t, s.cli("OK", "run status --run x"), id).LeasedBy == "" {
			free = id
		}
	}
	// a worktree cannot raise the cap it was started with
	dirs[0].write(".railcat/config.yaml", "budget: {calls: 50}\ngithub: {parallel: 9}\n")
	dirs[0].claim("PARALLEL_LIMIT", "x", free)
	s.cli("OK", "run release "+holder(won[0].RunID, won[0].Lease))
	if p := s.cli("OK", "run status --run x").Parallel; p == nil || p.Limit != 2 || p.Running != 1 {
		t.Fatal(p)
	}

	// another run cannot write in a worktree that is being written in
	busy := task(t, won[1], won[1].Lease.Task).Worktree
	link := filepath.Join(filepath.Dir(s.dir), "link")
	if err := os.Symlink(busy, link); err != nil {
		t.Fatal(err)
	}
	s.send(fmt.Sprintf(`{"run_id":"z","goal":"g","criteria":["c"],"limits":{"calls":20},"tasks":[
		{"id":"w","playbook":"fix","worktree":%[1]q},{"id":"r","playbook":"review","role":"reviewer","worktree":%[1]q}]}`, link), "OK", "run", "start")
	s.claim("WORKTREE_BUSY", "z", "w")
	s.claim("OK", "z", "r")
}
