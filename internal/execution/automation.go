package execution

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/Dobbymin/railcat/internal/state"
)

// UnattendedEnv names the run a registered automation was started for. The
// engine sets it for the command, and the run commands below it work on that run only.
const UnattendedEnv = "RAILCAT_AUTOMATION"

// DefaultTimeout ends the command of an automation.
const DefaultTimeout = time.Hour

// maxStalls is how often a command may start without one more task done. It
// bounds a command that fails before it claims, which no budget would notice.
const maxStalls = 3

// Automation is the permission to continue one run without the user, with one
// fixed command. Nothing in it starts by itself: a scheduler outside calls the engine.
type Automation struct {
	Run     string   `json:"run_id"`
	Dir     string   `json:"dir"`
	Command []string `json:"command"`
	Timeout string   `json:"timeout"`
	Stalls  int      `json:"starts_without_progress"`
	State   string   `json:"state"` // of the run
}

func (e *Engine) root() (string, error) { return filepath.EvalSymlinks(e.Settings.Root) }

// Register replaces an earlier registration of the run and its count of stalls.
func (e *Engine) Register(run string, command []string, timeout time.Duration) Response {
	if len(command) == 0 || timeout < time.Millisecond {
		return e.respond("", refusal("INVALID_REQUEST"))
	}
	dir, err := e.root()
	if err != nil {
		return e.respond("", err)
	}
	// A scheduler has another PATH and working directory.
	file, err := exec.LookPath(command[0])
	if err == nil {
		file, err = filepath.Abs(file)
	}
	if err != nil {
		return e.respond("", refusal("COMMAND_NOT_FOUND"))
	}
	argv, err := json.Marshal(append([]string{file}, command[1:]...))
	if err != nil {
		return e.respond("", err)
	}
	err = e.Store.Update(func(tx *state.Tx) error {
		status, err := runStatus(tx, run)
		if err != nil {
			return err
		}
		if status == RunDone || status == RunCancelled {
			return refusal("RUN_" + status)
		}
		if _, err := tx.Exec("INSERT OR REPLACE INTO automations (run_id, dir, command, timeout) VALUES (?, ?, ?, ?)",
			run, dir, string(argv), timeout.Milliseconds()); err != nil {
			return err
		}
		return tx.Event(run, "AUTOMATION_REGISTERED", run, "")
	})
	if err != nil {
		return e.respond("", err)
	}
	return e.Automations()
}

func (e *Engine) Unregister(run string) Response {
	err := e.Store.Update(func(tx *state.Tx) error {
		res, err := tx.Exec("DELETE FROM automations WHERE run_id = ?", run)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil {
			return err
		} else if n == 0 {
			return refusal("NOT_REGISTERED")
		}
		return tx.Event(run, "AUTOMATION_REMOVED", run, "")
	})
	if err != nil {
		return e.respond("", err)
	}
	return e.Automations()
}

func (e *Engine) Automations() Response {
	r := Response{Status: "OK", Code: "OK"}
	err := e.Store.Update(func(tx *state.Tx) error {
		return query(tx, func(scan func(...any) error) error {
			var a Automation
			var argv string
			var ms int64
			if err := scan(&a.Run, &a.Dir, &argv, &ms, &a.Stalls, &a.State); err != nil {
				return err
			}
			a.Timeout = (time.Duration(ms) * time.Millisecond).String()
			r.Automations = append(r.Automations, a)
			return json.Unmarshal([]byte(argv), &r.Automations[len(r.Automations)-1].Command)
		}, "SELECT a.run_id, a.dir, a.command, a.timeout, a.stalls, r.status FROM automations a JOIN runs r ON r.run_id = a.run_id ORDER BY a.run_id")
	})
	if err != nil {
		return Failure(err)
	}
	return r
}

