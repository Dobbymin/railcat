// Package execution runs goals over the stored task graph. It records what the
// calling runtime does; it runs no task, model or external command itself.
package execution

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/policy"
	"github.com/Dobbymin/railcat/internal/state"
)

const (
	RunActive    = "ACTIVE"
	RunDone      = "DONE"
	RunExhausted = "EXHAUSTED"
	RunBlocked   = "BLOCKED"
	RunFailed    = "FAILED"
	RunCancelled = "CANCELLED"

	DefaultTTL = 5 * time.Minute
)

type Engine struct {
	Store    *state.Store
	Settings config.Settings
	// Unattended is set for a command that a registered automation started.
	Unattended bool
}

// refusal is a reason code for a request that changes nothing.
type refusal string

func (r refusal) Error() string { return string(r) }

type Plan struct {
	RunID    string         `json:"run_id"`
	Goal     string         `json:"goal"`
	Criteria []string       `json:"criteria"`
	Long     bool           `json:"long"`
	Limits   budget.Amounts `json:"limits"`
	Tasks    []PlanTask     `json:"tasks"`
	// Integration makes DONE of a writing task depend on the merged result.
	Integration *Integration `json:"integration"`
}

type PlanTask struct {
	ID         string   `json:"id"`
	Playbook   string   `json:"playbook"`
	DependsOn  []string `json:"depends_on"`
	Worktree   string   `json:"worktree"`
	Role       string   `json:"role"`
	Difficulty string   `json:"difficulty"`
}

// Start fixes the goal, success criteria, tasks and limits of a run in one
// transaction. None of them can be edited later.
func (e *Engine) Start(p Plan) Response {
	if p.RunID == "" {
		var b [6]byte
		rand.Read(b[:])
		p.RunID = fmt.Sprintf("run-%x", b)
	}
	if strings.TrimSpace(p.Goal) == "" || len(p.Criteria) == 0 || len(p.Tasks) == 0 || len(p.Limits) == 0 {
		return e.respond("", refusal("INVALID_PLAN"))
	}
	for d := range p.Limits {
		if _, ok := e.Settings.Budget[d]; !ok {
			return e.respond("", fmt.Errorf("%w: set budget.%s in .railcat/config.yaml", refusal("NO_PROJECT_LIMIT"), d))
		}
	}
	for d := range e.Settings.Budget {
		if _, ok := p.Limits[d]; !ok {
			return e.respond("", fmt.Errorf("%w: the plan has no limit for %s", refusal("LIMIT_REQUIRED"), d))
		}
	}
	for i := range p.Tasks {
		t := &p.Tasks[i]
		if t.Role == "" {
			t.Role = "worker"
		}
		if t.Difficulty == "" {
			t.Difficulty = "medium"
		}
		_, role := roleTiers[t.Role]
		_, difficulty := difficulties[t.Difficulty]
		if t.Playbook == "" || !role || !difficulty {
			return e.respond("", refusal("INVALID_PLAN"))
		}
		if !filepath.IsAbs(t.Worktree) {
			t.Worktree = filepath.Join(e.Settings.Root, t.Worktree)
		}
		if info, err := os.Stat(t.Worktree); err != nil || !info.IsDir() {
			return e.respond("", refusal("WORKTREE_MISSING"))
		}
	}
	if err := e.separate(&p); err != nil {
		return e.respond("", err)
	}
	integration := ""
	if p.Integration != nil {
		b, err := json.Marshal(p.Integration)
		if err != nil {
			return e.respond("", err)
		}
		integration = string(b)
	}
	criteria, err := json.Marshal(p.Criteria)
	if err != nil {
		return e.respond("", err)
	}
	base := ""
	if out, err := git(e.Settings.Root, "rev-parse", "HEAD"); err == nil {
		base = strings.TrimSpace(string(out))
	}
	err = e.Store.Update(func(tx *state.Tx) error {
		var n int
		if err := tx.QueryRow("SELECT COUNT(*) FROM runs WHERE run_id = ?", p.RunID).Scan(&n); err != nil {
			return err
		} else if n > 0 {
			return refusal("RUN_EXISTS")
		}
		if err := tx.AddRun(state.Run{ID: p.RunID, Goal: p.Goal, Criteria: string(criteria), Mode: e.Settings.Mode, BaseCommit: base}); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET long = ?, parallel = ?, integration = ? WHERE run_id = ?",
			p.Long, e.Settings.Parallel, integration, p.RunID); err != nil {
			return err
		}
		for _, t := range p.Tasks {
			if err := tx.AddTask(p.RunID, state.Task{ID: t.ID, Playbook: t.Playbook, Worktree: t.Worktree, Role: t.Role, Difficulty: t.Difficulty}); err != nil {
				return err
			}
		}
		for _, t := range p.Tasks {
			for _, d := range t.DependsOn {
				if err := tx.AddDependency(p.RunID, t.ID, d); err != nil {
					return err
				}
			}
		}
		if err := e.projectLimits(tx, true); err != nil {
			return err
		}
		for d, limit := range p.Limits {
			if err := budget.SetLimit(tx, p.RunID, d, limit); err != nil {
				return err
			}
		}
		return settle(tx, p.RunID)
	})
	if err != nil {
		return e.respond("", err)
	}
	return e.respond(p.RunID, nil)
}

