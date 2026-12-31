package budget_test

import (
	"errors"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/state"
)

func TestLimits(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	s, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var l state.Lease
	do := func(fn func(*state.Tx) error) error { return s.Update(fn) }
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	reserve := func(id string, a budget.Amounts) error {
		return do(func(tx *state.Tx) error { return budget.Reserve(tx, l, id, "r", a) })
	}
	settle := func(id string, a budget.Amounts) error {
		return do(func(tx *state.Tx) error { return budget.Settle(tx, l, id, a) })
	}
	usage := func(run, d string, want budget.Usage) {
		t.Helper()
		must(do(func(tx *state.Tx) error {
			u, err := budget.Read(tx, run, d)
			if u != want {
				t.Fatal(run, d, u, want)
			}
			return err
		}))
	}
	must(do(func(tx *state.Tx) (err error) {
		l, err = tx.Acquire("task:r/a", "me", time.Minute)
		return errors.Join(err, tx.AddRun(state.Run{ID: "r"}), budget.SetLimit(tx, "", "cost", 100))
	}))
	if err := reserve("1", budget.Amounts{"cost": 10}); !errors.Is(err, budget.ErrNoLimit) {
		t.Fatal("run without a limit:", err)
	}
	must(do(func(tx *state.Tx) error {
		return errors.Join(budget.SetLimit(tx, "r", "cost", 60), budget.SetLimit(tx, "r", "calls", 5))
	}))
	if err := reserve("1", budget.Amounts{"cost": 10, "calls": 1}); !errors.Is(err, budget.ErrNoLimit) {
		t.Fatal("project without a limit:", err)
	}
	must(do(func(tx *state.Tx) error { return budget.SetLimit(tx, "", "calls", 5) }))
	for _, a := range []budget.Amounts{{"calls": 1}, {"cost": 0, "calls": 1}, {"cost": -5, "calls": 1}} {
		if reserve("1", a) == nil {
			t.Fatal("accepted", a)
		}
	}
	if err := reserve("1", budget.Amounts{"cost": 61, "calls": 1}); !errors.Is(err, budget.ErrExceeded) {
		t.Fatal("run limit:", err)
	}
	must(reserve("1", budget.Amounts{"cost": 40, "calls": 1}))
	if err := reserve("1", budget.Amounts{"cost": 1, "calls": 1}); !errors.Is(err, state.ErrRecorded) {
		t.Fatal(err)
	}
	// The cost was not observed: the whole reservation keeps counting, not 0.
	must(settle("1", budget.Amounts{"calls": 1}))
	usage("", "cost", budget.Usage{Cap: 100, Reserved: 40})
	usage("r", "calls", budget.Usage{Cap: 5, Used: 1})
	if settle("1", budget.Amounts{"calls": 0}) == nil {
		t.Fatal("observed usage was overwritten")
	}
	if settle("1", budget.Amounts{"cost": -1}) == nil {
		t.Fatal("negative usage accepted")
	}
	// Observed above the reservation and the limit: recorded, then nothing more fits.
	must(settle("1", budget.Amounts{"cost": 90}))
	usage("r", "cost", budget.Usage{Cap: 60, Used: 90})
	if err := reserve("2", budget.Amounts{"cost": 1, "calls": 1}); !errors.Is(err, budget.ErrExceeded) {
		t.Fatal(err)
	}
	// A new limit keeps the usage.
	must(do(func(tx *state.Tx) error { return budget.SetLimit(tx, "r", "cost", 95) }))
	usage("r", "cost", budget.Usage{Cap: 95, Used: 90})
}
