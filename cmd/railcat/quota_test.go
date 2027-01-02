package main

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/execution"
)

func TestQuota(t *testing.T) {
	s := newSandbox(t, "models: {providers: [openai, anthropic]}\n")
	dir := t.TempDir()
	s.env = append(s.env, "PATH="+dir, "FAKE="+dir, execution.UnattendedEnv+"=scheduled", "TZ=Asia/Seoul")
	fake := func(name, body string) {
		t.Helper()
		script := `#!/bin/sh
echo "$*" >> "$FAKE/` + name + `.calls"
echo installation-private >&2
` + body
		if err := os.WriteFile(filepath.Join(dir, name), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	check := func(args string, want ...string) {
		t.Helper()
		cmd := s.command(strings.Fields("quota " + args)...)
		cmd.Stderr = nil
		out, err := cmd.CombinedOutput()
		got := string(out)
		if err != nil || strings.Contains(got, "private") {
			t.Fatal(args, err, got)
		}
		for _, w := range want {
			if !strings.Contains(got, w) {
				t.Error(args, w, got)
			}
		}
	}
	fake("codex", `[ "$*" = app-server ] || exit 1
read -r first && read -r second && read -r third || exit 1
[ "$first" = '{"id":1,"method":"initialize","params":{"clientInfo":{"name":"railcat","version":"dev"}}}' ] || exit 1
[ "$second" = '{"method":"initialized"}' ] || exit 1
[ "$third" = '{"id":2,"method":"account/rateLimits/read","params":{"excludeResetCreditDetails":true}}' ] || exit 1
echo '{"id":1,"result":{"accountId":"account-private"}}'
exec 3<&0 # dash gives a background job /dev/null as its stdin
( read -r line <&3 || : > "$FAKE/eof" ) &
/bin/sleep 0.05
[ ! -f "$FAKE/eof" ] || exit 1
printf '%s' '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":'
/bin/sleep 0.05
[ ! -f "$FAKE/eof" ] || exit 1
echo '63.125,"resetsAt":1798867692}},"activity":"activity-private"}}'
wait
exit 1`)
	fake("claude", `[ "$1" = --version ] && echo '2.1.272 (Claude Code)'`)
	fake("agy", "exit 1")
	fake("gemini", "exit 1")
	check("", "codex primary scope=all used=63.13%", "+09:00", "claude USAGE_UNAVAILABLE unknown (확인 불가)", "agy PROVIDER_NOT_ALLOWED", "gemini PROVIDER_NOT_ALLOWED")
	if _, err := os.Stat(filepath.Join(dir, "eof")); err != nil {
		t.Fatal(err)
	}
	calls, err := os.ReadFile(filepath.Join(dir, "claude.calls"))
	if err != nil || string(calls) != "--version\n" {
		t.Fatal(err, string(calls))
	}
	for _, name := range []string{"agy", "gemini"} {
		if _, err := os.Stat(filepath.Join(dir, name+".calls")); !os.IsNotExist(err) {
			t.Fatal(name, err)
		}
	}
	fake("claude", `if [ "$1" = --version ]; then echo '2.1.273 (Claude Code)'; exit; fi
[ "$*" = '-p --input-format stream-json --output-format stream-json --verbose --safe-mode --strict-mcp-config --no-session-persistence --tools ' ] || exit 1
read -r line
[ "$line" = '{"type":"user","message":{"role":"user","content":"/usage"},"parent_tool_use_id":null,"session_id":""}' ] || exit 1
echo '{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":93}]}},"accountId":"account-private"}'`)
	check("--cli claude --json", `"state":"OK"`, `"used":93`)
	fake("claude", `[ "$1" = --version ] && echo 2.1.300 || echo 'malformed private'`)
	check("--cli claude", "USAGE_UNAVAILABLE unknown (확인 불가)")
	fake("codex", `echo '{"id":2,"error":{"message":"private"}}'
while read -r line; do :; done`)
	check("--cli codex --json", `"state":"USAGE_UNAVAILABLE"`, `"windows":[]`)
	s.write(".railcat/config.yaml", "models: {providers: [google]}\n")
	fake("agy", `[ "$*" = "usage --json" ] || exit 1
echo '{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Claude and GPT models","buckets":[{"id":"3p-5h","window":"5h","remaining_fraction":0.23}]}]}}}'`)
	check("", "agy 5h scope=Claude and GPT models used=77%", "gemini USAGE_UNAVAILABLE unknown (확인 불가)")
	if _, err := os.Stat(filepath.Join(dir, "gemini.calls")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
}

func TestQuotaInterrupted(t *testing.T) {
	s := newSandbox(t, "models: {providers: [openai]}\n")
	dir := t.TempDir()
	ready := filepath.Join(dir, "ready")
	script := `#!/bin/sh
: > "$FAKE/ready"
exec /bin/sleep 20`
	if err := os.WriteFile(filepath.Join(dir, "codex"), []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	cmd := s.command("quota", "--cli", "codex", "--json")
	cmd.Env = append(cmd.Env, "PATH="+dir, "FAKE="+dir)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	for range 200 {
		if _, err := os.Stat(ready); err == nil {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	cmd.Process.Signal(syscall.SIGINT)
	cmd.Wait()
	if cmd.ProcessState.ExitCode() != 2 || !strings.Contains(out.String(), "INTERRUPTED") {
		t.Fatal(cmd.ProcessState, out.String())
	}
}

const usageLimit = "models: {max_usage: 80, providers: [openai, anthropic]}\n"

func fakeUsage(b reviewBox, percent string) {
	b.t.Helper()
	script := `#!/bin/sh
echo "$1" >> "$FAKE/started"
if [ "$1" = app-server ]; then
  echo '{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":` + percent + `}}}}'
  exit
fi
while [ $# -gt 0 ]; do [ "$1" = --output-last-message ] && out=$2; shift; done
cat "$FAKE/answer" > "$out"
`
	if err := os.WriteFile(filepath.Join(b.fake, "codex"), []byte(script), 0700); err != nil {
		b.t.Fatal(err)
	}
}

func pending(t *testing.T, r execution.Response, id string) {
	t.Helper()
	v := task(t, r, id)
	if r.Run.State != "ACTIVE" || v.Status != "PENDING" || v.LeasedBy != "" || r.Lease != nil ||
		slices.ContainsFunc(r.Budget, func(b execution.Budget) bool { return b.Reserved != 0 }) {
		t.Fatal(r)
	}
}

func TestClaimUsage(t *testing.T) {
	b := newReviewBox(t, budgetConfig+usageLimit)
	s := b.sandbox
	s.send(threeTasks, "OK", "run", "start")
	const claim = "run claim --run g1 --owner worker --amount calls=1 --task "
	s.cli("CLI_REQUIRED", claim+"a")
	if r := s.cli("INVALID_MODEL_REQUEST", claim+"a --cli other"); !strings.Contains(r.NextAction, "railcat run claim") {
		t.Fatal(r)
	}
	s.cli("MODEL_UNSUPPORTED", claim+"a --cli codex --provider anthropic")
	s.cli("PROVIDER_NOT_ALLOWED", claim+"a --cli agy")
	if b.read("started") != "" {
		t.Fatal(b.read("started"))
	}
	fakeUsage(b, "79.9")
	a := s.cli("OK", claim+"a --cli codex")
	fakeUsage(b, "80")
	s.cli("OK", "run heartbeat "+holder("g1", a.Lease))
	done := s.cli("OK", "run finish "+holder("g1", a.Lease)+" --status DONE --result kept --used calls=1")
	if task(t, done, "a").Result != "kept" || b.read("started") != "app-server\n" {
		t.Fatal(done, b.read("started"))
	}
	for _, percent := range []string{"80", "91"} {
		fakeUsage(b, percent)
		r := s.cli("USAGE_LIMIT", claim+"b --cli codex")
		pending(t, r, "b")
		if !strings.Contains(r.Detail, "codex primary used "+percent+"%, limit 80%, reset time unknown") ||
			!strings.Contains(r.NextAction, "claude") || !strings.Contains(r.NextAction, "railcat quota") ||
			strings.Contains(r.NextAction, "agy") || strings.Contains(r.NextAction, "gemini") || strings.Contains(r.NextAction, "codex") {
			t.Fatal(r)
		}
	}
	fakeUsage(b, "0")
	s.cli("OK", claim+"b --cli codex")
}

func TestClaimUsageRecovery(t *testing.T) {
	b := newReviewBox(t, budgetConfig+usageLimit)
	s := b.sandbox
	s.send(longRun, "OK", "run", "start")
	const claim = "run claim --run l1 --task merge --owner worker --amount calls=1"
	fakeUsage(b, "1")
	a := s.cli("OK", claim+" --cli codex")
	s.cli("OK", "run intend "+holder("l1", a.Lease)+" --op op-1 --action commit --target feat/x")
	s.cli("OK", "run release "+holder("l1", a.Lease))
	fakeUsage(b, "80")
	for _, cli := range []string{" --cli codex", ""} {
		r := s.cli("UNKNOWN_RESULT", claim+cli)
		if r.Lease == nil || r.Action == nil {
			t.Fatal(r)
		}
		s.cli("OK", "run release "+holder("l1", r.Lease))
	}
}

func TestClaimUnknownUsage(t *testing.T) {
	for _, dimension := range []string{"calls", "seconds", "tokens"} {
		t.Run(dimension, func(t *testing.T) {
			b := newReviewBox(t, "budget: {"+dimension+": 20}\nmodels: {max_usage: 80}\n")
			s := b.sandbox
			s.send(strings.Replace(threeTasks, "calls", dimension, 1), "OK", "run", "start")
			claim := "run claim --run g1 --task a --owner worker --cli gemini --amount " + dimension + "=1"
			if dimension == "tokens" {
				r := s.cli("USAGE_UNKNOWN", claim)
				pending(t, r, "a")
				if !strings.Contains(r.NextAction, "budget.calls or budget.seconds") {
					t.Fatal(r)
				}
				return
			}
			r := s.cli("OK", claim)
			if !strings.Contains(r.Detail, "unknown (확인 불가)") || !strings.Contains(r.Detail, "only the run budget") {
				t.Fatal(r)
			}
		})
	}
}

func TestClaimUsageDisabled(t *testing.T) {
	b := newReviewBox(t, budgetConfig)
	s := b.sandbox
	s.send(threeTasks, "OK", "run", "start")
	r := s.cli("OK", "run claim --run g1 --task a --owner worker --cli codex --amount calls=1")
	if b.read("started") != "" || r.Detail != "" {
		t.Fatal(r, b.read("started"))
	}
}

func TestClaimUsageWithoutProviders(t *testing.T) {
	b := newReviewBox(t, budgetConfig+"models: {max_usage: 80}\n")
	s := b.sandbox
	s.env = append(s.env, "TZ=Asia/Seoul")
	s.send(threeTasks, "OK", "run", "start")
	const claim = "run claim --run g1 --task a --owner worker --amount calls=1 --cli "
	s.env = append(s.env, "PATH="+s.dir+":/usr/bin:/bin")
	s.cli("CLI_MISSING", claim+"codex")
	if err := os.WriteFile(filepath.Join(s.dir, "codex"), []byte("#!/bin/sh\nexit 1"), 0700); err != nil {
		t.Fatal(err)
	}
	s.cli("CLI_UNTRUSTED", claim+"codex")
	s.env = append(s.env, "PATH="+b.fake)
	fakeUsage(b, "80,\"resetsAt\":4102444800")
	r := s.cli("USAGE_LIMIT", claim+"codex")
	const reset = "2100-01-01 09:00:00 +09:00"
	if !strings.Contains(r.Detail, reset) || !strings.Contains(r.NextAction, reset) ||
		!strings.Contains(r.NextAction, "allow") || strings.Contains(r.NextAction, "claude") || strings.Contains(r.NextAction, "agy") {
		t.Fatal(r)
	}
}

func TestClaimUsageInterrupted(t *testing.T) {
	b := newReviewBox(t, budgetConfig+usageLimit)
	s := b.sandbox
	s.send(threeTasks, "OK", "run", "start")
	b.cli("codex", "exec /bin/sleep 20")
	cmd := s.command("run", "claim", "--run", "g1", "--task", "a", "--owner", "worker", "--amount", "calls=1", "--cli", "codex", "--json")
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	s.wait("usage query", func() bool { return b.read("started") != "" })
	cmd.Process.Signal(syscall.SIGINT)
	cmd.Wait()
	if cmd.ProcessState.ExitCode() != 2 || !strings.Contains(out.String(), "INTERRUPTED") {
		t.Fatal(cmd.ProcessState, out.String())
	}
	pending(t, s.cli("OK", "run status --run g1"), "a")
}

func TestCrossUsage(t *testing.T) {
	b := newReviewBox(t, usageLimit)
	fakeUsage(b, "80")
	b.run("", "SAME_VENDOR", "cross", "--author", "openai", "--provider", "openai")
	r := b.cross("USAGE_LIMIT")
	if b.read("started") != "app-server\n" || r.Review != nil || !strings.Contains(r.Detail, "codex primary") {
		t.Fatal(r, b.read("started"))
	}
	fakeUsage(b, "null")
	r = b.cross("OK")
	if r.Review == nil || r.Review.Round != 1 || !strings.Contains(r.Detail, "확인 불가") || !strings.Contains(r.Detail, "--timeout") {
		t.Fatal(r)
	}
}
