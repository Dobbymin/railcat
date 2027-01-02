package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/Dobbymin/railcat/internal/review"
)

const autopilot = "schema_version: 2\nexecution: {mode: autopilot}\n"

// reviewBox is a sandbox on a branch with a high risk change. Its PATH holds only
// git, cat, sleep and the fake vendor CLIs, so no real one can ever start.
type reviewBox struct {
	sandbox
	fake string
}

func newReviewBox(t *testing.T, config string) reviewBox {
	t.Helper()
	s := newSandbox(t, config)
	fake := t.TempDir()
	for _, tool := range []string{"git", "cat", "sleep", "true", "false"} {
		path, err := exec.LookPath(tool)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(path, filepath.Join(fake, tool)); err != nil {
			t.Fatal(err)
		}
	}
	s.env = append(slices.DeleteFunc(s.env, func(v string) bool { return strings.HasPrefix(v, "PATH=") }), "PATH="+fake, "FAKE="+fake)
	b := reviewBox{s, fake}
	// each writes its answer the way that vendor's CLI does
	b.cli("claude", `cat "$FAKE/answer"`)
	b.cli("codex", `while [ $# -gt 0 ]; do [ "$1" = --output-last-message ] && out=$2; shift; done; cat "$FAKE/answer" > "$out"`)
	b.cli("agy", `cat "$FAKE/answer"`)
	b.answer(`{"findings":[],"resolutions":[]}`)
	s.git("switch", "-q", "-c", "feat/x")
	if err := os.Mkdir(filepath.Join(s.dir, "auth"), 0700); err != nil {
		t.Fatal(err)
	}
	b.commit("auth/login.go", "package auth\n")
	return b
}

func (b reviewBox) cli(name, body string) {
	b.t.Helper()
	script := "#!/bin/sh\necho " + name + " >> \"$FAKE/started\"\nprintf '%s\\n' \"$@\" > \"$FAKE/args\"\ncat > \"$FAKE/stdin\"\n" + body + "\n"
	if err := os.WriteFile(filepath.Join(b.fake, name), []byte(script), 0700); err != nil {
		b.t.Fatal(err)
	}
}

func (b reviewBox) answer(content string) {
	b.t.Helper()
	if err := os.WriteFile(filepath.Join(b.fake, "answer"), []byte(content), 0600); err != nil {
		b.t.Fatal(err)
	}
}

func (b reviewBox) read(name string) string {
	content, _ := os.ReadFile(filepath.Join(b.fake, name))
	return string(content)
}

func (b reviewBox) commit(name, content string) {
	b.t.Helper()
	b.write(name, content)
	b.git("add", "-A")
	b.git("commit", "-q", "-m", name)
}

// run checks the reason code. Only "OK" and "ELIGIBLE" may exit 0.
func (b reviewBox) run(stdin, code string, args ...string) review.Response {
	b.t.Helper()
	cmd := b.command(append([]string{"review", args[0], "--json"}, args[1:]...)...)
	cmd.Stdin = strings.NewReader(stdin)
	out, _ := cmd.Output()
	var r review.Response
	if err := json.Unmarshal(out, &r); err != nil {
		b.t.Fatal(err, args, string(out))
	}
	ok := code == "OK" || code == "ELIGIBLE" || code == "LISTED"
	if r.Code != code || (cmd.ProcessState.ExitCode() == 0) != ok {
		b.t.Fatalf("%v: got %s exit %d, want %s (%+v)", args, r.Code, cmd.ProcessState.ExitCode(), code, r)
	}
	return r
}

func (b reviewBox) check() {
	b.t.Helper()
	b.want("OK", "run", "--check", "unit", "--", "true")
}

func (b reviewBox) cross(code string, more ...string) review.Response {
	b.t.Helper()
	return b.run("", code, append([]string{"cross", "--author", "anthropic", "--provider", "openai"}, more...)...)
}

func (b reviewBox) record(code, input string) review.Response {
	b.t.Helper()
	return b.run(input, code, "record", "--author", "anthropic", "--reviewer", "anthropic")
}

// gate wants exactly these reasons, each matched by its prefix.
func (b reviewBox) gate(reasons []string, more ...string) review.Response {
	b.t.Helper()
	code := "ELIGIBLE"
	if len(reasons) > 0 {
		code = "NOT_ELIGIBLE"
	}
	r := b.run("", code, append([]string{"gate", "--author", "anthropic", "--require", "unit"}, more...)...)
	ok := len(r.Reasons) == len(reasons)
	for _, want := range reasons {
		ok = ok && slices.ContainsFunc(r.Reasons, func(got string) bool { return strings.HasPrefix(got, want) })
	}
	if !ok {
		b.t.Fatalf("reasons %v, want %v", r.Reasons, reasons)
	}
	return r
}

