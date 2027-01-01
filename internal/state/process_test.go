package state_test

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/budget"
	"github.com/Dobbymin/railcat/internal/state"
)

const holdTTL = 5 * time.Second

// The test binary re-executes itself so that contenders are separate OS processes.
func TestMain(m *testing.M) {
	if mode := os.Getenv("RAILCAT_HELPER"); mode != "" {
		helper(mode)
		return
	}
	os.Exit(m.Run())
}

func helper(mode string) {
	wait := func() {
		fmt.Println("ready")
		io.Copy(io.Discard, os.Stdin) // released when the parent closes stdin
	}
	if mode == "open" {
		wait()
	}
	s, err := state.Open(".")
	if err != nil {
		fmt.Println("error:", err)
		return
	}
	defer s.Close()
	owner := fmt.Sprint("pid", os.Getpid())
	switch mode {
	case "open":
		fmt.Println(s.ProjectID)
		return
	case "acquire":
		wait()
		err = s.Update(func(tx *state.Tx) error { _, e := tx.Acquire("pr:7", owner, time.Minute); return e })
	case "reserve":
		wait()
		run := os.Getenv("RAILCAT_RUN")
		err = s.Update(func(tx *state.Tx) error {
			l, e := tx.Acquire("task:"+run+"/"+owner, owner, time.Minute)
			if e != nil {
				return e
			}
			return budget.Reserve(tx, l, owner, run, budget.Amounts{"calls": 10})
		})
	case "hold":
		err = s.Update(func(tx *state.Tx) error {
			l, e := tx.Acquire(state.TaskResource("r1", "a"), "first", holdTTL)
			if e != nil {
				return e
			}
			if e = budget.Reserve(tx, l, "op-1", "r1", budget.Amounts{"calls": 3}); e != nil {
				return e
			}
			return tx.Intend(l, state.Action{ID: "op-1", Run: "r1", Target: "merge #7", RequestID: "req-1"})
		})
		if err == nil {
			fmt.Println("holding")
			time.Sleep(time.Hour)
		}
	}
	switch {
	case err == nil:
		fmt.Println("won")
	case errors.Is(err, state.ErrHeld):
		fmt.Println("held")
	case errors.Is(err, budget.ErrExceeded):
		fmt.Println("exceeded")
	default:
		fmt.Println("error:", err)
	}
}

type child struct {
	cmd *exec.Cmd
	in  io.WriteCloser
	out *bufio.Scanner
}

func start(t *testing.T, mode, dir string, env ...string) child {
	t.Helper()
	cmd := exec.Command(os.Args[0])
	cmd.Dir, cmd.Stderr = dir, os.Stderr
	cmd.Env = append(append(os.Environ(), "RAILCAT_HELPER="+mode), env...)
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
	return child{cmd, in, bufio.NewScanner(out)}
}

func (c child) line(t *testing.T) string {
	t.Helper()
	if !c.out.Scan() {
		t.Fatal("helper exited without output")
	}
	return c.out.Text()
}

// race starts one helper per directory and releases them together.
func race(t *testing.T, mode string, dirs []string, env func(int) []string) []string {
	t.Helper()
	var children []child
	for i, dir := range dirs {
		var e []string
		if env != nil {
			e = env(i)
		}
		children = append(children, start(t, mode, dir, e...))
	}
	for _, c := range children {
		if got := c.line(t); got != "ready" {
			t.Fatal(got)
		}
	}
	for _, c := range children {
		c.in.Close()
	}
	var results []string
	for _, c := range children {
		results = append(results, c.line(t))
	}
	return results
}

func count(results []string, want string) (n int) {
	for _, r := range results {
		if r == want {
			n++
		}
	}
	return
}

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
}

// repo returns a repository in an isolated HOME, away from the user's Git config and ~/.railcat.
func repo(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	for k, v := range map[string]string{
		"HOME": filepath.Join(root, "home ?#%"), "GIT_CONFIG_GLOBAL": os.DevNull, "GIT_CONFIG_NOSYSTEM": "1",
		"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.test",
		"GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.test",
	} {
		t.Setenv(k, v)
	}
	dir := filepath.Join(root, "repo")
	for _, d := range []string{os.Getenv("HOME"), dir} {
		if err := os.Mkdir(d, 0700); err != nil {
			t.Fatal(err)
		}
	}
	git(t, dir, "init", "-q", "-b", "main")
	git(t, dir, "commit", "-q", "--allow-empty", "-m", "init")
	return dir
}

func worktrees(t *testing.T, dir string) []string {
	t.Helper()
	a, b := dir+"-wt1", dir+"-wt2"
	git(t, dir, "worktree", "add", "-q", "-b", "wt1", a)
	git(t, dir, "worktree", "add", "-q", "-b", "wt2", b)
	return []string{dir, a, b}
}

