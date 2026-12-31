package state

import (
	"database/sql"
	"errors"
)

const (
	ActionIntent      = "INTENT"
	ActionBlocked     = "BLOCKED" // result unknown: never run it again
	ActionDone        = "DONE"
	ActionNotExecuted = "NOT_EXECUTED"
)

var (
	ErrUnresolved = errors.New("resource has an action with an unknown result")
	ErrRecorded   = errors.New("operation is already recorded")
)

// Action is one external call, such as creating or merging a pull request.
type Action struct {
	ID, Run, Target, RequestID, ExternalID, State string
}

// Intend records an external call before it is made. The caller may make the
// call only after this transaction has committed. Target names the external
// object the same way everywhere in the project: an unknown result blocks it
// under every resource.
func (tx *Tx) Intend(l Lease, a Action) error {
	if a.ID == "" || a.Target == "" {
		return errors.New("invalid action")
	}
	if err := tx.Guard(l); err != nil {
		return err
	}
	var n int
	if err := tx.QueryRow("SELECT COUNT(*) FROM actions WHERE operation_id = ?", a.ID).Scan(&n); err != nil {
		return err
	} else if n > 0 {
		return ErrRecorded
	}
	if err := tx.QueryRow("SELECT COUNT(*) FROM actions WHERE (resource_id = ? OR target = ?) AND state IN ('INTENT', 'BLOCKED')",
		l.Resource, a.Target).Scan(&n); err != nil {
		return err
	} else if n > 0 {
		return ErrUnresolved
	}
	if _, err := tx.Exec(`INSERT INTO actions (operation_id, run_id, resource_id, lease_version, target, request_id, state, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, a.ID, a.Run, l.Resource, l.Version, a.Target, a.RequestID, ActionIntent,
		tx.Now.UnixMilli(), tx.Now.UnixMilli()); err != nil {
		return err
	}
	return tx.Event(a.Run, "ACTION_"+ActionIntent, a.ID, l.Owner)
}

// Unresolved returns the action of a resource whose result is not known yet.
func (tx *Tx) Unresolved(resource string) (Action, bool, error) {
	var a Action
	err := tx.QueryRow(`SELECT operation_id, run_id, target, request_id, external_id, state FROM actions
		WHERE resource_id = ? AND state IN ('INTENT', 'BLOCKED')`, resource).
		Scan(&a.ID, &a.Run, &a.Target, &a.RequestID, &a.ExternalID, &a.State)
	if errors.Is(err, sql.ErrNoRows) {
		return a, false, nil
	}
	return a, err == nil, err
}

// Resolve records what the current owner found out: ActionDone and
// ActionNotExecuted after checking the real outcome, ActionBlocked when it
// stays unknown.
func (tx *Tx) Resolve(l Lease, id, state, externalID string) error {
	if state != ActionDone && state != ActionNotExecuted && state != ActionBlocked {
		return errors.New("invalid action state")
	}
	if err := tx.Guard(l); err != nil {
		return err
	}
	a, found, err := tx.Unresolved(l.Resource)
	if err != nil {
		return err
	}
	if !found || a.ID != id {
		return errors.New("no unresolved action with this id on the leased resource")
	}
	if externalID == "" {
		externalID = a.ExternalID
	}
	return tx.setAction(a, state, externalID, l.Owner)
}

func (tx *Tx) setAction(a Action, state, externalID, actor string) error {
	if _, err := tx.Exec("UPDATE actions SET state = ?, external_id = ?, updated_at = ? WHERE operation_id = ?",
		state, externalID, tx.Now.UnixMilli(), a.ID); err != nil {
		return err
	}
	return tx.Event(a.Run, "ACTION_"+state, a.ID, actor)
}