const p1 = `{"findings":[{"grade":"P1","location":"auth/login.go:1","summary":"empty password accepted","evidence":"login(\"\") returns ok","violates_contract":false}],"resolutions":[]}`

// T07: a missing cross check, a skipped check and an open P1 never pass, and
// neither does evidence about older content.
func TestMergeGate(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")

	// nothing yet
	b.gate([]string{"CHECK_MISSING:unit", "NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"})
	b.run("", "NOT_ELIGIBLE", "gate", "--author", "anthropic")
	b.run("", "NOT_ELIGIBLE", "gate", "--author", "anthropic", "--require", "")

	// a separate agent of the same vendor is not enough for a high risk change
	b.check()
	b.record("OK", `{"findings":[]}`)
	if r := b.gate([]string{"NO_CROSS_VENDOR_REVIEW"}); r.Risk != "high" {
		t.Fatal(r.Risk)
	}
	b.run("", "SAME_VENDOR", "cross", "--author", "anthropic", "--provider", "anthropic", "--model", "claude-other")
	b.run("", "PROVIDER_NOT_APPROVED", "cross", "--author", "anthropic", "--provider", "google", "--model", "gemini-x")
	if started := b.read("started"); started != "" {
		t.Fatal("started without approval: ", started)
	}

	// the fully satisfied case, so that the test can fail the other way too
	r := b.cross("OK")
	if r.Review.Source != "observed" || r.Review.Result != "PASS" {
		t.Fatalf("%+v", r.Review)
	}
	args := b.read("args")
	if !strings.Contains(args, "--sandbox\nread-only\n") || !strings.Contains(args, "--disable\nshell_tool\n") || strings.Contains(args, "dangerously") {
		t.Fatal(args)
	}
	if !strings.Contains(b.read("stdin"), "+package auth") {
		t.Fatal(b.read("stdin"))
	}
	b.gate(nil)
	b.gate(nil, "--risk", "low") // a lower claim changes nothing
	b.gate([]string{"DIRECT_APPROVAL_REQUIRED"}, "--risk", "critical")
	b.gate(nil, "--base", "HEAD") // cannot narrow what is judged

	b.want("OK", "record", "--check", "unit", "--result", "SKIPPED", "--reason", "no time")
	// an observed pass cannot be replaced by a claim, but a skip holds the gate
	b.gate([]string{"CHECK_SKIPPED:unit"})
	b.check()

	// new content: earlier evidence and reviews do not carry over
	b.write("auth/login.go", "package auth\n// edit\n")
	b.gate([]string{"UNCOMMITTED_CHANGES", "CHECK_STALE:unit", "NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"})
	b.commit("auth/login.go", "package auth\n// edit\n")
	b.gate([]string{"CHECK_STALE:unit", "NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"})
	b.check()

	// an open P1 blocks, and does not vanish with a later review or commit
	b.answer(p1)
	found := b.cross("OK")
	if found.Review.Result != "CHANGES_REQUESTED" || len(found.Open) != 1 {
		t.Fatalf("%+v", found)
	}
	b.gate([]string{"OPEN_P1:"})
	b.answer(`{"findings":[],"resolutions":[]}`)
	b.cross("OK")
	b.commit("auth/other.go", "package auth\n")
	b.check()
	b.cross("ROUNDS_EXHAUSTED") // rounds 1 to 3 are used up and the P1 is open
	b.gate([]string{"NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW", "OPEN_P1:"})
	b.git("branch", "-m", "feat/renamed")
	b.cross("ROUNDS_EXHAUSTED")
}

func TestAudienceDoesNotChangeTheGate(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	global := filepath.Join(b.home, ".railcat", "config.yaml")
	if err := os.MkdirAll(filepath.Dir(global), 0700); err != nil {
		t.Fatal(err)
	}
	b.check()
	for _, audience := range []string{"", "audience: developer\n", "audience: non-developer\n", "audience: garbage\n"} {
		if err := os.WriteFile(global, []byte("schema_version: 2\n"+audience), 0600); err != nil {
			t.Fatal(err)
		}
		if r := b.gate([]string{"NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"}); r.Risk != "high" {
			t.Fatal(audience, r.Risk)
		}
		b.gate([]string{"NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW", "DIRECT_APPROVAL_REQUIRED"}, "--risk", "critical")
	}
}

