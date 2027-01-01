package main

import (
	"encoding/json"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/verification"
)

func (s sandbox) verify(args ...string) (verification.Response, int) {
	s.t.Helper()
	cmd := exec.Command(os.Args[0], append([]string{"verify", args[0], "--json"}, args[1:]...)...)
	cmd.Dir, cmd.Env = s.dir, s.env
	out, _ := cmd.Output()
	var r verification.Response
	if err := json.Unmarshal(out, &r); err != nil {
		s.t.Fatal(err, args, string(out))
	}
	return r, cmd.ProcessState.ExitCode()
}

func (s sandbox) want(code string, args ...string) verification.Response {
	s.t.Helper()
	r, exit := s.verify(args...)
	ok := code == "OK" || code == "LISTED"
	if r.Code != code || (exit == 0) != ok || exit != 0 && exit != 2 {
		s.t.Fatalf("%v: got %s %s exit %d, want %s (%+v)", args, r.Status, r.Code, exit, code, r)
	}
	return r
}

func TestVerificationEvidenceFollowsTheContent(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "schema_version: 2\n")
	s.want("CHECK_MISSING", "status", "--require", "unit")
	// --json of the checked command is not ours to take
	r := s.want("OK", "run", "--check", "unit", "--", "sh", "-c", `test "$1" = --json`, "sh", "--json")
	if c := r.Checks[0]; c.Result != "PASS" || c.Source != "observed" {
		t.Fatalf("%+v", c)
	}
	s.want("OK", "status", "--require", "unit")
	s.want("CHECK_MISSING", "status", "--require", "unit,e2e")
	s.want("INVALID_REQUEST", "status", "--require", "")
	s.want("LISTED", "status")
	s.want("INVALID_COMMAND", "run", "--check", "unit", "true") // "--" is what the guard reads

	s.write("a.txt", "x")
	s.want("CHECK_STALE", "status", "--require", "unit")
	s.want("OK", "run", "--check", "unit", "--", "true")
	s.git("add", "a.txt")
	s.git("commit", "-q", "-m", "a")
	s.want("CHECK_STALE", "status", "--require", "unit")

	s.want("CHECK_FAILED", "run", "--check", "unit", "--", "false")
	s.want("OBSERVED_NOT_PASSED", "record", "--check", "unit", "--result", "PASS")
	s.want("CHECK_FAILED", "status", "--require", "unit")
	s.want("CHECK_BLOCKED", "run", "--check", "unit", "--", "no-such-program")
	s.want("CHECK_BLOCKED", "run", "--check", "unit", "--", "sh", "-c", "kill -9 $$")

	// a command that changes the content does not pass, and hides an older pass
	s.want("OK", "run", "--check", "gen", "--", "true")
	s.want("CHECK_BLOCKED", "run", "--check", "gen", "--", "sh", "-c", "echo y > generated.txt")
	s.want("CHECK_STALE", "status", "--require", "gen")
	os.Remove(filepath.Join(s.dir, "generated.txt"))
	s.want("CHECK_BLOCKED", "status", "--require", "gen")
	// a failure that wrote a file still counts on the content it started on
	s.want("OK", "run", "--check", "gen", "--", "true")
	s.want("CHECK_FAILED", "run", "--check", "gen", "--", "sh", "-c", "echo y > generated.txt; exit 1")
	os.Remove(filepath.Join(s.dir, "generated.txt"))
	s.want("CHECK_FAILED", "status", "--require", "gen")

	s.want("REASON_REQUIRED", "record", "--check", "screen", "--result", "NOT_APPLICABLE")
	s.want("OK", "record", "--check", "screen", "--result", "SKIPPED", "--reason", "no display")
	s.want("CHECK_SKIPPED", "status", "--require", "screen")
	s.want("OK", "record", "--check", "screen", "--result", "NOT_APPLICABLE", "--reason", "server only")
	if r = s.want("OK", "status", "--require", "screen"); r.Checks[0].Source != "reported" {
		t.Fatalf("%+v", r.Checks[0])
	}
}