// projectLimits stores the configured project limits. Without raise it only
// tightens them: a worktree edit during a run must not loosen its cap. A limit
// that left the config stays, for the runs that were started with it.
func (e *Engine) projectLimits(tx *state.Tx, raise bool) error {
	for d, limit := range e.Settings.Budget {
		var old int64
		err := tx.QueryRow("SELECT cap FROM budgets WHERE scope = 'project' AND scope_id = '' AND dimension = ?", d).Scan(&old)
		if err == nil && (old == limit || limit > old && !raise) {
			continue
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err := budget.SetLimit(tx, "", d, limit); err != nil {
			return err
		}
	}
	return nil
}

func runStatus(tx *state.Tx, run string) (status string, err error) {
	err = tx.QueryRow("SELECT status FROM runs WHERE run_id = ?", run).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		err = refusal("UNKNOWN_RUN")
	}
	return
}

func setRunStatus(tx *state.Tx, run, status string) error {
	res, err := tx.Exec("UPDATE runs SET status = ?1 WHERE run_id = ?2 AND status <> ?1", status, run)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	return tx.Event(run, "RUN_"+status, run, "")
}

func liveTaskLeases(tx *state.Tx, run string) (n int, err error) {
	prefix := state.TaskResource(run, "")
	err = tx.QueryRow("SELECT COUNT(*) FROM leases WHERE substr(resource_id, 1, length(?1)) = ?1 AND expires_at > ?2",
		prefix, tx.Now.UnixMilli()).Scan(&n)
	return
}

