package execution

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/state"
)

// No command writes approvals: nothing here can create a trusted one. Resume
// still invalidates a recorded one whose target changed.
func TestResumeInvalidatesApprovalsOfChangedTargets(t *testing.T) {
	dir := t.TempDir()
	for k, v := range map[string]string{"HOME": t.TempDir(), "GIT_CONFIG_GLOBAL": os.DevNull, "GIT_CONFIG_NOSYSTEM": "1",
		"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.test", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.test"} {
		t.Setenv(k, v)
	}
	for _, args := range [][]string{{"init", "-q"}, {"commit", "-q", "--allow-empty", "-m", "init"}} {
		if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
			t.Fatal(err, string(out))
		}
	}
	store, err := state.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	e := &Engine{Store: store, Settings: config.Settings{Root: dir, Budget: map[string]int64{"calls": 5}}}
	if r := e.Start(Plan{RunID: "r", Goal: "g", Criteria: []string{"c"}, Limits: map[string]int64{"calls": 5},
		Tasks: []PlanTask{{ID: "a", Playbook: "pr"}}}); r.Status != "OK" {
		t.Fatal(r)
	}
	version := Fingerprint(dir)
	if err := store.Update(func(tx *state.Tx) error {
		_, err := tx.Exec("INSERT INTO approvals (approval_id, run_id, task_id, action, target, target_version) VALUES ('1', 'r', 'a', 'merge', 'feat/x', ?)", version)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if r := e.Resume("r"); len(r.Approvals) != 1 || !r.Approvals[0].Valid {
		t.Fatal(r.Approvals)
	}
	if err := os.WriteFile(filepath.Join(dir, "new"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if r := e.Resume("r"); r.Approvals[0].Valid {
		t.Fatal(r.Approvals)
	}
}