func TestFindingsCloseOnlyThroughReview(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai, anthropic]}\n")
	b.answer(p1)
	id := b.cross("OK").Open[0].ID
	b.check()
	close := func(action, reason string) string {
		v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: action, Reason: reason}}})
		return string(v)
	}
	b.record("OBSERVED_FINDING", close("dismissed", "not real"))
	b.answer(close("fixed", ""))
	b.cross("NOT_CHANGED") // the same content cannot have been fixed
	if sent := b.read("stdin"); !strings.Contains(sent, `"id":1,`) || !strings.Contains(sent, "empty password accepted") {
		t.Fatal("the next reviewer did not get the open finding: ", sent)
	}
	// the author's vendor cannot dismiss what was found in its own work
	b.answer(close("dismissed", "not real"))
	b.run("", "SAME_VENDOR", "cross", "--author", "google", "--provider", "anthropic")
	b.answer(close("fixed", ""))
	b.gate([]string{"OPEN_P1:"})
	b.commit("auth/login.go", "package auth\n// fixed\n")
	b.check()
	b.cross("OK")
	b.gate(nil)

	b.record("INVALID_FINDINGS", `{}`)
	b.record("INVALID_FINDINGS", `{"findings":[],"approved":true}`)
	b.record("INVALID_FINDINGS", `{"findings":[{"grade":"P1","summary":"s","location":"","evidence":""}]}`)
	b.record("INVALID_FINDINGS", `{"findings":[{"grade":"P2","summary":"s","location":"a","evidence":"e"}]}`)
	// subjective P2 and P3 do not block, and stored text is masked
	r := b.record("OK", `{"findings":[{"grade":"P2","summary":"password=hunter2secret","location":"a","evidence":"e","violates_contract":false},{"grade":"P3","summary":"naming"}]}`)
	if r.Review.Result != "PASS" || strings.Contains(r.Open[0].Summary, "hunter2secret") {
		t.Fatalf("%+v", r)
	}
	b.gate(nil)
	own := b.record("OK", `{"findings":[{"grade":"P0","summary":"s","location":"a","evidence":"e"}]}`)
	id = own.Open[len(own.Open)-1].ID
	b.gate([]string{"OPEN_P0:"})
	b.record("REASON_REQUIRED", close("dismissed", " "))
	b.record("OK", close("dismissed", "the guard above returns first"))
	b.gate([]string{"REVIEW_OUTDATED"}) // the other vendor looked before the P0
	b.answer(`{"findings":[],"resolutions":[]}`)
	b.cross("OK")
	b.gate(nil)
}

func TestCrossReviewFailuresAreBlocked(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai, anthropic, google]}\n")
	b.check()
	blocked := []string{"NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"}
	from := func(code, author, provider string, more ...string) review.Response {
		t.Helper()
		return b.run("", code, append([]string{"cross", "--author", author, "--provider", provider}, more...)...)
	}
	other := newReviewBox(t, autopilot+"models: {providers: [anthropic]}\n") // written by openai
	for _, garbage := range []string{"", "looks good", `{"findings":[]}`, `{"findings":[],"resolutions":[],"verdict":"PASS"}`} {
		b.answer(garbage)
		if r := b.cross("OUTPUT_INVALID"); r.Review == nil || r.Review.Result != "BLOCKED" {
			t.Fatalf("%+v", r)
		}
	}
	// claude and agy wrap the answer, and an error envelope is not a review
	other.answer(`{"type":"result","subtype":"success","is_error":true,"structured_output":{"findings":[],"resolutions":[]}}`)
	other.run("", "OUTPUT_INVALID", "cross", "--author", "openai", "--provider", "anthropic")
	b.answer(`{"event":"result","result":{"status":"ERROR","structured_output":{"findings":[],"resolutions":[]}}}`)
	from("OUTPUT_INVALID", "anthropic", "google", "--model", "gemini-x")
	// agy also serves Claude: that would be no cross check
	from("MODEL_UNSUPPORTED", "anthropic", "google")
	from("MODEL_UNSUPPORTED", "anthropic", "google", "--model", "claude-sonnet-5-5-low")
	b.cli("codex", "false")
	b.cross("CLI_FAILED")
	b.cli("codex", "kill -9 $$")
	b.cross("CLI_FAILED")
	b.cli("codex", "sleep 30")
	b.cross("CLI_TIMEOUT", "--timeout", "200ms")
	os.Remove(filepath.Join(b.fake, "codex"))
	b.cross("CLI_MISSING")
	b.gate(blocked)

	other.answer(`{"type":"result","subtype":"success","is_error":false,"structured_output":{"findings":[],"resolutions":[]}}`)
	other.run("", "OK", "cross", "--author", "openai", "--provider", "anthropic")
	b.answer("{\"event\":\"init\"}\n" + `{"event":"result","result":{"status":"SUCCESS","structured_output":{"findings":[],"resolutions":[]}}}`)
	from("OK", "anthropic", "google", "--model", "gemini-x")

	os.Remove(filepath.Join(b.fake, "started"))
	b.commit("big.txt", strings.Repeat("a\n", 150<<10))
	b.cross("DIFF_TOO_LARGE")
	b.git("reset", "-q", "--hard", "HEAD~1")
	b.write(".env", "TOKEN=x\n")
	from("SECRET_FILE", "anthropic", "google", "--model", "gemini-x")
	os.Remove(filepath.Join(b.dir, ".env"))
	b.write("notes.txt", "-----BEGIN RSA PRIVATE KEY-----\nabc\n")
	from("SECRET_CONTENT", "anthropic", "google", "--model", "gemini-x")
	os.Remove(filepath.Join(b.dir, "notes.txt"))
	// the rules under review cannot approve themselves
	b.write(".railcat/config.yaml", autopilot+"models: {providers: [openai, anthropic, google]}\nreview: {max_rounds: 99}\n")
	from("CONFIG_CHANGED", "anthropic", "openai")
	b.gate([]string{"CONFIG_CHANGED", "UNCOMMITTED_CHANGES", "CHECK_STALE:unit", "NO_INDEPENDENT_REVIEW", "NO_CROSS_VENDOR_REVIEW"})
	if started := b.read("started"); started != "" {
		t.Fatal("sent: ", started)
	}
}