func open(t *testing.T, dir string) *state.Store {
	t.Helper()
	s, err := state.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func update(t *testing.T, s *state.Store, fn func(*state.Tx) error) {
	t.Helper()
	if err := s.Update(fn); err != nil {
		t.Fatal(err)
	}
}

func TestConcurrentInitialization(t *testing.T) {
	dirs := worktrees(t, repo(t))
	got := race(t, "open", slices.Concat(dirs, dirs, dirs), nil)
	if len(got[0]) != 36 || count(got, got[0]) != len(got) {
		t.Fatal(got)
	}
	// The database is private and lives outside the repository.
	home := os.Getenv("HOME")
	for path, mode := range map[string]os.FileMode{
		filepath.Join(home, ".railcat/state", got[0]):               0700,
		filepath.Join(home, ".railcat/state", got[0], "railcat.db"): 0600,
	} {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != mode {
			t.Fatal(path, info, err)
		}
	}
}

func TestWorktreesHaveOneWinnerAndClonesAreSeparate(t *testing.T) {
	main := repo(t)
	dirs := worktrees(t, main)
	got := race(t, "acquire", slices.Concat(dirs[1:], dirs[1:], dirs, dirs), nil)
	if count(got, "won") != 1 || count(got, "held") != len(got)-1 {
		t.Fatal(got)
	}

	clone := main + "-clone"
	git(t, main, "clone", "-q", main, clone)
	a, b := open(t, main), open(t, clone)
	if a.ProjectID == b.ProjectID || open(t, dirs[1]).ProjectID != a.ProjectID {
		t.Fatal("wrong project identity", a.ProjectID, b.ProjectID)
	}
	if got := race(t, "acquire", []string{clone}, nil); got[0] != "won" {
		t.Fatal("a clone shares leases:", got)
	}
}

func TestCopyIsRefusedAndMoveIsAccepted(t *testing.T) {
	main := repo(t)
	s := open(t, main)
	id := s.ProjectID
	update(t, s, func(tx *state.Tx) error { _, e := tx.Acquire("pr:1", "me", time.Hour); return e })

	copied := main + "-copy"
	if err := os.CopyFS(copied, os.DirFS(main)); err != nil {
		t.Fatal(err)
	}
	refused := func(dir string) {
		t.Helper()
		db := filepath.Join(os.Getenv("HOME"), ".railcat/state", id, "railcat.db")
		before, err := os.ReadFile(db)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := state.Open(dir); !errors.Is(err, state.ErrAmbiguousProject) {
			t.Fatal("copy accepted:", err)
		}
		if after, err := os.ReadFile(db); err != nil || string(after) != string(before) {
			t.Fatal("refusal wrote to the database", err)
		}
	}
	refused(copied) // the original is alive

	moved := main + "-moved"
	if err := os.Rename(main, moved); err != nil {
		t.Fatal(err)
	}
	refused(copied) // the original is gone, but this is not the same directory
	if open(t, moved).ProjectID != id {
		t.Fatal("move changed the identity")
	}
	refused(copied) // registered at the new place
}

func TestProjectWithoutGitAndBrokenGit(t *testing.T) {
	repo(t)
	dir := t.TempDir()
	if open(t, dir).ProjectID != open(t, dir).ProjectID {
		t.Fatal("identity is not stable")
	}
	if _, err := os.Stat(filepath.Join(dir, ".railcat/project-id")); err != nil {
		t.Fatal(err)
	}
	broken := t.TempDir()
	if err := os.WriteFile(filepath.Join(broken, ".git"), []byte("gitdir: /nonexistent\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := state.Open(broken); err == nil {
		t.Fatal("broken repository became a project without Git")
	}
	bad := t.TempDir()
	os.Mkdir(filepath.Join(bad, ".railcat"), 0700)
	os.WriteFile(filepath.Join(bad, ".railcat/project-id"), []byte("../../escape\n"), 0600)
	if _, err := state.Open(bad); err == nil {
		t.Fatal("invalid project id accepted")
	}
}

func TestNewerSchemaIsRefused(t *testing.T) {
	main := repo(t)
	id := open(t, main).ProjectID
	// Raise user_version in the SQLite header (bytes 60..63).
	file := filepath.Join(os.Getenv("HOME"), ".railcat/state", id, "railcat.db")
	f, err := os.OpenFile(file, os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteAt([]byte{0, 0, 0, 99}, 60)
	f.Close()
	if _, err := state.Open(main); err == nil || !strings.Contains(err.Error(), "schema version 99") {
		t.Fatal(err)
	}
}

func TestTakeoverAfterKilledOwner(t *testing.T) {
	main := repo(t)
	s := open(t, main)
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.AddRun(state.Run{ID: "r1"}), tx.AddTask("r1", state.Task{ID: "a"}),
			budget.SetLimit(tx, "", "calls", 10), budget.SetLimit(tx, "r1", "calls", 10))
	})
	owner := start(t, "hold", main)
	if got := owner.line(t); got != "holding" {
		t.Fatal(got)
	}
	if err := owner.cmd.Process.Kill(); err != nil { // SIGKILL: no release, no result
		t.Fatal(err)
	}
	owner.cmd.Wait()

	res := state.TaskResource("r1", "a")
	old := state.Lease{Resource: res, Owner: "first", Version: 1}
	if err := s.Update(func(tx *state.Tx) error { _, e := tx.Acquire(res, "second", time.Minute); return e }); !errors.Is(err, state.ErrHeld) {
		t.Fatal("taken over before expiry:", err)
	}
	time.Sleep(holdTTL + 100*time.Millisecond)

	// The earlier owner comes back after expiry, before anyone takes over.
	stale := func(l state.Lease) {
		t.Helper()
		for name, fn := range map[string]func(*state.Tx) error{
			"renew":   func(tx *state.Tx) error { return tx.Renew(l, time.Minute) },
			"release": func(tx *state.Tx) error { return tx.Release(l) },
			"intend":  func(tx *state.Tx) error { return tx.Intend(l, state.Action{ID: "op-9", Run: "r1", Target: "x"}) },
			"resolve": func(tx *state.Tx) error { return tx.Resolve(l, "op-1", state.ActionDone, "") },
			"result":  func(tx *state.Tx) error { return tx.FinishTask(l, "r1", "a", state.TaskDone, "late") },
			"reserve": func(tx *state.Tx) error { return budget.Reserve(tx, l, "op-9", "r1", budget.Amounts{"calls": 1}) },
			"settle":  func(tx *state.Tx) error { return budget.Settle(tx, l, "op-1", budget.Amounts{"calls": 0}) },
		} {
			if err := s.Update(fn); !errors.Is(err, state.ErrStale) {
				t.Fatal(name, err)
			}
		}
	}
	stale(old)

	var next state.Lease
	update(t, s, func(tx *state.Tx) (err error) { next, err = tx.Acquire(res, "second", time.Minute); return })
	if next.Version != 2 {
		t.Fatal(next)
	}
	stale(old)

	update(t, s, func(tx *state.Tx) error {
		a, found, err := tx.Unresolved(res)
		if err != nil || !found || a.State != state.ActionBlocked || a.RequestID != "req-1" {
			t.Fatal(a, found, err)
		}
		// The reservation of the dead owner still counts.
		u, err := budget.Read(tx, "r1", "calls")
		if err != nil || u.Reserved != 3 {
			t.Fatal(u, err)
		}
		return nil
	})
	// Unknown result: not re-run, under the same or a new operation id.
	for id, want := range map[string]error{"op-1": state.ErrRecorded, "op-2": state.ErrUnresolved} {
		err := s.Update(func(tx *state.Tx) error { return tx.Intend(next, state.Action{ID: id, Run: "r1", Target: "merge #7"}) })
		if !errors.Is(err, want) {
			t.Fatal(id, err)
		}
	}
	// Nor may another resource run the same target, or the task pass as done.
	for want, fn := range map[string]func(*state.Tx) error{
		"same target elsewhere": func(tx *state.Tx) error {
			l, e := tx.Acquire("pr:7", "third", time.Minute)
			if e != nil {
				return e
			}
			return tx.Intend(l, state.Action{ID: "op-3", Run: "r1", Target: "merge #7"})
		},
		"done over unknown": func(tx *state.Tx) error { return tx.FinishTask(next, "r1", "a", state.TaskDone, "") },
	} {
		if err := s.Update(fn); !errors.Is(err, state.ErrUnresolved) {
			t.Fatal(want, err)
		}
	}
	// Only after the real outcome is known does work go on.
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.Resolve(next, "op-1", state.ActionDone, "sha123"),
			budget.Settle(tx, next, "op-1", budget.Amounts{"calls": 3}),
			tx.FinishTask(next, "r1", "a", state.TaskDone, "merged"))
	})
}

func TestConcurrentReservationsStayWithinTotal(t *testing.T) {
	main := repo(t)
	dirs := worktrees(t, main)
	s := open(t, main)
	update(t, s, func(tx *state.Tx) error {
		return errors.Join(tx.AddRun(state.Run{ID: "r1"}), tx.AddRun(state.Run{ID: "r2"}),
			budget.SetLimit(tx, "", "calls", 35), budget.SetLimit(tx, "r1", "calls", 100), budget.SetLimit(tx, "r2", "calls", 100))
	})
	got := race(t, "reserve", slices.Concat(dirs, dirs, dirs), func(i int) []string {
		return []string{fmt.Sprintf("RAILCAT_RUN=r%d", i%2+1)}
	})
	if count(got, "won") != 3 || count(got, "exceeded") != len(got)-3 {
		t.Fatal(got)
	}
	// A new process sees the same usage: resuming does not reset it.
	s.Close()
	update(t, open(t, dirs[2]), func(tx *state.Tx) error {
		u, err := budget.Read(tx, "", "calls")
		if err != nil || u != (budget.Usage{Cap: 35, Reserved: 30}) {
			t.Fatal(u, err)
		}
		return nil
	})
}
