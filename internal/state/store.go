// Package state keeps one project's runs, task graph, leases and external
// actions in a SQLite database shared by its worktrees and runtimes.
package state

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	_ "modernc.org/sqlite"
)

// ErrAmbiguousProject means the project UUID is registered to another directory
// and this one cannot be proven to be a move of it.
var ErrAmbiguousProject = errors.New("project id belongs to another directory: move the project back, or delete its project-id file to start a new project")

const schemaVersion = 6

// schema is version 1. It is frozen: later changes are migrations.
const schema = `
CREATE TABLE project (one INTEGER PRIMARY KEY CHECK (one = 1), id_dir TEXT NOT NULL, dev INTEGER NOT NULL, ino INTEGER NOT NULL);
CREATE TABLE runs (run_id TEXT PRIMARY KEY, goal TEXT NOT NULL, criteria TEXT NOT NULL, mode TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'ACTIVE', base_commit TEXT NOT NULL, checkpoint TEXT NOT NULL DEFAULT '');
CREATE TABLE tasks (run_id TEXT NOT NULL REFERENCES runs, task_id TEXT NOT NULL, playbook TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'PENDING', worktree TEXT NOT NULL, input_version TEXT NOT NULL, result TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (run_id, task_id));
CREATE TABLE dependencies (run_id TEXT NOT NULL, task_id TEXT NOT NULL, prerequisite_id TEXT NOT NULL,
	PRIMARY KEY (run_id, task_id, prerequisite_id), CHECK (task_id <> prerequisite_id),
	FOREIGN KEY (run_id, task_id) REFERENCES tasks, FOREIGN KEY (run_id, prerequisite_id) REFERENCES tasks);
CREATE TABLE leases (resource_id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL,
	expires_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL);
CREATE TABLE actions (operation_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs, resource_id TEXT NOT NULL,
	lease_version INTEGER NOT NULL, target TEXT NOT NULL, request_id TEXT NOT NULL, external_id TEXT NOT NULL DEFAULT '',
	state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX one_unresolved_action ON actions (resource_id) WHERE state IN ('INTENT', 'BLOCKED');
CREATE TABLE budgets (scope TEXT NOT NULL CHECK (scope IN ('project', 'run')), scope_id TEXT NOT NULL,
	dimension TEXT NOT NULL, cap INTEGER NOT NULL CHECK (cap >= 0), PRIMARY KEY (scope, scope_id, dimension));
CREATE TABLE reservations (reservation_id TEXT NOT NULL, dimension TEXT NOT NULL, run_id TEXT NOT NULL REFERENCES runs,
	resource_id TEXT NOT NULL, reserved INTEGER NOT NULL CHECK (reserved > 0), used INTEGER CHECK (used >= 0),
	PRIMARY KEY (reservation_id, dimension));
CREATE TABLE events (run_id TEXT NOT NULL, sequence INTEGER NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL,
	actor TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (run_id, sequence));
`

// claims describes the latest execution claim of a task: a recovery lease has
// none. evidence and approvals are records, never permissions.
const schema2 = `
ALTER TABLE runs ADD COLUMN long INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN role TEXT NOT NULL DEFAULT 'worker';
ALTER TABLE tasks ADD COLUMN difficulty TEXT NOT NULL DEFAULT 'medium';
CREATE TABLE claims (run_id TEXT NOT NULL, task_id TEXT NOT NULL, owner TEXT NOT NULL, version INTEGER NOT NULL,
	ttl INTEGER NOT NULL, pid INTEGER NOT NULL DEFAULT 0, pid_start TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (run_id, task_id), FOREIGN KEY (run_id, task_id) REFERENCES tasks);
CREATE TABLE evidence (run_id TEXT NOT NULL, task_id TEXT NOT NULL, target_version TEXT NOT NULL,
	result TEXT NOT NULL, invalidated INTEGER NOT NULL DEFAULT 0, FOREIGN KEY (run_id, task_id) REFERENCES tasks);
CREATE TABLE approvals (approval_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, task_id TEXT NOT NULL, action TEXT NOT NULL,
	target TEXT NOT NULL, target_version TEXT NOT NULL, invalidated INTEGER NOT NULL DEFAULT 0,
	FOREIGN KEY (run_id, task_id) REFERENCES tasks);
`

// checks are verification evidence. Without a run and task they belong to the
// project.
const schema3 = `
CREATE TABLE checks (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL DEFAULT '', task_id TEXT NOT NULL DEFAULT '',
	name TEXT NOT NULL, result TEXT NOT NULL CHECK (result IN ('PASS', 'FAIL', 'BLOCKED', 'SKIPPED', 'NOT_APPLICABLE')),
	source TEXT NOT NULL CHECK (source IN ('observed', 'reported')), command TEXT NOT NULL DEFAULT '',
	reason TEXT NOT NULL DEFAULT '', target_version TEXT NOT NULL, log TEXT NOT NULL DEFAULT '',
	at INTEGER NOT NULL, invalidated INTEGER NOT NULL DEFAULT 0);
`

