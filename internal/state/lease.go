package state

import (
	"database/sql"
	"errors"
	"time"
)

var (
	ErrHeld  = errors.New("resource is leased")
	ErrStale = errors.New("lease is expired or no longer owned")
)

// Lease is the right to work on one project-wide resource, such as a task, a
// pull request or a deploy environment. Version only increases, so a lease of
// an earlier owner never matches again.
type Lease struct {
	Resource, Owner string
	Version         int64
}

// Acquire takes a free or expired resource. An unfinished action left there has
// an unknown result and becomes BLOCKED.
func (tx *Tx) Acquire(resource, owner string, ttl time.Duration) (Lease, error) {
	l := Lease{Resource: resource, Owner: owner}
	if resource == "" || owner == "" || ttl < time.Millisecond {
		return l, errors.New("invalid lease request")
	}
	var expires int64
	err := tx.QueryRow("SELECT version, expires_at FROM leases WHERE resource_id = ?", resource).Scan(&l.Version, &expires)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return l, err
	}
	if expires > tx.Now.UnixMilli() {
		return Lease{}, ErrHeld
	}
	l.Version++
	if _, err := tx.Exec(`INSERT INTO leases VALUES (?, ?, ?, ?, ?) ON CONFLICT (resource_id) DO UPDATE SET
		owner = excluded.owner, version = excluded.version, expires_at = excluded.expires_at, heartbeat_at = excluded.heartbeat_at`,
		resource, owner, l.Version, tx.Now.Add(ttl).UnixMilli(), tx.Now.UnixMilli()); err != nil {
		return l, err
	}
	if a, found, err := tx.Unresolved(resource); err != nil {
		return l, err
	} else if found && a.State == ActionIntent {
		if err := tx.setAction(a, ActionBlocked, a.ExternalID, owner); err != nil {
			return l, err
		}
	}
	return l, tx.Event("", "LEASE_ACQUIRED", resource, owner)
}

// Guard accepts only the current owner and version of an unexpired lease. Call
// it in the same transaction as the write it protects.
func (tx *Tx) Guard(l Lease) error {
	var n int
	err := tx.QueryRow("SELECT COUNT(*) FROM leases WHERE resource_id = ? AND owner = ? AND version = ? AND expires_at > ?",
		l.Resource, l.Owner, l.Version, tx.Now.UnixMilli()).Scan(&n)
	if err == nil && n != 1 {
		err = ErrStale
	}
	return err
}

// Renew is the heartbeat.
func (tx *Tx) Renew(l Lease, ttl time.Duration) error {
	if ttl < time.Millisecond {
		return errors.New("invalid lease request")
	}
	if err := tx.Guard(l); err != nil {
		return err
	}
	_, err := tx.Exec("UPDATE leases SET expires_at = ?, heartbeat_at = ? WHERE resource_id = ?",
		tx.Now.Add(ttl).UnixMilli(), tx.Now.UnixMilli(), l.Resource)
	return err
}

// Release expires the lease and keeps its row, so the version never restarts.
func (tx *Tx) Release(l Lease) error {
	if err := tx.Guard(l); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE leases SET expires_at = 0 WHERE resource_id = ?", l.Resource); err != nil {
		return err
	}
	return tx.Event("", "LEASE_RELEASED", l.Resource, l.Owner)
}