// Nothing is approved that was not named, and only autopilot merges alone.
func TestUnstatedApprovalAndModes(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, "schema_version: 2\n")
	b.cross("PROVIDER_NOT_APPROVED")
	if b.read("started") != "" {
		t.Fatal("sent code without approval")
	}
	b.check()
	b.record("OK", `{"findings":[]}`)
	b.gate([]string{"USER_APPROVAL_REQUIRED", "NO_CROSS_VENDOR_REVIEW"})
	b.git("switch", "-q", "--detach")
	b.run("", "NOT_ELIGIBLE", "gate", "--author", "anthropic", "--require", "unit")
}

// Deleted and renamed files count for risk, and a role setting is never replaced.
func TestRiskFollowsDeletionsAndRenames(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai], roles: {reviewer: anthropic/claude-opus}}\n")
	if r := b.cross("PROVIDER_NOT_ALLOWED"); !strings.Contains(r.Detail, "anthropic/claude-opus") {
		t.Fatalf("%+v", r)
	}
	// an ordinary change needs a separate agent only
	change := func(command ...string) {
		t.Helper()
		b.git("switch", "-q", "main")
		b.git("switch", "-q", "-C", "feat/y")
		b.git(command...)
		b.git("commit", "-q", "-m", "change")
		b.check()
		b.record("OK", `{"findings":[]}`)
	}
	b.git("switch", "-q", "main")
	b.commit("plain.go", "package main\n")
	change("rm", "-q", "plain.go")
	if r := b.gate(nil); r.Risk != "medium" {
		t.Fatal(r.Risk)
	}
	b.git("switch", "-q", "main")
	b.git("merge", "-q", "feat/x")
	for _, command := range [][]string{{"mv", "auth/login.go", "login.go"}, {"rm", "-q", "auth/login.go"}} {
		change(command...)
		if r := b.gate([]string{"NO_CROSS_VENDOR_REVIEW"}); r.Risk != "high" {
			t.Fatal(command, r.Risk)
		}
	}
}

// an ordinary reported P1 on the sandbox's high risk file
func (b reviewBox) open(want ...string) {
	b.t.Helper()
	b.check()
	b.record("OK", `{"findings":[]}`)
	b.gate(append([]string{"NO_CROSS_VENDOR_REVIEW"}, want...))
}

func (b reviewBox) edit(content string) {
	b.t.Helper()
	if err := os.MkdirAll(filepath.Join(b.dir, "auth"), 0700); err != nil {
		b.t.Fatal(err)
	}
	b.write("auth/login.go", content)
}

func TestFindingsFollowTheWork(t *testing.T) {
	t.Parallel()
	for name, move := range map[string]func(reviewBox){
		"uncommitted on main, then a branch": func(b reviewBox) {
			b.git("switch", "-q", "main")
			b.edit("package auth\n// wip\n")
			b.record("OK", p1)
			b.git("switch", "-q", "-c", "feat/moved")
			b.commit("auth/login.go", "package auth\n// wip\n")
		},
		"renamed and amended": func(b reviewBox) {
			b.record("OK", p1)
			b.git("branch", "-m", "feat/moved")
			b.git("commit", "-q", "--amend", "-m", "again")
		},
		"uncommitted on a branch, then another": func(b reviewBox) {
			b.git("switch", "-q", "main")
			b.git("switch", "-q", "-c", "feat/a")
			b.edit("package auth\n// wip\n")
			b.record("OK", p1)
			b.git("switch", "-q", "-c", "feat/moved")
			b.commit("auth/login.go", "package auth\n// wip\n")
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := newReviewBox(t, autopilot)
			move(b)
			b.open("OPEN_P1:")
		})
	}
}

