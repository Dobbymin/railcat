// Package budget checks project and run limits against reserved and used
// amounts. Usage is summed from reservations, so resuming never resets it.
package budget

import (
	"database/sql"
	"errors"
	"fmt"

	"github.com/Dobbymin/railcat/internal/state"
)

var (
	ErrExceeded = errors.New("budget exceeded")
	ErrNoLimit  = errors.New("no budget limit")
)

// Amounts are integers per dimension, such as calls, seconds or micro-USD.
type Amounts map[string]int64

// Usage of one dimension in the project (run "") or in a run. Reserved is work
// whose actual use has not been observed.
type Usage struct {
	Cap, Used, Reserved int64
}

func scope(run string) string {
	if run == "" {
		return "project"
	}
	return "run"
}

// SetLimit sets the limit of the project (run "") or of a run.
func SetLimit(tx *state.Tx, run, dimension string, limit int64) error {
	if dimension == "" || limit < 0 {
		return errors.New("invalid budget limit")
	}
	if _, err := tx.Exec(`INSERT INTO budgets VALUES (?, ?, ?, ?)
		ON CONFLICT (scope, scope_id, dimension) DO UPDATE SET cap = excluded.cap`, scope(run), run, dimension, limit); err != nil {
		return err
	}
	return tx.Event(run, "BUDGET_LIMIT", fmt.Sprintf("%s=%d", dimension, limit), "")
}

func Read(tx *state.Tx, run, dimension string) (Usage, error) {
	var u Usage
	err := tx.QueryRow("SELECT cap FROM budgets WHERE scope = ? AND scope_id = ? AND dimension = ?", scope(run), run, dimension).Scan(&u.Cap)
	if errors.Is(err, sql.ErrNoRows) {
		return u, fmt.Errorf("%w for %s %s", ErrNoLimit, scope(run), dimension)
	} else if err != nil {
		return u, err
	}
	err = tx.QueryRow(`SELECT COALESCE(SUM(used), 0), COALESCE(SUM(CASE WHEN used IS NULL THEN reserved END), 0)
		FROM reservations WHERE dimension = ?1 AND (?2 = '' OR run_id = ?2)`, dimension, run).Scan(&u.Used, &u.Reserved)
	return u, err
}

// Reserve holds budget for work about to start, under the lease of that work.
// Every limited dimension needs a positive upper bound that fits both the
// project and the run limit: an unstated cost is not a free one.
func Reserve(tx *state.Tx, l state.Lease, id, run string, amounts Amounts) error {
	if id == "" || run == "" || len(amounts) == 0 {
		return errors.New("invalid reservation")
	}
	if err := tx.Guard(l); err != nil {
		return err
	}
	if !state.LeaseCovers(l.Resource, run) {
		return errors.New("lease belongs to another run")
	}
	var n int
	if err := tx.QueryRow("SELECT COUNT(*) FROM reservations WHERE reservation_id = ?", id).Scan(&n); err != nil {
		return err
	} else if n > 0 {
		return state.ErrRecorded
	}
	rows, err := tx.Query("SELECT DISTINCT dimension FROM budgets WHERE (scope = 'project' AND scope_id = '') OR (scope = 'run' AND scope_id = ?)", run)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var d string
		if err := rows.Scan(&d); err != nil {
			return err
		}
		if _, ok := amounts[d]; !ok {
			return fmt.Errorf("reservation has no amount for limited dimension %s", d)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for d, amount := range amounts {
		if amount <= 0 {
			return fmt.Errorf("reservation amount for %s must be positive", d)
		}
		for _, r := range []string{"", run} {
			u, err := Read(tx, r, d)
			if err != nil {
				return err
			}
			if amount > u.Cap-u.Used-u.Reserved {
				return fmt.Errorf("%w: %s %s", ErrExceeded, scope(r), d)
			}
		}
	}
	for d, amount := range amounts {
		if _, err := tx.Exec("INSERT INTO reservations (reservation_id, dimension, run_id, resource_id, reserved) VALUES (?, ?, ?, ?, ?)",
			id, d, run, l.Resource, amount); err != nil {
			return err
		}
	}
	return tx.Event(run, "BUDGET_RESERVED", id, l.Owner)
}

// Settle records observed use, even above the reservation. A dimension left out
// was not observed and keeps counting at its reserved amount; it can be settled
// later. Observed use is never overwritten. After a takeover the new owner of
// the same resource settles.
func Settle(tx *state.Tx, l state.Lease, id string, used Amounts) error {
	if err := tx.Guard(l); err != nil {
		return err
	}
	var run string
	if err := tx.QueryRow("SELECT run_id FROM reservations WHERE reservation_id = ? AND resource_id = ? LIMIT 1", id, l.Resource).Scan(&run); err != nil {
		return fmt.Errorf("no reservation %s on the leased resource: %w", id, err)
	}
	for d, amount := range used {
		if amount < 0 {
			return errors.New("invalid usage")
		}
		res, err := tx.Exec("UPDATE reservations SET used = ? WHERE reservation_id = ? AND dimension = ? AND used IS NULL", amount, id, d)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil {
			return err
		} else if n != 1 {
			return fmt.Errorf("%s of %s is not an open reservation", d, id)
		}
	}
	return tx.Event(run, "BUDGET_SETTLED", id, l.Owner)
}