func TestVerificationLogsHideSecretsAndHoldNoLock(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "schema_version: 2\n")
	s.env = append(s.env, "MY_API_TOKEN=envsecretvalue1", "SELF="+os.Args[0])
	script := `echo password=hunter2secret; echo "Authorization: Bearer abcdef123456"; echo $MY_API_TOKEN;
		echo https://u:urlsecret@host; printf -- '-----BEGIN PRIVATE KEY-----\nkeysecret\n-----END PRIVATE KEY-----\n';
		head -c 40000 /dev/zero | tr '\0' a; echo;
		"$SELF" verify record --check inner --result PASS && echo reached-the-end`
	r := s.want("OK", "run", "--check", "log", "--", "sh", "-c", script, "sh", "--token", "argsecret1")
	log := r.Checks[0].Log
	content, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	// the inner call wrote to the database while the outer command ran
	if !strings.Contains(string(content), "reached-the-end") || !strings.Contains(string(content), "[long line omitted]") {
		t.Fatal(string(content))
	}
	db, err := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(filepath.Dir(log))), "railcat.db"))
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"hunter2secret", "abcdef123456", "envsecretvalue1", "urlsecret", "keysecret", "argsecret1"} {
		// the script text itself is the stored command, which is masked too
		if strings.Contains(string(content), secret) || strings.Contains(string(db), secret) || strings.Contains(r.Checks[0].Command, secret) {
			t.Fatalf("%s leaked:\n%s", secret, content)
		}
	}
	for dir := log; filepath.Base(dir) != "state"; dir = filepath.Dir(dir) {
		info, err := os.Stat(dir)
		if err != nil {
			t.Fatal(err)
		}
		want := fs.FileMode(0700)
		if dir == log {
			want = 0600
		}
		if info.Mode().Perm() != want {
			t.Fatal(dir, info.Mode())
		}
	}
}

func TestInterruptedCheckIsBlocked(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "schema_version: 2\n")
	started := filepath.Join(s.home, "..", "started")
	cmd := exec.Command(os.Args[0], "verify", "run", "--check", "slow", "--", "sh", "-c", `touch "$1"; sleep 30`, "sh", started)
	cmd.Dir, cmd.Env = s.dir, s.env
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	for range 200 {
		if _, err := os.Stat(started); err == nil {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	cmd.Process.Signal(syscall.SIGTERM)
	cmd.Wait()
	if code := cmd.ProcessState.ExitCode(); code != 2 {
		t.Fatal(code)
	}
	s.want("CHECK_BLOCKED", "status", "--require", "slow")
}

// A finish text is no check, and resume invalidates the checks of a task.
func TestTaskVerification(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, "budget: {calls: 10}\n")
	s.send(`{"run_id":"g","goal":"g","criteria":["c"],"limits":{"calls":10},"tasks":[{"id":"a","playbook":"fix"}]}`, "OK", "run", "start")
	s.cli("OK", "run claim --run g --task a --owner o --amount calls=1")
	task := []string{"--run", "g", "--task", "a"}
	s.want("UNKNOWN_TASK", "run", "--run", "g", "--task", "b", "--check", "unit", "--", "true")
	s.want("INVALID_REQUEST", "run", "--run", "g", "--check", "unit", "--", "true")
	s.want("OK", append([]string{"run"}, append(task, "--check", "unit", "--", "true")...)...)
	s.write("b.txt", "x")
	s.want("OK", append([]string{"run"}, append(task, "--check", "unit", "--", "true")...)...)
	r := s.cli("OK", "run finish", "--run", "g", "--task", "a", "--owner", "o", "--version", "1", "--status", "DONE", "--result", "tests PASS")
	if len(r.Evidence) != 1 || r.Evidence[0].Kind != "statement" {
		t.Fatalf("%+v", r.Evidence)
	}
	s.want("CHECK_MISSING", append([]string{"status", "--require", "tests"}, task...)...)
	s.want("OK", append([]string{"status", "--require", "unit"}, task...)...)
	// the older check of another content is not a moved target
	if r = s.cli("OK", "run resume --run g"); len(r.Changed) != 0 {
		t.Fatalf("%v", r.Changed)
	}
	s.write("c.txt", "x")
	s.cli("OK", "run resume --run g")
	os.Remove(filepath.Join(s.dir, "c.txt"))
	os.Remove(filepath.Join(s.dir, "b.txt"))
	s.want("CHECK_STALE", append([]string{"status", "--require", "unit"}, task...)...)
}
