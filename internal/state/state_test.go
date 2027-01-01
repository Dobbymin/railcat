package state_test

import (
	"errors"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/state"
)

func TestLeaseAndActions(t *testing.T) {
	s := open(t, repo(t))
	var a, b state.Lease
	update(t, s, func(tx *state.Tx) (err error) {
		a, err = tx.Acquire("deploy:prod", "a", time.Minute)
		return errors.Join(err, tx.AddRun(state.Run{ID: "r"}), tx.Renew(a, time.Minute))
	})
	if err := s.Update(func(tx *state.Tx) error { _, e := tx.Acquire("deploy:prod", "a", time.Minute); return e }); !errors.Is(err, state.ErrHeld) {
		t.Fatal(err)
	}
	// Lost response: the owner gives up the lease without a result.
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.Intend(a, state.Action{ID: "d1", Run: "r", Target: "prod"}), tx.Release(a))
	})
	update(t, s, func(tx *state.Tx) (err error) { b, err = tx.Acquire("deploy:prod", "b", time.Minute); return })
	if b.Version != a.Version+1 {
		t.Fatal("version restarted", a, b)
	}
	if err := s.Update(func(tx *state.Tx) error { return tx.Release(a) }); !errors.Is(err, state.ErrStale) {
		t.Fatal(err)
	}
	// A lease on another resource cannot touch this action.
	if err := s.Update(func(tx *state.Tx) error {
		l, e := tx.Acquire("pr:1", "b", time.Minute)
		if e != nil {
			return e
		}
		return tx.Resolve(l, "d1", state.ActionDone, "")
	}); err == nil {
		t.Fatal("resolved another resource's action")
	}
	update(t, s, func(tx *state.Tx) error { return tx.Resolve(b, "d1", state.ActionBlocked, "") })
	if err := s.Update(func(tx *state.Tx) error { return tx.Intend(b, state.Action{ID: "d2", Run: "r", Target: "prod"}) }); !errors.Is(err, state.ErrUnresolved) {
		t.Fatal(err)
	}
	// Confirmed as not executed, it may be tried again as a new operation.
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.Resolve(b, "d1", state.ActionNotExecuted, ""), tx.Intend(b, state.Action{ID: "d2", Run: "r", Target: "prod"}))
	})
}

func TestTaskGraph(t *testing.T) {
	s := open(t, repo(t))
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.AddRun(state.Run{ID: "r"}), tx.AddRun(state.Run{ID: "other"}),
			tx.AddTask("r", state.Task{ID: "a"}), tx.AddTask("r", state.Task{ID: "b"}), tx.AddTask("r", state.Task{ID: "c"}),
			tx.AddTask("other", state.Task{ID: "x"}),
			tx.AddDependency("r", "b", "a"), tx.AddDependency("r", "c", "b"))
	})
	for _, d := range [][2]string{{"a", "a"}, {"a", "b"}, {"a", "c"}} {
		if err := s.Update(func(tx *state.Tx) error { return tx.AddDependency("r", d[0], d[1]) }); !errors.Is(err, state.ErrCycle) {
			t.Fatal(d, err)
		}
	}
	for _, p := range []string{"x", "missing"} { // another run, unknown task
		if s.Update(func(tx *state.Tx) error { return tx.AddDependency("r", "a", p) }) == nil {
			t.Fatal("accepted prerequisite", p)
		}
	}
	finish := func(task, lease, status string) error {
		return s.Update(func(tx *state.Tx) error {
			l, err := tx.Acquire(state.TaskResource("r", lease), "me", time.Minute)
			if err != nil {
				return err
			}
			return errors.Join(tx.FinishTask(l, "r", task, status, ""), tx.Release(l))
		})
	}
	if finish("b", "b", state.TaskDone) == nil {
		t.Fatal("done before its prerequisite")
	}
	if finish("a", "b", state.TaskDone) == nil {
		t.Fatal("result written under another task's lease")
	}
	if err := errors.Join(finish("a", "a", state.TaskDone), finish("b", "b", state.TaskDone)); err != nil {
		t.Fatal(err)
	}
	if finish("a", "a", state.TaskFailed) == nil {
		t.Fatal("a done task changed")
	}
	// A finished task cannot start waiting.
	if err := s.Update(func(tx *state.Tx) error { return tx.AddDependency("r", "a", "c") }); !errors.Is(err, state.ErrCycle) {
		t.Fatal(err)
	}
	update(t, s, func(tx *state.Tx) error { return tx.AddTask("r", state.Task{ID: "d"}) })
	if err := s.Update(func(tx *state.Tx) error { return tx.AddDependency("r", "a", "d") }); !errors.Is(err, state.ErrDone) {
		t.Fatal("prerequisite added to a done task:", err)
	}
	update(t, s, func(tx *state.Tx) error {
		tasks, err := tx.Tasks("r")
		if err != nil || len(tasks) != 4 || tasks[0].Status != state.TaskDone || tasks[2].Status != state.TaskPending {
			t.Fatal(tasks, err)
		}
		return nil
	})
}

// A task lease records nothing for another run, and a blocked target names the
// resource that can resolve it.
func TestActionAndReservationStayInTheirRun(t *testing.T) {
	s := open(t, repo(t))
	var a, b state.Lease
	update(t, s, func(tx *state.Tx) (err error) {
		for _, r := range []string{"r1", "r2"} {
			err = errors.Join(err, tx.AddRun(state.Run{ID: r}), budget.SetLimit(tx, r, "calls", 5))
		}
		err = errors.Join(err, budget.SetLimit(tx, "", "calls", 5))
		var e1, e2 error
		a, e1 = tx.Acquire(state.TaskResource("r1", "a"), "me", time.Minute)
		b, e2 = tx.Acquire(state.TaskResource("r2", "b"), "me", time.Minute)
		return errors.Join(err, e1, e2)
	})
	if s.Update(func(tx *state.Tx) error { return tx.Intend(a, state.Action{ID: "x", Run: "r2", Target: "t"}) }) == nil {
		t.Fatal("action recorded for another run")
	}
	if s.Update(func(tx *state.Tx) error { return budget.Reserve(tx, a, "x", "r2", budget.Amounts{"calls": 1}) }) == nil {
		t.Fatal("budget reserved for another run")
	}
	update(t, s, func(tx *state.Tx) error { return tx.Intend(a, state.Action{ID: "d1", Run: "r1", Target: "prod"}) })
	err := s.Update(func(tx *state.Tx) error { return tx.Intend(b, state.Action{ID: "d2", Run: "r2", Target: "prod"}) })
	var blocked *state.UnresolvedError
	if !errors.As(err, &blocked) || !errors.Is(err, state.ErrUnresolved) || blocked.Action.Resource != a.Resource || blocked.Action.ID != "d1" {
		t.Fatal(err)
	}
}
