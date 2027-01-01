package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Dobbymin/railcat/internal/execution"
)

// What strategies/arena.md relies on: three candidates for one problem, where b
// misses a must condition and the first graft on the winner makes it worse.
func TestArenaExcludesACandidateAndRollsBackABadGraft(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 20}\n")
	s.commit("app.txt", "start\n")
	final := s.worktree("final")
	candidates := map[string]sandbox{}
	var tasks []string
	for _, id := range []string{"a", "b", "c"} {
		candidates[id] = s.worktree(id)
		tasks = append(tasks, fmt.Sprintf(`{"id":%q,"playbook":"feature","worktree":"../%[1]s"}`, id))
	}
	s.send(fmt.Sprintf(`{"run_id":"r","goal":"g","criteria":["must: safe"],"limits":{"calls":6},"tasks":[%s,
		{"id":"judge","playbook":"review","role":"reviewer","depends_on":["a","b","c"]},
		{"id":"final","playbook":"feature","worktree":"../final","depends_on":["judge"]}]}`, strings.Join(tasks, ",")), "OK", "run", "start")

	// the scenario lives outside the candidates, so none of them can weaken it
	scenario := filepath.Join(filepath.Dir(s.dir), "safe.sh")
	if err := os.WriteFile(scenario, []byte("! grep -q unsafe app.txt\n"), 0600); err != nil {
		t.Fatal(err)
	}
	measure := func(w sandbox, code string) {
		t.Helper()
		w.want(code, "run", "--check", "safe", "--", "sh", scenario)
	}

	held := map[string]string{"a": s.claim("OK", "r", "a"), "b": s.claim("OK", "r", "b")}
	// a candidate that does not fit is refused, and the started ones go on
	if r := s.cli("BUDGET_EXCEEDED", "run claim --run r --task c --owner c --amount calls=5"); r.Run.State != execution.RunActive {
		t.Fatal(r.Run)
	}
	held["c"] = s.claim("OK", "r", "c")
	s.claim("PREREQUISITE_NOT_DONE", "r", "judge")
	for id, w := range candidates {
		content, want := id+"\n", "OK"
		if id == "b" {
			content, want = "unsafe\n", "CHECK_FAILED"
		}
		w.commit("app.txt", content)
		measure(w, want)
		w.want(want, "status", "--require", "safe")
		s.finish("OK", held[id], "DONE") // measured, also when excluded: the judge waits for all
	}
	s.finish("OK", s.claim("OK", "r", "judge"), "DONE")

	heldFinal := s.claim("OK", "r", "final")
	final.git("merge", "-q", "--ff-only", "a")
	final.want("OK", "status", "--require", "safe") // measured as candidate a: the state before
	final.commit("app.txt", "a, unsafe\n")
	final.want("CHECK_STALE", "status", "--require", "safe")
	measure(final, "CHECK_FAILED")
	final.git("reset", "-q", "--hard", "a")
	final.want("OK", "status", "--require", "safe")
	if r := s.finish("OK", heldFinal, "DONE"); r.Run.State != execution.RunDone || remaining(t, r, "run") != 1 {
		t.Fatal(r.Run, r.Budget)
	}
}