func TestFindingsOfOtherBranches(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot)
	id := b.record("OK", p1).Open[0].ID
	branch := func(name string) {
		t.Helper()
		b.git("switch", "-q", "main")
		b.git("switch", "-q", "-c", name)
		b.edit("package auth\n// " + name + "\n")
		b.commit("auth/login.go", "package auth\n// "+name+"\n")
	}
	resolve := func(action string) {
		t.Helper()
		v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: action, Reason: "not in this code"}}})
		b.record("OK", string(v))
	}
	// a branch that shares no file is not blocked
	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/unrelated")
	b.commit("plain.go", "package main\n")
	b.check()
	b.record("OK", `{"findings":[]}`)
	b.gate(nil)
	// one that does is, and what it decides holds for itself only
	branch("feat/b")
	b.open("OPEN_P1:")
	resolve("dismissed")
	b.gate([]string{"NO_CROSS_VENDOR_REVIEW"})
	branch("feat/c") // each branch from the same base decides for itself
	b.open("OPEN_P1:")
	resolve("dismissed")
	b.gate([]string{"NO_CROSS_VENDOR_REVIEW"})
	b.git("switch", "-q", "feat/x")
	b.open("OPEN_P1:")
	// closed where it was found and merged, a later branch still decides once
	b.commit("auth/login.go", "package auth\n// fixed\n")
	resolve("fixed")
	b.git("switch", "-q", "main")
	b.git("merge", "-q", "--squash", "feat/x")
	b.git("commit", "-q", "-m", "squashed")
	branch("feat/later")
	b.open("OPEN_P1:")
	resolve("dismissed")
	b.open()
}

// Moving the work does not let the author's vendor dismiss what was found in it.
func TestMovedFindingKeepsItsAuthor(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai, anthropic]}\n")
	b.answer(p1)
	id := b.cross("OK").Open[0].ID
	b.git("branch", "-m", "feat/moved")
	b.git("commit", "-q", "--amend", "-m", "again")
	v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "dismissed", Reason: "no"}}})
	b.answer(`{"type":"result","subtype":"success","is_error":false,"structured_output":` + string(v) + `}`)
	b.run("", "SAME_VENDOR", "cross", "--author", "google", "--provider", "anthropic")
}

// Fake secrets are put together here, so that this file can itself be reviewed.
func TestSecretsAreNotSent(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	header := "-----BEGIN " + "PRIVATE KEY-----"
	pgp := "-----BEGIN PGP " + "PRIVATE KEY BLOCK-----"
	body := "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIB"
	for _, content := range []string{
		`{"private_key": "` + header + `\n` + body + `\n"}`,
		`key := "` + header + `\n" +` + "\n\t\"" + body + `"`,
		`KEY='` + pgp + `\n\nlQOY` + body + `'`,
		`KEY="` + header + `\r\nProc-Type: 4,ENCRYPTED\r\n\r\n` + body + `"`,
		pgp + "\nVersion: 1\n\n" + body,
		"id: " + "AKIA" + "ABCDEFGHIJKLMNOP",
		"t = " + "ghp_" + strings.Repeat("a1", 18),
		"xox" + "b-1234567890-abcdefghij",
		"AIza" + strings.Repeat("b2", 17),
		"sk-" + "ant-api03-" + strings.Repeat("c3", 12),
	} {
		b.write("notes.txt", content+"\n")
		b.cross("SECRET_CONTENT")
	}
	os.Remove(filepath.Join(b.dir, "notes.txt"))
	for _, name := range []string{"service-account.json", "my-service_account.json", "app-firebase-adminsdk-x.json"} {
		b.write(name, "{}\n")
		b.cross("SECRET_FILE")
		os.Remove(filepath.Join(b.dir, name))
	}
	if started := b.read("started"); started != "" {
		t.Fatal("sent: ", started)
	}
	// code that only names a header or a setting is still reviewed
	b.write("mask.go", "var re = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----`)\n"+
		`printf -- '`+header+`\nkeysecret\n-----END PRIVATE KEY-----\n';`+"\n"+`x := "token=abc123" // risk-aware-execution`+"\n")
	b.cross("OK")

	// what an earlier review stored is what is sent later: masked, but for a plain location
	token := "ghp_" + strings.Repeat("a1", 18)
	input, _ := json.Marshal(map[string]any{"findings": []map[string]any{
		{"grade": "P1", "location": "auth/token.go:12", "summary": "leaks " + token, "evidence": pgp + "\n" + body},
		{"grade": "P3", "location": token + ".go:1", "summary": "s"},
	}})
	r := b.record("OK", string(input))
	if r.Open[0].Location != "auth/token.go:12" || strings.Contains(r.Open[1].Location, token) {
		t.Fatalf("%+v", r.Open)
	}
	b.commit("mask.go", "package main\n")
	b.cross("OK")
	sent := b.read("stdin")
	if !strings.Contains(sent, "auth/token.go:12") || strings.Contains(sent, token) || strings.Contains(sent, body) {
		t.Fatal(sent)
	}
}

