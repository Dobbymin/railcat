package state

import (
	"database/sql"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// A database written by the version 1 engine keeps its rows and gains the new
// columns and tables.
func TestVersion1DatabaseIsMigrated(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	file := filepath.Join(os.Getenv("HOME"), ".railcat/state", s.ProjectID, "railcat.db")
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(schema + `PRAGMA user_version = 1;
		INSERT INTO runs (run_id, goal, criteria, mode, base_commit) VALUES ('r', 'g', 'c', 'auto', '');
		INSERT INTO tasks (run_id, task_id, playbook, status, worktree, input_version) VALUES ('r', 'a', 'fix', 'DONE', '', '');`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	for range 2 { // migrates once
		s, err = Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		err = s.Update(func(tx *Tx) error {
			tasks, err := tx.Tasks("r")
			if err != nil || len(tasks) != 1 || tasks[0].Status != TaskDone || tasks[0].Role != "worker" {
				t.Fatal(tasks, err)
			}
			var long, parallel, version, rows int
			var integration string
			if err := tx.QueryRow("SELECT long, parallel, integration FROM runs").Scan(&long, &parallel, &integration); err != nil || long != 0 || parallel != 0 || integration != "" {
				t.Fatal(long, parallel, integration, err)
			}
			if err := tx.QueryRow("SELECT (SELECT COUNT(*) FROM claims) + (SELECT COUNT(*) FROM evidence) + (SELECT COUNT(*) FROM approvals) + (SELECT COUNT(*) FROM checks)").Scan(&rows); err != nil {
				t.Fatal(err)
			}
			if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
				t.Fatal(version, err)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		s.Close()
	}
}

// A version 3 database keeps its checks and gains the review tables.
func TestVersion3DatabaseIsMigrated(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	file := filepath.Join(s.Dir, "railcat.db")
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(schema + schema2 + schema3 + `PRAGMA user_version = 3;
		INSERT INTO checks (name, result, source, target_version, at) VALUES ('unit', 'PASS', 'observed', 'v', 1);`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	err = s.Update(func(tx *Tx) error {
		var checks, reviews, version int
		if err := tx.QueryRow("SELECT (SELECT COUNT(*) FROM checks), (SELECT COUNT(*) FROM reviews) + (SELECT COUNT(*) FROM findings) + (SELECT COUNT(*) FROM resolutions)").Scan(&checks, &reviews); err != nil || checks != 1 || reviews != 0 {
			t.Fatal(checks, reviews, err)
		}
		if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
			t.Fatal(version, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// A version 2 database keeps its evidence and gains the checks table.
func TestVersion2DatabaseIsMigrated(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	if out, err := exec.Command("git", "-C", dir, "init", "-q").CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	file := filepath.Join(s.Dir, "railcat.db")
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(schema + schema2 + `PRAGMA user_version = 2;
		INSERT INTO runs (run_id, goal, criteria, mode, base_commit) VALUES ('r', 'g', 'c', 'auto', '');
		INSERT INTO tasks (run_id, task_id, playbook, status, worktree, input_version) VALUES ('r', 'a', 'fix', 'DONE', '', '');
		INSERT INTO evidence VALUES ('r', 'a', 'v', 'done', 0);`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	err = s.Update(func(tx *Tx) error {
		var evidence, checks, version int
		if err := tx.QueryRow("SELECT (SELECT COUNT(*) FROM evidence), (SELECT COUNT(*) FROM checks)").Scan(&evidence, &checks); err != nil || evidence != 1 || checks != 0 {
			t.Fatal(evidence, checks, err)
		}
		if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
			t.Fatal(version, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// A version 5 database keeps its runs, and no run is registered for automation.
func TestVersion5DatabaseIsMigrated(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	file := filepath.Join(s.Dir, "railcat.db")
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	_, err = old.Exec(schema + schema2 + schema3 + schema4 + schema5 + `PRAGMA user_version = 5;
		INSERT INTO runs (run_id, goal, criteria, mode, base_commit, parallel) VALUES ('r', 'g', 'c', 'auto', '', 3);`)
	if err != nil {
		t.Fatal(err)
	}
	old.Close()
	if s, err = Open(dir); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	err = s.Update(func(tx *Tx) error {
		var parallel, automations, version int
		if err := tx.QueryRow("SELECT (SELECT parallel FROM runs), (SELECT COUNT(*) FROM automations)").Scan(&parallel, &automations); err != nil || parallel != 3 || automations != 0 {
			t.Fatal(parallel, automations, err)
		}
		if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
			t.Fatal(version, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
