package execution

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"

	"github.com/Dobbymin/railcat/internal/state"
)

// Integration is the worktree where the results of parallel tasks come
// together, and the checks that must pass on the combined content. The caller
// merges; the engine only refuses a DONE that the Git state does not support.
type Integration struct {
	Worktree string   `json:"worktree"`
	Checks   []string `json:"checks"`
}

// Parallel counts the whole project, not only this run.
type Parallel struct {
	Limit   int `json:"limit"`
	Running int `json:"running"`
}

// writes reports whether a role changes files. The others share a worktree.
func writes(role string) bool { return role == "worker" || role == "steward" }

// ValidCheck reports whether a check can be recorded under this name.
func ValidCheck(name string) bool {
	return name != "" && len(name) <= 100 && name == strings.TrimSpace(name) &&
		!strings.ContainsFunc(name, func(r rune) bool { return r == ',' || unicode.IsControl(r) })
}

// Toplevel is the worktree root of dir, or dir itself without Git.
func Toplevel(dir string) string {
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

// sameWorktree also matches two spellings that the file system treats as one.
func sameWorktree(a, b string) bool {
	a, b = Toplevel(a), Toplevel(b)
	one, err := os.Stat(a)
	two, err2 := os.Stat(b)
	return a == b || err == nil && err2 == nil && os.SameFile(one, two)
}

// separate refuses a plan whose writers would see each other's unfinished work.
func (e *Engine) separate(p *Plan) error {
	in := p.Integration
	if in == nil {
		return nil
	}
	if in.Worktree == "" || len(in.Checks) == 0 || slices.ContainsFunc(in.Checks, func(c string) bool { return !ValidCheck(c) }) {
		return refusal("INVALID_PLAN")
	}
	if !filepath.IsAbs(in.Worktree) {
		in.Worktree = filepath.Join(e.Settings.Root, in.Worktree)
	}
	if Fingerprint(in.Worktree) == "" {
		return fmt.Errorf("%w: %s is not a Git worktree with a commit", refusal("WORKTREE_MISSING"), in.Worktree)
	}
	used := []PlanTask{{ID: "the integration", Worktree: in.Worktree}}
	for _, t := range p.Tasks {
		if !writes(t.Role) {
			continue
		}
		for _, u := range used {
			if sameWorktree(t.Worktree, u.Worktree) {
				return fmt.Errorf("%w: %s and %s both use %s", refusal("WORKTREE_SHARED"), t.ID, u.ID, t.Worktree)
			}
		}
		used = append(used, t)
	}
	return nil
}

func readIntegration(tx *state.Tx, run string) (*Integration, error) {
	var text string
	if err := tx.QueryRow("SELECT integration FROM runs WHERE run_id = ?", run).Scan(&text); err != nil || text == "" {
		return nil, err
	}
	in := new(Integration)
	return in, json.Unmarshal([]byte(text), in)
}

type running struct{ run, task, role, worktree string }

// runningTasks are the claimed tasks of every run. A recovery lease is not one:
// it runs nothing.
func runningTasks(tx *state.Tx) (all []running, err error) {
	err = query(tx, func(scan func(...any) error) error {
		var r running
		err := scan(&r.run, &r.task, &r.role, &r.worktree)
		all = append(all, r)
		return err
	}, `SELECT t.run_id, t.task_id, t.role, t.worktree FROM claims c
		JOIN leases l ON l.resource_id = 'task:' || c.run_id || '/' || c.task_id AND l.owner = c.owner AND l.version = c.version
		JOIN tasks t ON t.run_id = c.run_id AND t.task_id = c.task_id WHERE l.expires_at > ?`, tx.Now.UnixMilli())
	return
}

// parallel reads the cap of a run. The config comes from the caller's worktree,
// so an edit there can lower the stored cap but not raise it.
func (e *Engine) parallel(tx *state.Tx, run string) (Parallel, []running, error) {
	p := Parallel{}
	if err := tx.QueryRow("SELECT parallel FROM runs WHERE run_id = ?", run).Scan(&p.Limit); err != nil {
		return p, nil, err
	}
	if p.Limit == 0 || e.Settings.Parallel < p.Limit {
		p.Limit = e.Settings.Parallel
	}
	all, err := runningTasks(tx)
	p.Running = len(all)
	return p, all, err
}

// admit refuses a claim over the cap, and a second writer in one worktree.
func (e *Engine) admit(tx *state.Tx, run string, t Task) error {
	if t.LeasedBy != "" {
		return nil // Acquire reports who holds the task itself
	}
	p, all, err := e.parallel(tx, run)
	if err != nil {
		return err
	}
	if p.Running >= p.Limit {
		return fmt.Errorf("%w: %d of %d tasks are running in this project", refusal("PARALLEL_LIMIT"), p.Running, p.Limit)
	}
	if !writes(t.Role) {
		return nil
	}
	for _, r := range all {
		if writes(r.role) && sameWorktree(r.worktree, t.Worktree) {
			return fmt.Errorf("%w: %s/%s is writing in %s", refusal("WORKTREE_BUSY"), r.run, r.task, r.worktree)
		}
	}
	return nil
}

func ancestor(dir, commit, head string) bool {
	_, err := git(dir, "merge-base", "--is-ancestor", commit, head)
	return err == nil
}

// integrated refuses DONE for a writer whose commit is not part of the
// integration worktree, or whose combined content has not passed every check.
func (e *Engine) integrated(run, task, target string) error {
	var in *Integration
	var commits []string
	var checks []state.Check
	err := e.Store.Update(func(tx *state.Tx) error {
		t, err := findTask(tx, run, task)
		if err != nil || !writes(t.Role) {
			return err
		}
		// usage of a cancelled run is still recorded, its result is not
		if status, err := runStatus(tx, run); err != nil || status == RunCancelled {
			return err
		}
		if in, err = readIntegration(tx, run); err != nil || in == nil {
			return err
		}
		if err := query(tx, func(scan func(...any) error) error {
			var c string
			err := scan(&c)
			commits = append(commits, c)
			return err
		}, `SELECT e.target_version FROM evidence e JOIN tasks t ON t.run_id = e.run_id AND t.task_id = e.task_id
			WHERE e.run_id = ? AND t.role IN ('worker', 'steward')`, run); err != nil {
			return err
		}
		checks, err = tx.Checks("", "")
		return err
	})
	if err != nil || in == nil {
		return err
	}
	if target == "" || strings.Contains(target, "+") {
		return fmt.Errorf("%w: commit the work in the task worktree, then merge it", refusal("UNCOMMITTED_CHANGES"))
	}
	head := Fingerprint(in.Worktree)
	if head == "" || strings.Contains(head, "+") {
		return fmt.Errorf("%w: %s is missing, or has an unfinished merge or uncommitted files", refusal("INTEGRATION_DIRTY"), in.Worktree)
	}
	if !ancestor(in.Worktree, target, head) {
		return fmt.Errorf("%w: merge %s in %s; on a conflict abort the merge and finish this task BLOCKED", refusal("NOT_INTEGRATED"), target, in.Worktree)
	}
	for _, c := range commits {
		if !ancestor(in.Worktree, c, head) {
			return fmt.Errorf("%w: %s of a finished task is no longer in %s", refusal("INTEGRATION_LOST"), c, in.Worktree)
		}
	}
	for _, name := range in.Checks {
		var last *state.Check
		for i, c := range checks {
			if c.Name == name && c.Version == head {
				last = &checks[i]
			}
		}
		if last == nil {
			return fmt.Errorf("%w: run `railcat verify run --check %s -- <command>` in %s", refusal("CHECK_MISSING"), name, in.Worktree)
		}
		// 'observed': the engine ran it. A reported pass proves nothing here.
		if last.Result != "PASS" || last.Source != "observed" || last.Invalidated {
			return fmt.Errorf("%w: %s on the merged content", refusal("CHECK_NOT_PASSED"), name)
		}
	}
	return nil
}