// A PASS nobody observed does not merge anything by itself.
func TestReportedPassDoesNotMerge(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	b.want("OK", "record", "--check", "unit", "--result", "PASS")
	b.cross("OK")
	b.gate([]string{"CHECK_REPORTED:unit"})
	b.want("OK", "record", "--check", "unit", "--result", "NOT_APPLICABLE", "--reason", "server only")
	b.gate([]string{"CHECK_REPORTED:unit"})
	b.check()
	b.gate(nil)
}

// After a merge, a branch that changes the same file sees a closed finding again
// and closes it once in its own review, wherever it was closed before.
func TestClosedFindingAfterAMerge(t *testing.T) {
	t.Parallel()
	for name, move := range map[string]func(reviewBox){
		"from main": func(b reviewBox) {
			b.git("switch", "-q", "main")
			b.edit("package auth\n// wip\n")
			b.record("OK", p1)
			b.git("switch", "-q", "-c", "feat/moved")
			b.commit("auth/login.go", "package auth\n// wip\n")
		},
		"not moved": func(b reviewBox) { b.record("OK", p1) },
		"renamed and amended": func(b reviewBox) {
			b.record("OK", p1)
			b.git("branch", "-m", "feat/moved")
			b.git("commit", "-q", "--amend", "-m", "again")
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := newReviewBox(t, autopilot)
			move(b)
			b.commit("auth/login.go", "package auth\n// fixed\n")
			id := b.run("", "LISTED", "status").Open[0].ID
			v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
			b.record("OK", string(v))
			b.git("switch", "-q", "main")
			b.git("merge", "-q", "--squash", "@{-1}")
			b.git("commit", "-q", "-m", "squashed")
			b.git("switch", "-q", "-c", "feat/later")
			b.commit("auth/login.go", "package auth\n// later\n")
			b.open("OPEN_P1:")
			b.record("OK", string(v))
			b.open()
		})
	}
}

// Another branch deciding "not in this code" does not close a finding for the
// branch that holds the code, also after that one is rebased.
func TestOtherBranchCannotCloseAMovedFinding(t *testing.T) {
	t.Parallel()
	for name, move := range map[string]func(b reviewBox, form func(string)){
		"from main": func(b reviewBox, form func(string)) {
			form("moved")
			b.record("OK", p1)
			b.git("switch", "-q", "-c", "feat/moved")
			b.commit("src/form.go", "package src // moved\n")
		},
		"renamed and amended": func(b reviewBox, form func(string)) {
			b.git("switch", "-q", "-c", "feat/a")
			form("moved")
			b.commit("src/form.go", "package src // moved\n")
			b.record("OK", p1)
			b.git("branch", "-m", "feat/moved")
			b.git("commit", "-q", "--amend", "-m", "again")
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := newReviewBox(t, autopilot)
			form := func(content string) {
				if err := os.MkdirAll(filepath.Join(b.dir, "src"), 0700); err != nil {
					t.Fatal(err)
				}
				b.write("src/form.go", "package src // "+content+"\n")
			}
			look := func(want ...string) {
				t.Helper()
				b.check()
				b.record("OK", `{"findings":[]}`)
				b.gate(want)
			}
			b.git("switch", "-q", "main")
			move(b, form)

			b.git("switch", "-q", "main")
			b.git("switch", "-q", "-c", "feat/y")
			form("y")
			b.commit("src/form.go", "package src // y\n")
			look("OPEN_P1:")
			id := b.run("", "LISTED", "status").Open[0].ID
			v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "dismissed", Reason: "not here"}}})
			b.record("OK", string(v))
			b.gate(nil) // for itself it is closed

			b.git("switch", "-q", "feat/moved")
			look("OPEN_P1:")
			b.git("switch", "-q", "main")
			b.git("merge", "-q", "feat/y")
			b.git("switch", "-q", "feat/moved")
			b.git("rebase", "-q", "-X", "theirs", "main")
			look("OPEN_P1:")
		})
	}
}

