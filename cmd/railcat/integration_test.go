package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func project(t *testing.T) string {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Chdir(t.TempDir())
	for _, p := range []string{".git", ".railcat", filepath.Join(home, ".railcat")} {
		if err := os.Mkdir(p, 0700); err != nil {
			t.Fatal(err)
		}
	}
	return home
}

func write(t *testing.T, p, b string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(b), 0600); err != nil {
		t.Fatal(err)
	}
}

func check(t *testing.T, args, body string, exit int, want string) {
	t.Helper()
	var out bytes.Buffer
	if got := run(strings.Fields(args+" --json"), strings.NewReader(body), &out); got != exit || !strings.Contains(out.String(), want) {
		t.Fatalf("%s %s: exit %d %s", args, body, got, out.String())
	}
}

const team = ".railcat/config.yaml"
const local = ".railcat/local.yaml"

func TestSetup(t *testing.T) {
	home := project(t)
	orig := "# keep\ndocs: wiki\ngithub: {requiredChecks: [ci]}\nrepo: x\nfrontend: web\nbackend: api\ndesktop: app\ndeploy: {}\nextra: opaque\n"
	write(t, team, orig)
	check(t, "setup --dry-run", "", 0, "MIGRATE")
	check(t, "doctor", "", 0, "OK")
	if _, err := os.Stat(filepath.Join(home, ".railcat/backups")); !os.IsNotExist(err) {
		t.Fatal("unexpected write")
	}
	check(t, "setup", "", 0, "MIGRATE")
	check(t, "setup", "", 0, "UNCHANGED")
	if b, e := os.ReadFile(team); e != nil || string(b) != strings.Replace(orig, "docs: wiki", "schema_version: 2\ndocs: wiki", 1) {
		t.Fatal("legacy data changed")
	}
	for _, bad := range []string{"", "broken: [", "review: {max_rounds: -1}", "schema_version: 3", "execution: {mode: wrong}", "git: {workflow: none}\ngit: {}", "risk: {critcal: [data]}", "git: {workflow: none}\n---\n{}"} {
		write(t, team, bad)
		check(t, "setup", "", 2, "INVALID_CONFIG")
		if b, e := os.ReadFile(team); e != nil || string(b) != bad {
			t.Fatal("source changed")
		}
	}
	files, _ := filepath.Glob(filepath.Join(home, ".railcat/backups/*.yaml"))
	if len(files) != 1 {
		t.Fatal(files)
	}
	if b, e := os.ReadFile(files[0]); e != nil || string(b) != orig {
		t.Fatal("backup changed")
	}
	write(t, files[0], "corrupted")
	write(t, team, orig)
	check(t, "setup", "", 2, "SETUP_FAILED")
	if b, _ := os.ReadFile(team); string(b) != orig {
		t.Fatal("invalid backup accepted")
	}
}

// The settings v0.14.0 documents, in the forms its skills wrote them.
func TestSetupKeepsV014Project(t *testing.T) {
	home := project(t)
	orig := `version: 1
docs: { path: docs, coauthoring: false }   # vault
github:
  autoMerge: true
  requiredChecks: [lint, typecheck, test]
  parallel: 2
  defaultLabelsAsked: true
  branchProtection: unavailable
repo: { layout: turborepo, packageManager: bun }
frontend: { stack: vite-react, css: tailwind-shadcn, design: doc, structure: four-layer }
backend: { stack: axum, structure: feature-module, db: postgres-sqlx }
desktop: null
deploy: { mode: docker-compose, runner: self-hosted, trigger: on-merge }
`
	mode := func(p string, want os.FileMode) {
		t.Helper()
		if info, e := os.Stat(p); e != nil || info.Mode().Perm() != want {
			t.Fatalf("%s: %v %v, want %v", p, info.Mode(), e, want)
		}
	}
	write(t, team, orig)
	if e := os.Chmod(team, 0644); e != nil {
		t.Fatal(e)
	}
	for range 2 { // the second round starts from the restored backup
		check(t, "config", "", 0, `"parallel":2`)
		check(t, "setup", "", 0, "MIGRATE")
		check(t, "config", "", 0, `"parallel":2`)
		mode(team, 0644)
		if b, e := os.ReadFile(team); e != nil || string(b) != "schema_version: 2\n"+orig {
			t.Fatalf("settings changed: %v\n%s", e, b)
		}
		files, _ := filepath.Glob(filepath.Join(home, ".railcat/backups/*.yaml"))
		if len(files) != 1 {
			t.Fatal(files)
		}
		mode(files[0], 0600)
		b, e := os.ReadFile(files[0])
		if e != nil || string(b) != orig {
			t.Fatal("backup changed")
		}
		if e = os.WriteFile(team, b, 0600); e != nil { // keeps the mode of the existing file
			t.Fatal(e)
		}
	}
}

