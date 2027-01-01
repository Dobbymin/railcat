package execution

import (
	"encoding/json"
	"errors"
	"slices"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/state"
)

// Response carries everything another runtime needs to take a run over.
type Response struct {
	Status      string          `json:"status"`
	Code        string          `json:"code"`
	Detail      string          `json:"detail,omitempty"`
	RunID       string          `json:"run_id,omitempty"`
	Run         *Run            `json:"run,omitempty"`
	Runs        []Run           `json:"runs,omitempty"`
	Automations []Automation    `json:"automations,omitempty"`
	Failures    []Failed        `json:"failures,omitempty"`
	Omitted     int             `json:"omitted_failures,omitempty"`
	Tasks       []Task          `json:"tasks,omitempty"`
	Runnable    []string        `json:"runnable,omitempty"`
	Changed     []string        `json:"changed,omitempty"` // set by resume: tasks whose target changed
	Parallel    *Parallel       `json:"parallel,omitempty"`
	Budget      []Budget        `json:"budget,omitempty"`
	Actions     []state.Action  `json:"actions,omitempty"`
	Evidence    []Record        `json:"evidence,omitempty"`
	Approvals   []Record        `json:"approvals,omitempty"`
	Lease       *Lease          `json:"lease,omitempty"`
	Model       *Recommendation `json:"model,omitempty"`
	Action      *state.Action   `json:"blocking_action,omitempty"`
	NextAction  string          `json:"next_action,omitempty"`
}

type Run struct {
	ID          string       `json:"run_id"`
	Goal        string       `json:"goal"`
	Criteria    []string     `json:"criteria"`
	Mode        string       `json:"mode"`
	Workflow    string       `json:"workflow,omitempty"`
	State       string       `json:"state"`
	BaseCommit  string       `json:"base_commit,omitempty"`
	Long        bool         `json:"long"`
	Interrupted bool         `json:"interrupted,omitempty"`
	Integration *Integration `json:"integration,omitempty"`
}

type Task struct {
	ID         string   `json:"id"`
	Playbook   string   `json:"playbook"`
	Role       string   `json:"role"`
	Difficulty string   `json:"difficulty"`
	Status     string   `json:"status"`
	DependsOn  []string `json:"depends_on,omitempty"`
	Worktree   string   `json:"worktree"`
	Result     string   `json:"result,omitempty"`
	LeasedBy   string   `json:"leased_by,omitempty"`
	ExpiresAt  int64    `json:"lease_expires_unix_ms,omitempty"`
	Held       bool     `json:"held,omitempty"` // an action with an unknown result
	Runnable   bool     `json:"runnable,omitempty"`

	ready        bool // every prerequisite is done
	inputVersion string
}

type Budget struct {
	Scope     string `json:"scope"`
	Dimension string `json:"dimension"`
	Cap       int64  `json:"cap"`
	Used      int64  `json:"used"`
	Reserved  int64  `json:"reserved"`
	Remaining int64  `json:"remaining"`
}

// Record is evidence or an approval. It grants nothing.
type Record struct {
	Task    string `json:"task"`
	Version string `json:"target_version"`
	Detail  string `json:"detail,omitempty"`
	Kind    string `json:"kind,omitempty"` // "statement": a finish text, never a passed check
	Valid   bool   `json:"valid"`
}

type Lease struct {
	Task    string `json:"task"`
	Owner   string `json:"owner"`
	Version int64  `json:"version"`
}

func query(tx *state.Tx, scan func(func(...any) error) error, q string, args ...any) error {
	rows, err := tx.Query(q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows.Scan); err != nil {
			return err
		}
	}
	return rows.Err()
}

