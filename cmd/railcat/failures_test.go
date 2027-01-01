package main

import (
	"os"
	"strings"
	"testing"

	"github.com/Dobbymin/railcat/internal/execution"
)

func TestFailuresGroupsWhatWasRecorded(t *testing.T) {
	t.Parallel()
	s := newSandbox(t, automationConfig)
	if r := s.cli("OK", "failures"); len(r.Failures) != 0 {
		t.Fatal(r.Failures)
	}
	find := func(kind, subject string) execution.Failed {
		t.Helper()
		for _, f := range s.cli("OK", "failures").Failures {
			if f.Kind == kind && f.Subject == subject {
				return f
			}
		}
		t.Fatal("missing ", kind, " ", subject)
		return execution.Failed{}
	}

	// the same content twice is one failure, other content another one
	s.want("CHECK_FAILED", "run", "--check", "test", "--", "false")
	s.want("CHECK_FAILED", "run", "--check", "test", "--", "false")
	if f := find("check", "test"); f.Times != 1 {
		t.Fatal(f)
	}
	s.write("a.go", "package a\n")
	s.want("CHECK_FAILED", "run", "--check", "test", "--", "false")
	s.want("OK", "run", "--check", "lint", "--", "true")
	f := find("check", "test")
	if f.Times != 2 || len(f.Latest) != 2 || f.Latest[0].At < f.Latest[1].At || !strings.HasPrefix(f.Latest[0].Detail, "FAIL") {
		t.Fatal(f)
	}
	if _, err := os.Stat(f.Latest[0].Log); err != nil {
		t.Fatal(err)
	}

	// the same content in another commit is no second failure
	s.git("add", "-A")
	s.git("commit", "-q", "-m", "one")
	s.want("CHECK_FAILED", "run", "--check", "build", "--", "false")
	s.git("commit", "-q", "--amend", "-m", "two")
	s.want("CHECK_FAILED", "run", "--check", "build", "--", "false")
	if f := find("check", "build"); f.Times != 1 || f.Latest[0].Version == "" {
		t.Fatal(f)
	}

	// findings of one file count together, whatever the line
	s.git("switch", "-q", "-c", "feat")
	s.commit("a.go", "package a\n\nvar A = 1\n")
	s.send(`{"findings":[{"grade":"P1","location":"a.go:3","summary":"one","evidence":"e","violates_contract":false},
		{"grade":"P2","location":"a.go#L1-L2","summary":"`+strings.Repeat("가", 400)+`","evidence":"e","violates_contract":false}]}`,
		"OK", "review", "record", "--author", "anthropic", "--reviewer", "openai")
	if f := find("finding", "a.go"); f.Times != 2 || f.Latest[0].Where != "feat" || len([]rune(f.Latest[0].Detail)) > 301 || len([]rune(f.Latest[1].Detail)) > 301 {
		t.Fatal(f)
	}

	// a dismissed finding was no failure
	s.send(`{"findings":[],"resolutions":[{"id":1,"action":"dismissed","reason":"wrong"}]}`, "OK", "review", "record", "--author", "anthropic", "--reviewer", "openai")
	if f := find("finding", "a.go"); f.Times != 1 || !strings.Contains(f.Latest[0].Detail, "#2 ") {
		t.Fatal(f)
	}

	// a stopped task stays in the history after it was opened again
	s.send(threeTasks, "OK", "run", "start")
	s.finish("RUN_BLOCKED", s.claim("OK", "g1", "a"), "BLOCKED")
	s.cli("OK", "run resume --run g1")
	if f := find("task", "g1/a"); f.Times != 1 || f.Latest[0].Detail != "TASK_BLOCKED" {
		t.Fatal(f)
	}

	s.register("exit 3")
	s.cli("COMMAND_FAILED", "automation run --run g1")
	s.cli("COMMAND_FAILED", "automation run --run g1")
	if f := find("automation", "g1"); f.Times != 2 || f.Latest[0].Detail != "exit status 3" {
		t.Fatal(f)
	}

	// it only reads, so a scheduled command may use it; it takes no arguments
	s.env = append(s.env, execution.UnattendedEnv+"=g1")
	s.cli("OK", "failures")
	s.cli("INVALID_COMMAND", "failures --run g1")
}