// occupied refuses a claimed task whose worker may still be at it (task "" is
// every task of the run). An expired lease does not prove that it is gone: a
// session that forgot its heartbeat still edits the files.
func (e *Engine) occupied(run, task string) error {
	type process struct {
		pid   int
		start string
	}
	var workers []process
	err := e.Store.Update(func(tx *state.Tx) error {
		return query(tx, func(scan func(...any) error) error {
			var w process
			err := scan(&w.pid, &w.start)
			workers = append(workers, w)
			return err
		}, `SELECT c.pid, c.pid_start FROM claims c JOIN tasks t ON t.run_id = c.run_id AND t.task_id = c.task_id
			WHERE c.run_id = ?1 AND (?2 = '' OR c.task_id = ?2) AND c.vouched = 0 AND t.status = 'PENDING'
			AND NOT EXISTS (SELECT 1 FROM leases l WHERE l.resource_id = 'task:' || c.run_id || '/' || c.task_id AND l.expires_at > ?3)`, run, task, tx.Now.UnixMilli())
	})
	if err != nil {
		return err
	}
	for _, w := range workers {
		if w.pid == 0 {
			return fmt.Errorf("%w: a claim without --pid expired; the user checks that nobody works on it, then run resume", refusal("WORKER_UNKNOWN"))
		}
		if processStart(w.pid) == w.start {
			return refusal("WORK_IN_PROGRESS")
		}
	}
	return nil
}

// Continue decides whether the registered command of a run may start now, and
// counts the start. It is narrower than Resume: a run that stopped, a blocked
// task and a raised limit wait for the user. The caller holds the run's
// automation lock, so that two schedulers cannot both get a yes.
func (e *Engine) Continue(run string) (r Response, command []string, timeout time.Duration) {
	switch {
	case !e.Settings.Automation:
		return e.respond("", refusal("AUTOMATION_OFF")), nil, 0
	case e.Settings.Mode == "guided":
		return e.respond("", refusal("MODE_GUIDED")), nil, 0
	}
	dir, err := e.root()
	if err != nil {
		return e.respond("", err), nil, 0
	}
	busy := e.occupied(run, "")
	var reason refusal
	if busy != nil && !errors.As(busy, &reason) {
		return e.respond("", busy), nil, 0
	}
	r = e.resume(run, func(tx *state.Tx) error {
		var registered, argv string
		var ms int64
		var stalls, before int
		err := tx.QueryRow("SELECT dir, command, timeout, stalls, done FROM automations WHERE run_id = ?", run).
			Scan(&registered, &argv, &ms, &stalls, &before)
		if errors.Is(err, sql.ErrNoRows) {
			return refusal("NOT_REGISTERED")
		} else if err != nil {
			return err
		}
		if registered != dir {
			return refusal("OTHER_DIRECTORY")
		}
		if status, err := runStatus(tx, run); err != nil {
			return err
		} else if status != RunActive {
			return refusal("RUN_" + status)
		}
		if live, err := liveTaskLeases(tx, run); err != nil {
			return err
		} else if live > 0 {
			return refusal("WORK_IN_PROGRESS")
		} else if busy != nil {
			return busy
		}
		tasks, err := graph(tx, run)
		if err != nil {
			return err
		}
		done, runnable := 0, false
		for _, t := range tasks {
			runnable = runnable || t.Runnable
			if t.Status == state.TaskDone {
				done++
			}
		}
		if !runnable {
			return refusal("NOTHING_RUNNABLE")
		}
		if err := e.projectLimits(tx, false); err != nil {
			return err
		}
		all, err := usage(tx, run)
		if err != nil {
			return err
		}
		for _, b := range all {
			if b.Remaining == 0 {
				return refusal("BUDGET_EXCEEDED")
			}
		}
		if done > before {
			stalls = 0
		}
		if stalls >= maxStalls {
			return refusal("NO_PROGRESS")
		}
		if err := json.Unmarshal([]byte(argv), &command); err != nil {
			return err
		}
		timeout = time.Duration(ms) * time.Millisecond
		if _, err := tx.Exec("UPDATE automations SET stalls = ?, done = ? WHERE run_id = ?", stalls+1, done, run); err != nil {
			return err
		}
		return tx.Event(run, "AUTOMATION_STARTED", run, "")
	})
	if r.Status != "OK" {
		command = nil
	}
	return r, command, timeout
}

// Ended records how the command ended. What it did is in the tasks.
func (e *Engine) Ended(run, reason string) Response {
	err := e.Store.Update(func(tx *state.Tx) error { return tx.Event(run, "AUTOMATION_ENDED", run, reason) })
	r := e.respond(run, err)
	if err == nil && reason != "" {
		r.Status, r.Code, r.Detail = "BLOCKED", "COMMAND_FAILED", reason
	}
	return r
}