// graph reads the tasks of a run. A pending task below a failed one shows as
// BLOCKED without being stored, so only descendants of a failure stop.
func graph(tx *state.Tx, run string) ([]Task, error) {
	stored, err := tx.Tasks(run)
	if err != nil {
		return nil, err
	}
	before := map[string][]string{}
	if err := query(tx, func(scan func(...any) error) error {
		var task, prerequisite string
		err := scan(&task, &prerequisite)
		before[task] = append(before[task], prerequisite)
		return err
	}, "SELECT task_id, prerequisite_id FROM dependencies WHERE run_id = ? ORDER BY prerequisite_id", run); err != nil {
		return nil, err
	}
	status := map[string]string{}
	for _, t := range stored {
		status[t.ID] = t.Status
	}
	seen := map[string]bool{}
	var failedAbove func(string) bool
	failedAbove = func(id string) bool {
		if v, ok := seen[id]; ok {
			return v
		}
		v := slices.ContainsFunc(before[id], func(p string) bool { return status[p] == state.TaskFailed || failedAbove(p) })
		seen[id] = v
		return v
	}
	var tasks []Task
	for _, s := range stored {
		t := Task{ID: s.ID, Playbook: s.Playbook, Role: s.Role, Difficulty: s.Difficulty, Status: s.Status,
			DependsOn: before[s.ID], Worktree: s.Worktree, Result: s.Result, inputVersion: s.InputVersion}
		if t.Status == state.TaskPending && failedAbove(t.ID) {
			t.Status = state.TaskBlocked
		}
		resource := state.TaskResource(run, t.ID)
		if err := query(tx, func(scan func(...any) error) error { return scan(&t.LeasedBy, &t.ExpiresAt) },
			"SELECT owner, expires_at FROM leases WHERE resource_id = ? AND expires_at > ?", resource, tx.Now.UnixMilli()); err != nil {
			return nil, err
		}
		if _, t.Held, err = tx.Unresolved(resource); err != nil {
			return nil, err
		}
		t.ready = !slices.ContainsFunc(t.DependsOn, func(p string) bool { return status[p] != state.TaskDone })
		t.Runnable = t.Status == state.TaskPending && t.ready && t.LeasedBy == "" && !t.Held
		tasks = append(tasks, t)
	}
	return tasks, nil
}