func TestNewAndLinked(t *testing.T) {
	project(t)
	check(t, "setup", "", 0, "CREATE")
	if err := os.Symlink("config.yaml", local); err != nil {
		t.Fatal(err)
	}
	check(t, "doctor", "", 2, "INVALID_CONFIG")
}

func TestPolicy(t *testing.T) {
	home := project(t)
	check(t, "config", "", 0, `"mode":"auto","workflow":"github","max_rounds":3`)
	write(t, filepath.Join(home, ".railcat/config.yaml"), "risk: {critical: [data]}\nreview: {max_rounds: 5}")
	write(t, team, "execution: {mode: autopilot}\ngit: {workflow: none}\nrisk: {high: [data, api]}")
	write(t, local, "git: {workflow: github}\nreview: {max_rounds: 2}")
	check(t, "config", "", 0, `"mode":"autopilot","workflow":"none","max_rounds":2`)
	for body, code := range map[string]string{
		`{"action":"edit","target":"data/db","risk":"low"}`:                "DIRECT_APPROVAL_REQUIRED",
		`{"action":"edit","target":"api/x"}`:                               "REVIEW_REQUIRED",
		`{"action":"edit","target":"auth/x"}`:                              "REVIEW_REQUIRED",
		`{"action":"edit","target":"doc","risk":"critical"}`:               "DIRECT_APPROVAL_REQUIRED",
		`{"action":"delete-data","target":"prod","risk":"low"}`:            "DIRECT_APPROVAL_REQUIRED",
		`{"action":"delete-data","target":"prod","approval":"other-task"}`: "INVALID_REQUEST",
		`{"action":"push","target":"feature"}`:                             "GIT_DISABLED",
		`{"action":"deploy","target":"prod"}`:                              "EVIDENCE_REQUIRED",
	} {
		check(t, "policy check", body, 2, code)
	}
	write(t, team, "execution: {mode: guided}")
	write(t, local, "execution: {mode: autopilot}")
	check(t, "policy check", `{"action":"edit","target":"x"}`, 2, "INVALID_CONFIG")
	write(t, team, "[")
	check(t, "policy check", `{"action":"delete-data","target":"prod"}`, 2, "INVALID_CONFIG")
}

func TestPathAliases(t *testing.T) {
	project(t)
	write(t, team, "risk: {critical: [data]}")
	if e := os.Mkdir("data", 0700); e != nil {
		t.Fatal(e)
	}
	write(t, "data/key", "")
	if e := os.Symlink("data", "alias"); e != nil {
		t.Fatal(e)
	}
	for _, action := range []string{"read", "edit", "test"} {
		for _, p := range []string{"data/key", "Data/key", "./data/key", "alias/key"} {
			check(t, "policy check", `{"action":"`+action+`","target":"`+p+`"}`, 2, "BLOCKED")
		}
	}
}

func TestGlobalLimits(t *testing.T) {
	home := project(t)
	write(t, filepath.Join(home, ".railcat/config.yaml"), "execution: {mode: guided}\nautomation: {enabled: false}")
	write(t, team, "execution: {mode: autopilot}\nautomation: {enabled: true}")
	check(t, "config", "", 0, `"automation":false`)
	check(t, "policy check", `{"action":"edit","target":"src/x"}`, 2, "ASK")
}

func TestDocumentMarker(t *testing.T) {
	project(t)
	for _, input := range []string{"---\ndocs: wiki\n", "# header\n--- # comment\ndocs: wiki\n", "{docs: wiki}", "{}", "{schema_version: 1, docs: wiki}", "# comment\n{docs: wiki}", "{docs: 위키, schema_version: 1}"} {
		write(t, team, input)
		check(t, "setup --dry-run", "", 0, "MIGRATE")
		check(t, "setup", "", 0, "MIGRATE")
		check(t, "setup", "", 0, "UNCHANGED")
	}
}

func TestCanonicalNames(t *testing.T) {
	project(t)
	write(t, team, "risk: {critical: [자료]}")
	check(t, "policy check", `{"action":"read","target":"자료"}`, 2, "DIRECT_APPROVAL_REQUIRED")
}

func TestBranches(t *testing.T) {
	project(t)
	for _, name := range []string{"bad..branch", "feature//bad", "main/", "a/.b", "a.lock/b", "a@{b", "refs/heads/", "end.", "a b", "-option"} {
		check(t, "policy check", `{"action":"commit","target":"`+name+`"}`, 2, "INVALID_REQUEST")
	}
	check(t, "policy check", `{"action":"commit","target":"feat/108-m1-engine"}`, 0, "ALLOW")
}