// reviews are independent looks at a branch, with the paths each one covered. A
// finding is never changed: a later review adds a resolution, and for which
// branches that closes it is decided when it is read.
const schema4 = `
CREATE TABLE reviews (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL DEFAULT '', task_id TEXT NOT NULL DEFAULT '',
	branch TEXT NOT NULL, base_commit TEXT NOT NULL, author TEXT NOT NULL, reviewer TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
	source TEXT NOT NULL CHECK (source IN ('observed', 'reported')),
	result TEXT NOT NULL CHECK (result IN ('PASS', 'CHANGES_REQUESTED', 'BLOCKED')), reason TEXT NOT NULL DEFAULT '',
	target_version TEXT NOT NULL, paths TEXT NOT NULL, round INTEGER NOT NULL, log TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE TABLE findings (id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews,
	grade TEXT NOT NULL CHECK (grade IN ('P0', 'P1', 'P2', 'P3')), location TEXT NOT NULL DEFAULT '',
	summary TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '', violates_contract INTEGER NOT NULL DEFAULT 0);
CREATE TABLE resolutions (finding_id INTEGER NOT NULL REFERENCES findings, review_id INTEGER NOT NULL REFERENCES reviews,
	action TEXT NOT NULL CHECK (action IN ('fixed', 'dismissed')), reason TEXT NOT NULL DEFAULT '',
	PRIMARY KEY (finding_id, review_id));
`

// parallel is the cap on concurrent tasks a run was started with, 0 for a run
// of an older schema. integration is JSON, empty for a run without one.
const schema5 = `
ALTER TABLE runs ADD COLUMN parallel INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN integration TEXT NOT NULL DEFAULT '';
`

// automations are the runs the user registered for a scheduler. done is the
// number of finished tasks at the last start, stalls the starts since it grew.
// vouched claims need no proof that their worker is gone once the lease expired:
// a scheduled command made them, the task was finished, or the user resumed the
// run and there was no pid to look at.
const schema6 = `
CREATE TABLE automations (run_id TEXT PRIMARY KEY REFERENCES runs, dir TEXT NOT NULL, command TEXT NOT NULL,
	timeout INTEGER NOT NULL, stalls INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0);
ALTER TABLE claims ADD COLUMN vouched INTEGER NOT NULL DEFAULT 0;
`

var migrations = [schemaVersion]string{schema, schema2, schema3, schema4, schema5, schema6}

type Store struct {
	ProjectID string
	Dir       string // private directory of the project's state
	db        *sql.DB
}

// Tx is one write transaction. Now is read after the write lock is held.
type Tx struct {
	*sql.Tx
	Now time.Time
}

// Open opens the database of the project that dir belongs to.
func Open(dir string) (*Store, error) {
	id, idDir, err := identify(dir)
	if err != nil {
		return nil, err
	}
	path, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	for _, name := range []string{".railcat", "state", id} {
		path = filepath.Join(path, name)
		if err := privateDir(path); err != nil {
			return nil, err
		}
	}
	file := filepath.Join(path, "railcat.db")
	// SQLite gives its journal the mode of the database file.
	if f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600); err == nil {
		f.Close()
	} else if !errors.Is(err, fs.ErrExist) {
		return nil, err
	}
	if info, err := os.Lstat(file); err != nil {
		return nil, err
	} else if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("not a regular file: %s", file)
	}
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {"busy_timeout(10000)", "foreign_keys(1)"}}
	db, err := sql.Open("sqlite", (&url.URL{Scheme: "file", Path: file, RawQuery: q.Encode()}).String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Store{ProjectID: id, Dir: path, db: db}
	if err := s.Update(func(tx *Tx) error { return tx.prepare(id, idDir) }); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

// Update runs fn in one short write transaction and rolls back on error.
// Do not wait for a process or the network inside fn, or call Update again.
func (s *Store) Update(fn func(*Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(&Tx{tx, time.Now()}); err != nil {
		return err
	}
	return tx.Commit()
}

// prepare creates the schema and checks that this directory may use it.
func (tx *Tx) prepare(id, idDir string) error {
	var version int
	if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version < 0 || version > schemaVersion {
		return fmt.Errorf("unsupported state schema version %d", version)
	}
	if version < schemaVersion {
		// Open runs this in one write transaction, so concurrent openers migrate once.
		if _, err := tx.Exec(strings.Join(migrations[version:], "") + fmt.Sprintf("PRAGMA user_version = %d;", schemaVersion)); err != nil {
			return err
		}
	}
	info, err := os.Stat(idDir)
	if err != nil {
		return err
	}
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok {
		return errors.New("no file identity")
	}
	dev, ino := int64(st.Dev), int64(st.Ino)
	var oldDir string
	var oldDev, oldIno int64
	err = tx.QueryRow("SELECT id_dir, dev, ino FROM project").Scan(&oldDir, &oldDev, &oldIno)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		_, err = tx.Exec("INSERT INTO project VALUES (1, ?, ?, ?)", idDir, dev, ino)
		return err
	case err != nil:
		return err
	case oldDir != idDir:
		if old, e := os.Stat(oldDir); e == nil && os.SameFile(old, info) {
			return nil // another spelling of the same directory
		}
		// A living original makes this a copy. Without one, only an unchanged
		// inode proves a move.
		if other, e := readID(oldDir); (e == nil && other == id) || dev != oldDev || ino != oldIno {
			return ErrAmbiguousProject
		}
	case dev == oldDev && ino == oldIno:
		return nil
	}
	_, err = tx.Exec("UPDATE project SET id_dir = ?, dev = ?, ino = ?", idDir, dev, ino)
	return err
}

// Event appends to the history of a run; run "" holds project-wide events.
func (tx *Tx) Event(run, kind, subject, actor string) error {
	_, err := tx.Exec(`INSERT INTO events SELECT ?, COALESCE(MAX(sequence), 0) + 1, ?, ?, ?, ? FROM events WHERE run_id = ?`,
		run, kind, subject, actor, tx.Now.UnixMilli(), run)
	return err
}
