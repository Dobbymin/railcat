package state

import (
	"errors"
	"strings"
)

const (
	TaskPending = "PENDING"
	TaskDone    = "DONE"
	TaskFailed  = "FAILED"
	TaskBlocked = "BLOCKED"
)

var (
	ErrCycle = errors.New("dependency cycle")
	ErrDone  = errors.New("task is already done")
)

type Run struct {
	ID, Goal, Criteria, Mode, BaseCommit string
}

type Task struct {
	ID, Playbook, Status, Worktree, InputVersion, Result string
	Role, Difficulty                                     string // empty means worker, medium
}

// TaskResource is the lease resource of a task.
func TaskResource(run, task string) string { return "task:" + run + "/" + task }

// "/" separates the two parts of a task resource.
func validID(id string) bool { return id != "" && !strings.Contains(id, "/") }

// LeaseCovers reports whether a lease on resource may record work for run: a
// task lease belongs to one run, other resources are project-wide.
func LeaseCovers(resource, run string) bool {
	rest, isTask := strings.CutPrefix(resource, "task:")
	owner, _, _ := strings.Cut(rest, "/")
	return !isTask || owner == run
}

func (tx *Tx) AddRun(r Run) error {
	if !validID(r.ID) {
		return errors.New("invalid run id")
	}
	if _, err := tx.Exec("INSERT INTO runs (run_id, goal, criteria, mode, base_commit) VALUES (?, ?, ?, ?, ?)",
		r.ID, r.Goal, r.Criteria, r.Mode, r.BaseCommit); err != nil {
		return err
	}
	return tx.Event(r.ID, "RUN_ADDED", r.ID, "")
}

func (tx *Tx) AddTask(run string, t Task) error {
	if !validID(t.ID) {
		return errors.New("invalid task id")
	}
	if _, err := tx.Exec(`INSERT INTO tasks (run_id, task_id, playbook, worktree, input_version, role, difficulty)
		VALUES (?, ?, ?, ?, ?, COALESCE(NULLIF(?, ''), 'worker'), COALESCE(NULLIF(?, ''), 'medium'))`,
		run, t.ID, t.Playbook, t.Worktree, t.InputVersion, t.Role, t.Difficulty); err != nil {
		return err
	}
	return tx.Event(run, "TASK_ADDED", t.ID, "")
}

// AddDependency makes task wait for prerequisite, both in the same run.
func (tx *Tx) AddDependency(run, task, prerequisite string) error {
	var cycle bool
	if err := tx.QueryRow(`WITH RECURSIVE before(id) AS (
			SELECT ? UNION SELECT d.prerequisite_id FROM dependencies d JOIN before ON d.task_id = before.id WHERE d.run_id = ?
		) SELECT EXISTS (SELECT 1 FROM before WHERE id = ?)`, prerequisite, run, task).Scan(&cycle); err != nil {
		return err
	}
	if cycle {
		return ErrCycle
	}
	var done bool
	if err := tx.QueryRow("SELECT EXISTS (SELECT 1 FROM tasks WHERE run_id = ? AND task_id = ? AND status = 'DONE')", run, task).Scan(&done); err != nil {
		return err
	}
	if done {
		return ErrDone // it finished without waiting for this prerequisite
	}
	_, err := tx.Exec("INSERT INTO dependencies VALUES (?, ?, ?)", run, task, prerequisite)
	return err
}

func (tx *Tx) Tasks(run string) ([]Task, error) {
	rows, err := tx.Query("SELECT task_id, playbook, status, worktree, input_version, result, role, difficulty FROM tasks WHERE run_id = ? ORDER BY task_id", run)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var tasks []Task
	for rows.Next() {
		var t Task
		if err := rows.Scan(&t.ID, &t.Playbook, &t.Status, &t.Worktree, &t.InputVersion, &t.Result, &t.Role, &t.Difficulty); err != nil {
			return nil, err
		}
		tasks = append(tasks, t)
	}
	return tasks, rows.Err()
}

// FinishTask writes a result under the task's own lease. A DONE task never
// changes, and a task is DONE only after its prerequisites are and no action
// under its lease has an unknown result.
func (tx *Tx) FinishTask(l Lease, run, task, status, result string) error {
	if l.Resource != TaskResource(run, task) || (status != TaskDone && status != TaskFailed && status != TaskBlocked) {
		return errors.New("invalid task result")
	}
	if err := tx.Guard(l); err != nil {
		return err
	}
	if status == TaskDone {
		if _, found, err := tx.Unresolved(l.Resource); err != nil {
			return err
		} else if found {
			return ErrUnresolved
		}
	}
	res, err := tx.Exec(`UPDATE tasks SET status = ?1, result = ?2 WHERE run_id = ?3 AND task_id = ?4 AND status <> 'DONE'
		AND (?1 <> 'DONE' OR NOT EXISTS (SELECT 1 FROM dependencies d JOIN tasks p ON p.run_id = d.run_id AND p.task_id = d.prerequisite_id
			WHERE d.run_id = ?3 AND d.task_id = ?4 AND p.status <> 'DONE'))`, status, result, run, task)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return errors.New("task is missing, already done, or waiting for a prerequisite")
	}
	return tx.Event(run, "TASK_"+status, task, l.Owner)
}