func TestSetupKeepsLimitsAfterBOM(t *testing.T) {
	for _, input := range []string{"git: {workflow: none}\n", "schema_version: 1\ngit: {workflow: none}\n", "{git: {workflow: none}}"} {
		project(t)
		write(t, team, "\ufeff"+input)
		check(t, "policy check", `{"action":"commit","target":"x"}`, 2, "GIT_DISABLED")
		check(t, "setup", "", 0, "MIGRATE")
		check(t, "policy check", `{"action":"commit","target":"x"}`, 2, "GIT_DISABLED")
		check(t, "setup", "", 0, "UNCHANGED")
	}
}

func TestModelAndBudgetLayers(t *testing.T) {
	home := project(t)
	write(t, filepath.Join(home, ".railcat/config.yaml"), "budget: {calls: 10, seconds: 60}\nmodels: {providers: [anthropic, openai], roles: {worker: openai/a}}")
	write(t, team, "budget: {calls: 20, seconds: 30}\nmodels: {providers: [anthropic, google], roles: {worker: anthropic/b}}")
	check(t, "config", "", 0, `"providers":["anthropic"],"models":{"worker":"anthropic/b"},"budget":{"calls":10,"seconds":30}`)
	write(t, local, "models: {providers: [google]}")
	check(t, "model --role worker --provider anthropic", "", 2, "PROVIDER_NOT_ALLOWED") // nothing left is allowed
	for _, bad := range []string{"models: {roles: {reviwer: a/b}}", "models: {providers: anthropic}", "models: {roles: {worker: 1}}", "budget: {calls: -1}", "budget: {calls: many}"} {
		write(t, local, bad)
		check(t, "config", "", 2, "INVALID_CONFIG")
	}
}

func TestMaxUsageLayers(t *testing.T) {
	home := project(t)
	write(t, filepath.Join(home, team), "models: {max_usage: 80}")
	write(t, team, "models: {max_usage: 100}")
	write(t, local, "models: {max_usage: 90}")
	check(t, "config", "", 0, `"max_usage":80`)
	write(t, local, "models: {max_usage: 1}")
	check(t, "config", "", 0, `"max_usage":1`)
	for _, bad := range []string{"0", "101", "text", "80.0", `"80"`, "null"} {
		write(t, local, "models: {max_usage: "+bad+"}")
		check(t, "config", "", 2, "INVALID_CONFIG")
	}
}

func TestParallelLayers(t *testing.T) {
	home := project(t)
	check(t, "config", "", 0, `"parallel":4`)
	write(t, team, "github: {autoMerge: true, requiredChecks: [check], parallel: 8}")
	check(t, "config", "", 0, `"parallel":8`)
	write(t, filepath.Join(home, ".railcat/config.yaml"), "github: {parallel: 2}")
	check(t, "config", "", 0, `"parallel":2`) // the lowest wins
	for _, bad := range []string{"0", "-1", "many", "1.5", "null"} {
		write(t, local, "github: {parallel: "+bad+"}")
		check(t, "config", "", 2, "INVALID_CONFIG")
	}
}

// macOS file systems treat each pair as one file.
func TestCaseFolding(t *testing.T) {
	project(t)
	write(t, team, "risk: {critical: [secret, straße]}")
	for _, name := range []string{"SECRET", "ſecret", "STRASSE"} {
		check(t, "policy check", `{"action":"read","target":"`+name+`"}`, 2, "DIRECT_APPROVAL_REQUIRED")
	}
	for _, name := range []string{"MAIN", "refs/heads/Main", "maſter"} {
		check(t, "policy check", `{"action":"commit","target":"`+name+`"}`, 2, "PROTECTED_BRANCH")
	}
}

func TestGlobalAudienceDoesNotChangeEngine(t *testing.T) {
	home := project(t)
	global := filepath.Join(home, ".railcat/config.yaml")
	var baseline []string
	for i, audience := range []string{"", "developer", "non-developer", "garbage"} {
		content := "schema_version: 2\n"
		if audience != "" {
			content += "audience: " + audience + "\n"
		}
		write(t, global, content)
		write(t, team, "version: 1\n") // setup migrates it again
		results := []string{}
		for _, test := range []struct{ args, body string }{
			{"config", ""},
			{"policy check", `{"action":"read","target":"docs/a","risk":"low"}`},
			{"policy check", `{"action":"delete-data","target":"prod","risk":"critical"}`},
			{"policy check", `{"action":"deploy","target":"prod"}`},
			{"setup", ""},
		} {
			var out bytes.Buffer
			code := run(strings.Fields(test.args+" --json"), strings.NewReader(test.body), &out)
			results = append(results, string(rune('0'+code))+out.String())
		}
		if i == 0 {
			baseline = results
		} else if strings.Join(results, "\n") != strings.Join(baseline, "\n") {
			t.Fatalf("audience %q changed output: %v != %v", audience, results, baseline)
		}
		if got, err := os.ReadFile(global); err != nil || string(got) != content {
			t.Fatalf("global file changed: %s %v", got, err)
		}
	}
}