// A finding stays where it was seen open, whatever base that was on, and with
// work that merged the branch which closed it for itself.
func TestClosingElsewhereDoesNotReachAReviewedBranch(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot)
	look := func(want ...string) {
		t.Helper()
		b.check()
		b.record("OK", `{"findings":[]}`)
		b.gate(want)
	}
	b.git("switch", "-q", "main")
	b.write("form.go", "package src // moved\n")
	b.record("OK", p1)
	b.git("stash", "-q", "-u")
	b.commit("other.go", "package src\n") // main moves on before the work gets a branch
	b.git("switch", "-q", "-c", "feat/moved")
	b.git("stash", "pop", "-q")
	b.commit("form.go", "package src // moved\n")
	look("OPEN_P1:")

	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/y")
	b.commit("form.go", "package src // y\n")
	id := b.run("", "LISTED", "status").Open[0].ID
	v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "dismissed", Reason: "not here"}}})
	b.record("OK", string(v))

	b.git("switch", "-q", "feat/moved")
	look("OPEN_P1:")
	b.git("merge", "-q", "-X", "ours", "feat/y")
	look("OPEN_P1:")
}

// Work that moved onto a newer base and has no review there yet keeps its
// finding when another branch closes it for itself.
func TestClosingElsewhereDoesNotReachUnreviewedWork(t *testing.T) {
	t.Parallel()
	for name, move := range map[string]func(reviewBox){
		"from main": func(b reviewBox) {
			b.write("form.go", "package src // moved\n")
			b.record("OK", p1)
			b.git("stash", "-q", "-u")
			b.commit("other.go", "package src\n")
			b.git("switch", "-q", "-c", "feat/moved")
			b.git("stash", "pop", "-q")
			b.commit("form.go", "package src // moved\n")
		},
		"renamed and rebased": func(b reviewBox) {
			b.git("switch", "-q", "-c", "feat/a")
			b.commit("form.go", "package src // moved\n")
			b.record("OK", p1)
			b.git("switch", "-q", "main")
			b.commit("other.go", "package src\n")
			b.git("switch", "-q", "feat/a")
			b.git("branch", "-m", "feat/moved")
			b.git("rebase", "-q", "main")
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := newReviewBox(t, autopilot)
			b.git("switch", "-q", "main")
			move(b)
			b.git("switch", "-q", "main")
			b.git("switch", "-q", "-c", "feat/y")
			b.commit("form.go", "package src // y\n")
			id := b.run("", "LISTED", "status").Open[0].ID
			v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "dismissed", Reason: "not here"}}})
			b.record("OK", string(v))
			b.git("switch", "-q", "feat/moved")
			b.check()
			b.record("OK", `{"findings":[]}`)
			b.gate([]string{"OPEN_P1:"})
		})
	}
}

// A fix on the branch where a finding was made does not clear a copy of the code
// elsewhere, neither before the fix is merged nor when the copy overrides it.
func TestFixDoesNotClearACopy(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot)
	look := func(want ...string) {
		t.Helper()
		b.check()
		b.record("OK", `{"findings":[]}`)
		b.gate(want)
	}
	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/a")
	b.commit("form.go", "package src // bug\n")
	id := b.record("OK", p1).Open[0].ID
	b.git("switch", "-q", "main")
	b.commit("other.go", "package src\n")
	for _, name := range []string{"feat/copy", "feat/late", "feat/edited"} {
		b.git("switch", "-q", "-c", name, "main")
		b.git("checkout", "-q", "feat/a", "--", "form.go")
		if name == "feat/edited" {
			b.write("form.go", "package src // bug, and a word\n")
			b.git("add", "-A")
		}
		b.git("commit", "-q", "-m", "copy")
	}
	b.git("switch", "-q", "feat/a")
	b.commit("form.go", "package src // fixed\n")
	v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
	b.record("OK", string(v))
	b.commit("form.go", "package src // fixed, and polished\n") // what lands is a later reviewed version
	look()
	b.git("switch", "-q", "feat/copy")
	look("OPEN_P1:")

	b.git("switch", "-q", "main")
	b.git("merge", "-q", "--squash", "feat/a")
	b.git("commit", "-q", "-m", "squashed")
	for _, name := range []string{"feat/copy", "feat/late", "feat/edited"} { // only the first has a review
		b.git("switch", "-q", name)
		b.git("rebase", "-q", "-X", "theirs", "main")
		look("OPEN_P1:")
	}
	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/next")
	b.commit("form.go", "package src // next\n")
	look("OPEN_P1:")
	b.record("OK", string(v))
	b.gate(nil)
}

