package execution

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/Dobbymin/railcat/internal/state"
)

// processStart identifies a living process by its start time, so a reused PID
// does not match. It is "" for a missing or zombie process, or on any error.
func processStart(pid int) string {
	cmd := exec.Command("ps", "-o", "stat=", "-o", "lstart=", "-p", strconv.Itoa(pid))
	cmd.Env = append(os.Environ(), "LC_ALL=C", "TZ=UTC")
	out, err := cmd.Output()
	fields := strings.Fields(string(out))
	if pid <= 0 || err != nil || len(fields) < 2 || strings.HasPrefix(fields[0], "Z") {
		return ""
	}
	return strings.Join(fields[1:], " ")
}

type worker struct {
	lease state.Lease
	ttl   time.Duration
	pid   int
	start string
}

// Supervise heartbeats the task leases of one long run, only for workers whose
// process is confirmed alive. It runs in the foreground, one per run, and ends
// when the run stops or no worker has been alive for one TTL. It never claims a
// task or takes an expired lease back.
func (e *Engine) Supervise(run string, ttl time.Duration) Response {
	resource := "supervisor:" + run
	var own state.Lease
	err := e.Store.Update(func(tx *state.Tx) error {
		status, err := runStatus(tx, run)
		if err != nil {
			return err
		}
		var long bool
		if err := tx.QueryRow("SELECT long FROM runs WHERE run_id = ?", run).Scan(&long); err != nil {
			return err
		}
		switch {
		case !long:
			return refusal("NOT_LONG_RUN")
		case status != RunActive:
			return refusal("RUN_" + status)
		}
		own, err = tx.Acquire(resource, fmt.Sprintf("supervisor-%d", os.Getpid()), ttl)
		if errors.Is(err, state.ErrHeld) {
			return refusal("SUPERVISOR_RUNNING")
		}
		return err
	})
	if err != nil {
		return e.respond(run, err)
	}
	reason, seen := "", time.Now()
	for reason == "" {
		var workers []worker
		wait := ttl
		err := e.Store.Update(func(tx *state.Tx) error {
			if err := tx.Renew(own, ttl); err != nil {
				return err
			}
			status, err := runStatus(tx, run)
			if err != nil {
				return err
			}
			if status != RunActive {
				reason = "RUN_" + status
				return nil
			}
			return query(tx, func(scan func(...any) error) error {
				var w worker
				var task string
				var ms int64
				err := scan(&task, &w.lease.Owner, &w.lease.Version, &ms, &w.pid, &w.start)
				w.lease.Resource, w.ttl = state.TaskResource(run, task), time.Duration(ms)*time.Millisecond
				workers = append(workers, w)
				return err
			}, `SELECT c.task_id, c.owner, c.version, c.ttl, c.pid, c.pid_start FROM claims c JOIN leases l
				ON l.resource_id = 'task:' || c.run_id || '/' || c.task_id AND l.owner = c.owner AND l.version = c.version
				WHERE c.run_id = ? AND c.pid <> 0 AND l.expires_at > ?`, run, tx.Now.UnixMilli())
		})
		if err != nil {
			return e.respond(run, err)
		}
		if reason != "" {
			break
		}
		for _, w := range workers {
			wait = min(wait, w.ttl)
			if processStart(w.pid) != w.start {
				continue // its lease runs out
			}
			err := e.Store.Update(func(tx *state.Tx) error { return tx.Renew(w.lease, w.ttl) })
			if err == nil {
				seen = time.Now()
			} else if !errors.Is(err, state.ErrStale) {
				return e.respond(run, err)
			}
		}
		if time.Since(seen) > ttl {
			reason = "IDLE"
			break
		}
		time.Sleep(min(wait/3, time.Second)) // a new claim may have a short TTL
	}
	err = e.Store.Update(func(tx *state.Tx) error { return tx.Release(own) })
	r := e.respond(run, err)
	if err == nil {
		r.Code = reason
	}
	return r
}