// usage is the project and run usage of every dimension the run is limited in.
func usage(tx *state.Tx, run string) ([]Budget, error) {
	rows, err := tx.Query("SELECT dimension FROM budgets WHERE scope = 'run' AND scope_id = ? ORDER BY dimension", run)
	if err != nil {
		return nil, err
	}
	var names []string
	for rows.Next() {
		var d string
		if err := rows.Scan(&d); err != nil {
			rows.Close()
			return nil, err
		}
		names = append(names, d)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var all []Budget
	for _, d := range names {
		for _, r := range []string{"", run} {
			u, err := budget.Read(tx, r, d)
			if errors.Is(err, budget.ErrNoLimit) {
				continue
			} else if err != nil {
				return nil, err
			}
			scope := "run"
			if r == "" {
				scope = "project"
			}
			all = append(all, Budget{scope, d, u.Cap, u.Used, u.Reserved, max(u.Cap-u.Used-u.Reserved, 0)})
		}
	}
	return all, nil
}

// settle derives the stop state of a run. CANCELLED and DONE are final, and a
// stopped run only leaves that state through Resume, or by having finished.
func settle(tx *state.Tx, run string) error {
	status, err := runStatus(tx, run)
	if err != nil || status == RunCancelled || status == RunDone {
		return err
	}
	tasks, err := graph(tx, run)
	if err != nil {
		return err
	}
	live, err := liveTaskLeases(tx, run)
	if err != nil {
		return err
	}
	done, failed, runnable := 0, false, false
	for _, t := range tasks {
		switch {
		case t.Status == state.TaskDone:
			done++
		case t.Status == state.TaskFailed:
			failed = true
		case t.Runnable:
			runnable = true
		}
	}
	next := RunBlocked
	switch {
	case status != RunActive && done < len(tasks):
		return nil
	case done == len(tasks):
		next = RunDone
	case live > 0:
		next = RunActive
	case runnable:
		next = RunActive
		all, err := usage(tx, run)
		if err != nil {
			return err
		}
		for _, b := range all {
			if b.Remaining == 0 {
				next = RunExhausted
			}
		}
	case failed:
		next = RunFailed
	}
	return setRunStatus(tx, run, next)
}

type Claim struct {
	Run, Task, Owner string
	Amounts          budget.Amounts
	PID              int // worker process the supervisor watches
	TTL              time.Duration
	Model            ModelRequest // empty role and difficulty come from the task
	CheckUsage       func(model string, limited bool) Response
}

func lease(run, task, owner string, version int64) state.Lease {
	return state.Lease{Resource: state.TaskResource(run, task), Owner: owner, Version: version}
}

func reservation(l state.Lease) string { return fmt.Sprintf("%s@%d", l.Resource, l.Version) }

func findTask(tx *state.Tx, run, id string) (Task, error) {
	tasks, err := graph(tx, run)
	if err != nil {
		return Task{}, err
	}
	for _, t := range tasks {
		if t.ID == id {
			return t, nil
		}
	}
	return Task{}, refusal("UNKNOWN_TASK")
}

func (e *Engine) worktree(run, task string) (dir string, err error) {
	err = e.Store.Update(func(tx *state.Tx) error {
		t, err := findTask(tx, run, task)
		dir = t.Worktree
		return err
	})
	return
}

// Claim leases a runnable task and reserves its budget. A task with an unknown
// external result gets a recovery lease only: enough to check and record what
// happened, never to run the task.
func (e *Engine) Claim(c Claim) Response {
	if c.Owner == "" || c.TTL < time.Millisecond {
		return e.respond(c.Run, refusal("INVALID_REQUEST"))
	}
	start := ""
	if c.PID != 0 {
		if start = processStart(c.PID); start == "" {
			return e.respond(c.Run, refusal("WORKER_NOT_RUNNING"))
		}
	}
	dir, err := e.worktree(c.Run, c.Task)
	if err != nil {
		return e.respond(c.Run, err)
	}
	if e.Unattended {
		if err := e.occupied(c.Run, c.Task); err != nil {
			return e.respond(c.Run, err)
		}
	}
	version := Fingerprint(dir)
	var got state.Lease
	var model *Recommendation
	var check Response
	var held *state.Action
	err = e.Store.Update(func(tx *state.Tx) error {
		resource := state.TaskResource(c.Run, c.Task)
		if a, found, err := tx.Unresolved(resource); err != nil {
			return err
		} else if found {
			if got, err = tx.Acquire(resource, c.Owner, c.TTL); err != nil {
				return err
			}
			a.State = state.ActionBlocked
			held = &a
			return nil
		}
		status, err := runStatus(tx, c.Run)
		if err != nil {
			return err
		}
		if status != RunActive {
			return refusal("RUN_" + status)
		}
		t, err := findTask(tx, c.Run, c.Task)
		if err != nil {
			return err
		}
		switch {
		case t.Status == state.TaskDone:
			return refusal("TASK_DONE")
		case t.Status != state.TaskPending:
			return refusal("TASK_" + t.Status)
		case !t.ready:
			return refusal("PREREQUISITE_NOT_DONE")
		}
		if err := e.admit(tx, c.Run, t); err != nil {
			return err
		}
		if err := e.projectLimits(tx, false); err != nil {
			return err
		}
		if c.Model.Role == "" {
			c.Model.Role = t.Role
		}
		if c.Model.Difficulty == "" {
			c.Model.Difficulty = t.Difficulty
		}
		all, err := usage(tx, c.Run)
		if err != nil {
			return err
		}
		rec, code := SelectModel(e.Settings, c.Model, low(all))
		model = &rec
		if e.Settings.MaxUsage > 0 && c.CheckUsage == nil && (code == "" || code == "PROVIDER_REQUIRED") {
			check = Response{Code: "CLI_REQUIRED", NextAction: "pass --cli for the CLI that will do the work"}
			return refusal(check.Code)
		}
		if code != "" {
			return refusal(code)
		}
		if c.CheckUsage != nil {
			limited := slices.ContainsFunc(all, func(b Budget) bool {
				return b.Scope == "run" && (b.Dimension == "calls" || b.Dimension == "seconds")
			})
			check = c.CheckUsage(rec.Model, limited)
			if check.Code != "" {
				return refusal(check.Code)
			}
		}
		if got, err = tx.Acquire(resource, c.Owner, c.TTL); err != nil {
			return err
		}
		if err := budget.Reserve(tx, got, reservation(got), c.Run, c.Amounts); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT OR REPLACE INTO claims VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
			c.Run, c.Task, c.Owner, got.Version, c.TTL.Milliseconds(), c.PID, start, e.Unattended); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE tasks SET input_version = ? WHERE run_id = ? AND task_id = ?", version, c.Run, c.Task); err != nil {
			return err
		}
		return tx.Event(c.Run, "TASK_CLAIMED", c.Task, c.Owner)
	})
	if errors.Is(err, budget.ErrExceeded) {
		// The claim rolled back; the stop state needs its own transaction.
		if e2 := e.Store.Update(func(tx *state.Tx) error {
			status, err := runStatus(tx, c.Run)
			if err != nil || status != RunActive {
				return err
			}
			if n, err := liveTaskLeases(tx, c.Run); err != nil || n > 0 {
				return err // running work may still free its reservation
			}
			return setRunStatus(tx, c.Run, RunExhausted)
		}); e2 != nil {
			err = e2
		}
	}
	r := e.respond(c.Run, err)
	r.Model = model
	if check.Code != "" {
		r.Detail, r.NextAction = check.Detail, check.NextAction
	}
	if err == nil {
		r.Detail = check.Detail
		r.Lease = &Lease{c.Task, got.Owner, got.Version}
		if held != nil {
			r.Status, r.Code, r.Action = "BLOCKED", "UNKNOWN_RESULT", held
			r.NextAction = "check the real outcome without running the task. It happened: resolve DONE, then finish if the task is complete, " +
				"otherwise the next owner must not repeat it. It did not: resolve NOT_EXECUTED, release, claim again. Unknown: resolve BLOCKED, release"
		}
	}
	return r
}

