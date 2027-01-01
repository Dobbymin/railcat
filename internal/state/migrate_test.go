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
			var long, version, rows int
			if err := tx.QueryRow("SELECT long FROM runs").Scan(&long); err != nil || long != 0 {
				t.Fatal(long, err)
			}
			if err := tx.QueryRow("SELECT (SELECT COUNT(*) FROM claims) + (SELECT COUNT(*) FROM evidence) + (SELECT COUNT(*) FROM approvals)").Scan(&rows); err != nil {
				t.Fatal(err)
			}
			if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 2 {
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