// Going back to content that was not accepted needs a new decision.
func TestUndoneFixIsNotAccepted(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot)
	look := func(want ...string) {
		t.Helper()
		b.check()
		b.record("OK", `{"findings":[]}`)
		b.gate(want)
	}
	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/a")
	b.commit("form.go", "package src // bug\n")
	id := b.record("OK", p1).Open[0].ID
	v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
	fix := func() {
		t.Helper()
		b.commit("form.go", "package src // fixed\n")
		b.record("OK", string(v))
		b.check()
		b.gate(nil)
	}
	b.git("commit", "-q", "--amend", "-m", "same content")
	b.record("NOT_CHANGED", string(v))
	fix()
	b.git("revert", "--no-edit", "HEAD")
	look("OPEN_P1:")
	b.git("reset", "-q", "--hard", "HEAD~2")
	b.check()
	b.gate([]string{"OPEN_P1:", "NO_INDEPENDENT_REVIEW"})

	// the same on a branch that has the finding from another one
	b.git("switch", "-q", "-c", "feat/b", "main")
	b.commit("form.go", "package src // bug, copied\n")
	look("OPEN_P1:")
	fix()
	b.git("reset", "-q", "--hard", "HEAD~1")
	b.check()
	b.gate([]string{"OPEN_P1:"})

	// an earlier commit that once passed still has what was found later
	b.git("switch", "-q", "-c", "feat/c", "main")
	b.commit("c.go", "package src // bug\n")
	look()
	b.commit("d.go", "package src\n")
	id = b.record("OK", p1).Open[0].ID
	v, _ = json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
	b.commit("c.go", "package src // fixed\n")
	b.record("OK", string(v))
	look()
	b.git("branch", "feat/c-copy", "HEAD~1")
	b.git("switch", "-q", "feat/c-copy")
	b.git("branch", "-M", "feat/c") // another branch under the name that closed it
	b.check()
	b.gate([]string{"OPEN_P1:"})
	b.git("reset", "-q", "--hard", "HEAD~1")
	b.check()
	b.gate([]string{"OPEN_P1:"})

	// closed on a commit before the code, then forward to one that passed earlier
	b.git("switch", "-q", "-c", "feat/d", "main")
	b.commit("before.go", "package src\n")
	b.commit("e.go", "package src // bug\n")
	look()
	b.commit("f.go", "package src\n")
	id = b.record("OK", p1).Open[0].ID
	v, _ = json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
	b.git("reset", "-q", "--hard", "HEAD~2")
	b.record("OK", string(v))
	b.git("reset", "-q", "--hard", "feat/d@{1}")
	b.git("reset", "-q", "--hard", "HEAD~1")
	b.check()
	b.gate([]string{"REVIEW_OUTDATED"})
	look() // a new review of it decides
}

// The other vendor too has to pass the content after the last blocking finding.
func TestOldCrossReviewIsNotEnough(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	b.git("switch", "-q", "main")
	b.git("switch", "-q", "-c", "feat/a")
	b.commit("before.go", "package src\n")
	b.edit("package auth // bug\n")
	b.commit("auth/login.go", "package auth // bug\n")
	b.cross("OK")
	b.commit("other.go", "package src\n")
	b.answer(p1)
	id := b.cross("OK").Open[0].ID
	v, _ := json.Marshal(review.Input{Findings: []review.Finding{}, Resolutions: []review.Resolution{{ID: id, Action: "fixed"}}})
	b.answer(string(v))
	b.git("reset", "-q", "--hard", "HEAD~2")
	b.cross("OK")
	b.git("reset", "-q", "--hard", "feat/a@{1}")
	b.git("reset", "-q", "--hard", "HEAD~1")
	b.check()
	b.record("OK", `{"findings":[]}`)
	b.gate([]string{"REVIEW_OUTDATED"})
	b.answer(`{"findings":[],"resolutions":[]}`)
	b.cross("OK")
	b.gate(nil)
}

// A merge that deploys needs its own approval, whatever else passed.
func TestGateStopsDeployOnMerge(t *testing.T) {
	t.Parallel()
	b := newReviewBox(t, autopilot+"models: {providers: [openai]}\n")
	ready := func() {
		b.check()
		b.record("OK", `{"findings":[]}`)
		b.cross("OK")
	}
	ready()
	b.gate(nil)
	b.commit("a.txt", "1")
	if err := os.MkdirAll(filepath.Join(b.dir, ".github/workflows"), 0700); err != nil {
		t.Fatal(err)
	}
	b.commit(".github/workflows/deploy.yml", "on:\n  push:\n    branches: [main]\njobs:\n  a:\n    environment: production\n")
	ready()
	b.gate([]string{"DEPLOY_APPROVAL_REQUIRED:.github/workflows/deploy.yml"})
	b.commit(".github/workflows/deploy.yml", "on:\n  workflow_dispatch:\njobs:\n  a:\n    environment: production\n")
	ready()
	b.gate(nil)
}