// low is true when less than a quarter of some limit remains.
func low(all []Budget) bool {
	for _, b := range all {
		if b.Remaining < (b.Cap+3)/4 {
			return true
		}
	}
	return false
}

// update runs one change under a task lease and derives the run state.
func (e *Engine) update(run string, fn func(*state.Tx) error) Response {
	err := e.Store.Update(func(tx *state.Tx) error {
		if err := fn(tx); err != nil {
			return err
		}
		return settle(tx, run)
	})
	return e.respond(run, err)
}

func (e *Engine) Heartbeat(run, task, owner string, version int64, ttl time.Duration) Response {
	return e.update(run, func(tx *state.Tx) error {
		if status, err := runStatus(tx, run); err != nil {
			return err
		} else if status == RunCancelled {
			return refusal("RUN_CANCELLED")
		}
		var ms int64
		err := tx.QueryRow("SELECT ttl FROM claims WHERE run_id = ? AND task_id = ? AND version = ?", run, task, version).Scan(&ms)
		if err == nil && ttl == 0 {
			ttl = time.Duration(ms) * time.Millisecond
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if ttl == 0 {
			ttl = DefaultTTL
		}
		return tx.Renew(lease(run, task, owner, version), ttl)
	})
}

// Finish records observed use and the result, then releases the lease. Use
// that is not reported stays counted at its reserved amount.
func (e *Engine) Finish(run, task, owner string, version int64, status, result string, used budget.Amounts) Response {
	dir, err := e.worktree(run, task)
	if err != nil {
		return e.respond(run, err)
	}
	target := Fingerprint(dir)
	if status == state.TaskDone {
		if err := e.integrated(run, task, target); err != nil {
			return e.respond(run, err)
		}
	}
	cancelled := false
	r := e.update(run, func(tx *state.Tx) error {
		l := lease(run, task, owner, version)
		if err := tx.Guard(l); err != nil {
			return err
		}
		if len(used) > 0 {
			// a recovery lease reserved nothing: the use belongs to the last claim that did
			id := reservation(l)
			if err := tx.QueryRow("SELECT reservation_id FROM reservations WHERE resource_id = ? ORDER BY rowid DESC LIMIT 1", l.Resource).Scan(&id); err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if err := budget.Settle(tx, l, id, used); err != nil {
				return err
			}
		}
		current, err := runStatus(tx, run)
		if err != nil {
			return err
		}
		if cancelled = current == RunCancelled; cancelled {
			return tx.Release(l) // usage counts, the result does not
		}
		if err := tx.FinishTask(l, run, task, status, result); err != nil {
			return err
		}
		if status == state.TaskDone {
			if _, err := tx.Exec("INSERT INTO evidence (run_id, task_id, target_version, result) VALUES (?, ?, ?, ?)",
				run, task, target, result); err != nil {
				return err
			}
		}
		// Given back: nobody works on it, also when the user reopens the task later.
		if _, err := tx.Exec("UPDATE claims SET vouched = 1 WHERE run_id = ? AND task_id = ? AND version = ?", run, task, version); err != nil {
			return err
		}
		return tx.Release(l)
	})
	if cancelled && r.Status == "OK" {
		r.Status, r.Code = "BLOCKED", "RUN_CANCELLED"
	}
	return r
}

// Release gives up a lease without a result.
func (e *Engine) Release(run, task, owner string, version int64) Response {
	return e.update(run, func(tx *state.Tx) error {
		if err := tx.Release(lease(run, task, owner, version)); err != nil {
			return err
		}
		// Given up on purpose, so the run does not count as interrupted.
		_, err := tx.Exec("DELETE FROM claims WHERE run_id = ? AND task_id = ? AND version = ?", run, task, version)
		return err
	})
}

// Intend records an external action before the caller performs it. Only an
// action the policy allows outright is recorded; the engine accepts no approval.
func (e *Engine) Intend(run, task, owner string, version int64, operation, requestID string, p policy.Request) Response {
	decision := policy.Check(p, e.Settings)
	if decision.Status != "ALLOW" {
		r := e.respond(run, nil)
		r.Status, r.Code = decision.Status, decision.Code
		r.NextAction = "nothing was recorded; do not perform the action through this run"
		return r
	}
	return e.update(run, func(tx *state.Tx) error {
		if status, err := runStatus(tx, run); err != nil {
			return err
		} else if status != RunActive {
			return refusal("RUN_" + status)
		}
		var n int
		if err := tx.QueryRow("SELECT COUNT(*) FROM claims WHERE run_id = ? AND task_id = ? AND owner = ? AND version = ?",
			run, task, owner, version).Scan(&n); err != nil {
			return err
		} else if n == 0 {
			return refusal("NOT_CLAIMED") // a recovery lease starts nothing new
		}
		return tx.Intend(lease(run, task, owner, version), state.Action{
			ID: operation, Run: run, Target: strings.TrimPrefix(p.Target, "refs/heads/"), RequestID: requestID})
	})
}

// Resolve records what the lease owner found out about an action.
func (e *Engine) Resolve(run, task, owner string, version int64, operation, result, externalID string) Response {
	return e.update(run, func(tx *state.Tx) error {
		return tx.Resolve(lease(run, task, owner, version), operation, result, externalID)
	})
}

func (e *Engine) Cancel(run string) Response {
	err := e.Store.Update(func(tx *state.Tx) error {
		status, err := runStatus(tx, run)
		if err != nil {
			return err
		}
		if status == RunDone {
			return refusal("RUN_DONE")
		}
		return setRunStatus(tx, run, RunCancelled)
	})
	return e.respond(run, err)
}

// Resume reopens a stopped or interrupted run on the user's request. Used
// budget, finished tasks and leases stay. Evidence and approvals of a target
// whose Git state changed are invalidated.
func (e *Engine) Resume(run string) Response { return e.resume(run, nil) }

// resume without the user passes unattended, which decides in the same
// transaction. Then only the invalidation follows: nothing is reopened or raised.
func (e *Engine) resume(run string, unattended func(*state.Tx) error) Response {
	var dirs []string
	err := e.Store.Update(func(tx *state.Tx) error {
		status, err := runStatus(tx, run)
		if err != nil {
			return err
		}
		if status == RunCancelled {
			return refusal("RUN_CANCELLED")
		}
		tasks, err := graph(tx, run)
		for _, t := range tasks {
			dirs = append(dirs, t.Worktree)
		}
		return err
	})
	if err != nil {
		return e.respond(run, err)
	}
	now := map[string]string{} // Git runs outside the write transaction
	for _, dir := range dirs {
		if _, ok := now[dir]; !ok {
			now[dir] = Fingerprint(dir)
		}
	}
	var changed []string
	err = e.Store.Update(func(tx *state.Tx) error {
		if unattended != nil {
			if err := unattended(tx); err != nil {
				return err
			}
		}
		tasks, err := graph(tx, run)
		if err != nil {
			return err
		}
		for _, t := range tasks {
			current := now[t.Worktree]
			// Commits made by a finished task are judged against its evidence.
			moved := t.Status != state.TaskDone && t.inputVersion != "" && t.inputVersion != current
			for _, table := range []string{"evidence", "approvals", "checks"} {
				res, err := tx.Exec("UPDATE "+table+` SET invalidated = 1 WHERE run_id = ? AND task_id = ?
					AND invalidated = 0 AND (target_version <> ? OR ? = '')`, run, t.ID, current, current)
				if err != nil {
					return err
				}
				if n, err := res.RowsAffected(); err != nil {
					return err
				} else if n > 0 {
					// Checks keep one row per rerun, so an old one does not mean the target moved.
					moved = moved || table != "checks"
					if err := tx.Event(run, "INVALIDATED_"+strings.ToUpper(table), t.ID, ""); err != nil {
						return err
					}
				}
			}
			if moved {
				changed = append(changed, t.ID)
			}
		}
		if unattended != nil {
			return nil
		}
		if _, err := tx.Exec(`UPDATE claims SET vouched = 1 WHERE run_id = ? AND pid = 0 AND NOT EXISTS (SELECT 1 FROM leases l
			WHERE l.resource_id = 'task:' || claims.run_id || '/' || claims.task_id AND l.expires_at > ?)`, run, tx.Now.UnixMilli()); err != nil {
			return err
		}
		// Asking to resume is the signal that a blocked task may be tried again.
		if _, err := tx.Exec("UPDATE tasks SET status = 'PENDING' WHERE run_id = ? AND status = 'BLOCKED'", run); err != nil {
			return err
		}
		if err := e.projectLimits(tx, true); err != nil {
			return err
		}
		status, err := runStatus(tx, run)
		if err != nil || status == RunCancelled || status == RunDone {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET parallel = ? WHERE run_id = ?", e.Settings.Parallel, run); err != nil {
			return err
		}
		if err := tx.Event(run, "RUN_RESUMED", run, ""); err != nil {
			return err
		}
		if err := setRunStatus(tx, run, RunActive); err != nil {
			return err
		}
		return settle(tx, run)
	})
	r := e.respond(run, err)
	r.Changed = changed
	return r
}
