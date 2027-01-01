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
// Resource is the lease resource that can resolve it.
type Action struct {
	ID         string `json:"operation_id"`
	Run        string `json:"run_id"`
	Resource   string `json:"resource"`
	Target     string `json:"target"`
	RequestID  string `json:"request_id,omitempty"`
	ExternalID string `json:"external_id,omitempty"`
	State      string `json:"state"`
}

// UnresolvedError is ErrUnresolved naming the action that blocks.
type UnresolvedError struct{ Action Action }

func (e *UnresolvedError) Error() string {
	return ErrUnresolved.Error() + ": " + e.Action.ID + " on " + e.Action.Resource
}

func (e *UnresolvedError) Unwrap() error { return ErrUnresolved }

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
	if !LeaseCovers(l.Resource, a.Run) {
		return errors.New("lease belongs to another run")
	}
	var n int
	if err := tx.QueryRow("SELECT COUNT(*) FROM actions WHERE operation_id = ?", a.ID).Scan(&n); err != nil {
		return err
	} else if n > 0 {
		return ErrRecorded
	}
	if b, found, err := tx.unresolved("resource_id = ?1 OR target = ?2", l.Resource, a.Target); err != nil {
		return err
	} else if found {
		return &UnresolvedError{b}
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
	return tx.unresolved("resource_id = ?1", resource)
}

func (tx *Tx) unresolved(where string, args ...any) (Action, bool, error) {
	var a Action
	err := tx.QueryRow(`SELECT operation_id, run_id, resource_id, target, request_id, external_id, state FROM actions
		WHERE state IN ('INTENT', 'BLOCKED') AND (`+where+`)`, args...).
		Scan(&a.ID, &a.Run, &a.Resource, &a.Target, &a.RequestID, &a.ExternalID, &a.State)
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