func readRun(tx *state.Tx, id string) (Run, error) {
	r := Run{ID: id}
	var criteria string
	if err := tx.QueryRow("SELECT goal, criteria, mode, status, base_commit, long FROM runs WHERE run_id = ?", id).
		Scan(&r.Goal, &criteria, &r.Mode, &r.State, &r.BaseCommit, &r.Long); err != nil {
		return r, err
	}
	if json.Unmarshal([]byte(criteria), &r.Criteria) != nil {
		r.Criteria = []string{criteria}
	}
	// Interrupted: claimed work that nobody holds any more. Only reported.
	if r.State == RunActive {
		live, err := liveTaskLeases(tx, id)
		if err != nil {
			return r, err
		}
		var claimed int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM claims c JOIN tasks t ON t.run_id = c.run_id AND t.task_id = c.task_id
			WHERE c.run_id = ? AND t.status = 'PENDING'`, id).Scan(&claimed); err != nil {
			return r, err
		}
		r.Interrupted = live == 0 && claimed > 0
	}
	return r, nil
}

func (e *Engine) snapshot(tx *state.Tx, id string, r *Response) error {
	run, err := readRun(tx, id)
	if err != nil {
		return err
	}
	run.Workflow = e.Settings.Workflow
	if run.Integration, err = readIntegration(tx, id); err != nil {
		return err
	}
	r.RunID, r.Run = id, &run
	p, _, err := e.parallel(tx, id)
	if err != nil {
		return err
	}
	r.Parallel = &p
	if r.Tasks, err = graph(tx, id); err != nil {
		return err
	}
	for i := range r.Tasks {
		t := &r.Tasks[i]
		t.Runnable = t.Runnable && run.State == RunActive
		if t.Runnable {
			r.Runnable = append(r.Runnable, t.ID)
		}
	}
	if r.Budget, err = usage(tx, id); err != nil {
		return err
	}
	if err := query(tx, func(scan func(...any) error) error {
		var a state.Action
		err := scan(&a.ID, &a.Run, &a.Resource, &a.Target, &a.RequestID, &a.ExternalID, &a.State)
		r.Actions = append(r.Actions, a)
		return err
	}, `SELECT operation_id, run_id, resource_id, target, request_id, external_id, state FROM actions
		WHERE run_id = ? ORDER BY created_at, operation_id`, id); err != nil {
		return err
	}
	records := func(into *[]Record, q string) error {
		return query(tx, func(scan func(...any) error) error {
			var v Record
			err := scan(&v.Task, &v.Version, &v.Detail, &v.Valid)
			*into = append(*into, v)
			return err
		}, q, id)
	}
	if err := records(&r.Evidence, "SELECT task_id, target_version, result, invalidated = 0 FROM evidence WHERE run_id = ? ORDER BY rowid"); err != nil {
		return err
	}
	for i := range r.Evidence {
		r.Evidence[i].Kind = "statement"
	}
	return records(&r.Approvals, "SELECT task_id, target_version, action || ' ' || target, invalidated = 0 FROM approvals WHERE run_id = ? ORDER BY rowid")
}

var nextActions = map[string]string{
	RunActive:    "claim a runnable task, or wait for the leased ones",
	RunDone:      "all tasks finished; the success criteria are not verified by this engine",
	RunExhausted: "budget is used up or too small for the next task; resume to claim with a smaller amount",
	RunBlocked:   "check held tasks (claim to recover) or blocked tasks, then resume",
	RunFailed:    "a task failed; only its descendants are blocked",
	RunCancelled: "the run is cancelled",
}

var codes = []struct {
	err  error
	code string
}{
	{state.ErrHeld, "LEASE_HELD"},
	{state.ErrStale, "STALE_LEASE"},
	{state.ErrUnresolved, "UNRESOLVED_ACTION"},
	{state.ErrRecorded, "OPERATION_RECORDED"},
	{state.ErrCycle, "DEPENDENCY_CYCLE"},
	{budget.ErrExceeded, "BUDGET_EXCEEDED"},
	{budget.ErrNoLimit, "NO_BUDGET_LIMIT"},
}

// Failure turns an error into a response without a run.
func Failure(err error) Response {
	r := Response{Status: "BLOCKED", Code: "ENGINE_ERROR", Detail: err.Error()}
	var reason refusal
	if errors.As(err, &reason) {
		r.Code = string(reason)
	}
	for _, c := range codes {
		if errors.Is(err, c.err) {
			r.Code = c.code
		}
	}
	var blocked *state.UnresolvedError
	if errors.As(err, &blocked) {
		r.Action = &blocked.Action
	}
	return r
}

// respond reports the outcome together with the current state of the run.
func (e *Engine) respond(run string, err error) Response {
	r := Response{Status: "OK", Code: "OK"}
	if err != nil {
		r = Failure(err)
	}
	if run == "" {
		return r
	}
	read := e.Store.Update(func(tx *state.Tx) error { return e.snapshot(tx, run, &r) })
	if read != nil {
		if err == nil {
			return Failure(read)
		}
		return r
	}
	if err == nil && (r.Run.State == RunExhausted || r.Run.State == RunBlocked || r.Run.State == RunFailed) {
		r.Code = "RUN_" + r.Run.State
	}
	r.NextAction = nextActions[r.Run.State]
	return r
}

// Status reports one run, or with no id the unfinished runs of the project.
func (e *Engine) Status(run string) Response {
	if run != "" {
		err := e.Store.Update(func(tx *state.Tx) error { _, err := runStatus(tx, run); return err })
		if err != nil {
			return e.respond("", err)
		}
		return e.respond(run, nil)
	}
	r := Response{Status: "OK", Code: "OK"}
	err := e.Store.Update(func(tx *state.Tx) error {
		var ids []string
		if err := query(tx, func(scan func(...any) error) error {
			var id string
			err := scan(&id)
			ids = append(ids, id)
			return err
		}, "SELECT run_id FROM runs WHERE status NOT IN ('DONE', 'CANCELLED') ORDER BY run_id"); err != nil {
			return err
		}
		for _, id := range ids {
			v, err := readRun(tx, id)
			if err != nil {
				return err
			}
			r.Runs = append(r.Runs, v)
		}
		return nil
	})
	if err != nil {
		return Failure(err)
	}
	if len(r.Runs) > 0 {
		r.NextAction = "resume a run only when the user chooses to"
	}
	return r
}
