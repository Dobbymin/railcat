package catalog

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Dobbymin/railcat/internal/config"
)

func TestUsageResults(t *testing.T) {
	epoch := parseUsage("codex", `{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":0,"resetsAt":0}}}}`)
	if len(epoch) != 1 || epoch[0].ResetsAt.Unix() != 0 {
		t.Fatal(epoch)
	}
	codex := parseUsage("codex", `{"id":1,"result":{"accountId":"private"}}
{"id":2,"result":{"ordinaryUsageAllowed":true,"rateLimits":{"limitId":"codex","primary":{"usedPercent":63,"resetsAt":1798867692},"secondary":null,"individualLimit":{"limit":"100","remainingPercent":12,"resetsAt":null}},"rateLimitsByLimitId":{"codex":{},"a":{"limitName":"Sol Plus","primary":{"usedPercent":101}},"b":{"normalModelSlug":"luna","secondary":{"usedPercent":49},"individualLimit":{"limit":"unlimited"}},"c":{"primary":{"usedPercent":0}}}}}`)
	if len(codex) != 5 || codex[0].Used != 63 || codex[0].ResetsAt.Unix() != 1798867692 || codex[1].Used != 88 || !codex[1].ResetsAt.IsZero() || codex[2].Scope != "Sol Plus" || codex[2].Used != 101 || codex[3].Scope != "luna" || codex[4].Scope != "c" {
		t.Fatal(codex)
	}
	for _, result := range []string{`"ordinaryUsageAllowed":false`, `"rateLimits":{"rateLimitReachedType":"weekly"}`, `"rateLimits":{"spendControlReached":true}`} {
		w := parseUsage("codex", `{"id":2,"result":{`+result+`}}`)
		if len(w) != 1 || w[0].Used != 100 {
			t.Fatal(result, w)
		}
	}
	claude := parseUsage("claude", `{"type":"user","usage_report":{}}
{"type":"assistant","message":{"content":"100%"},"usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":93,"resets_at":"2027-01-02T06:20:00+00:00","scope":null},{"kind":"weekly_scoped","percent":10,"resets_at":null,"scope":{"model":{"display_name":"Opus"}}}]}}}`)
	if len(claude) != 2 || claude[0].Used != 93 || claude[0].ResetsAt.Hour() != 6 || claude[1].Scope != "Opus" || !claude[1].ResetsAt.IsZero() {
		t.Fatal(claude)
	}
	agy := parseUsage("agy", `{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","window":"weekly","remaining_fraction":0.8209901,"reset_time":"2027-01-03T04:10:32Z"}]},{"name":"Claude and GPT models","buckets":[{"id":"3p-5h","window":"5h","remaining_fraction":0.23}]}]}}}`)
	if len(agy) != 2 || agy[0].Used != 17.90099 || agy[1].Used != 77 {
		t.Fatal(agy)
	}
	q := Quota{CLI: "agy", State: OK, Windows: agy}
	if v, _ := q.Verdict(50, "google/neon", time.Time{}); v != Below {
		t.Fatal(v)
	}
	q.Windows = agy[1:]
	if v, _ := q.Verdict(50, "", time.Time{}); v != Unknown {
		t.Fatal(v)
	}
}

func TestInvalidUsage(t *testing.T) {
	for cli, template := range map[string]string{
		"codex":  `{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":10},"secondary":{FIELD}}}}`,
		"claude": `{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"percent":1},{FIELD}]}}}`,
		"agy":    `{"status":"SUCCESS","command":{"data":{"groups":[{"buckets":[{"remaining_fraction":0.1},{FIELD}]}]}}}`,
	} {
		key := map[string]string{"codex": "usedPercent", "claude": "percent", "agy": "remaining_fraction"}[cli]
		for _, value := range []string{"", "null", "-1", `"0"`} {
			field := ""
			if value != "" {
				field = `"` + key + `":` + value
			}
			if w := parseUsage(cli, strings.Replace(template, "FIELD", field, 1)); len(w) != 0 {
				t.Error(cli, value, w)
			}
		}
	}
	for _, line := range []string{`{"type":"assistant","usage_report":{"rate_limits":null}}`, `{"type":"assistant","usage_report":{"rate_limits":{"limits":null}}}`, `{"type":"assistant","message":{"text":"100%"}}`} {
		if w := parseUsage("claude", line); len(w) != 0 {
			t.Error(w)
		}
	}
}

func TestVerdict(t *testing.T) {
	now := time.Unix(100, 0)
	low := Window{Used: 79.9999999}
	equal := Window{Used: 80, ResetsAt: now.Add(time.Hour)}
	high := Window{Used: 101, Scope: "Opus Plus", ResetsAt: now.Add(2 * time.Hour)}
	stale := Window{Used: 99, ResetsAt: now}
	unknown := Window{Used: 81}
	for _, tc := range []struct {
		model    string
		windows  []Window
		want     string
		deciding Window
	}{
		{"", nil, Unknown, Window{}},
		{"", []Window{low}, Below, low},
		{"", []Window{equal}, Reached, equal},
		{"", []Window{high}, Reached, high},
		{"anthropic/claude-OPUS", []Window{equal, high}, Reached, high},
		{"anthropic/sonnet", []Window{high}, Unknown, Window{}},
		{"anthropic/sonnet", []Window{high, low}, Below, low},
		{"", []Window{stale, low}, Unknown, stale},
		{"", []Window{low, stale, equal}, Reached, equal},
		{"", []Window{unknown, high, stale}, Reached, unknown},
		{"", []Window{equal, unknown}, Reached, unknown},
	} {
		q := Quota{State: OK, Windows: tc.windows}
		if got, w := q.Verdict(80, tc.model, now); got != tc.want || w != tc.deciding {
			t.Errorf("%+v: %s %+v", tc, got, w)
		}
	}
}

func TestScopedLimitNamesTheModel(t *testing.T) {
	q := Quota{CLI: "claude", State: OK, Windows: []Window{{Name: "weekly_scoped", Scope: "Opus", Used: 100 * (1 - 0.0799999)}, {Name: "session", Used: 5}}}
	r := q.Check(config.Settings{MaxUsage: 90}, "anthropic/claude-opus-5-6", "")
	if r.Code != "USAGE_LIMIT" || !strings.Contains(r.Detail, "weekly_scoped (Opus) used 92%,") || !strings.Contains(r.NextAction, "another claude model") {
		t.Fatal(r)
	}
	if r := q.Check(config.Settings{MaxUsage: 90}, "anthropic/claude-sonnet-5-6", ""); r.Code != "" || r.Detail != "" {
		t.Fatal(r)
	}
	q.Windows[1].Used = 95
	if r := q.Check(config.Settings{MaxUsage: 90}, "", ""); r.Code != "USAGE_LIMIT" {
		t.Fatal(r)
	}
}

func TestAgyUsageAtEveryLimit(t *testing.T) {
	for limit := 1; limit <= 100; limit++ {
		out := fmt.Sprintf(`{"status":"SUCCESS","command":{"data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":%g}]}]}}}`, float64(100-limit)/100)
		q := Quota{CLI: "agy", State: OK, Windows: parseUsage("agy", out)}
		if v, w := q.Verdict(float64(limit), "", time.Now()); v != Reached {
			t.Error(limit, v, w)
		}
		if v, w := q.Verdict(float64(limit)+0.001, "", time.Now()); v != Below {
			t.Error(limit, v, w)
		}
	}
}

func TestCodexReachedKeepsTheResetTime(t *testing.T) {
	const full, past = `"secondary":{"usedPercent":100,"resetsAt":4102531200}`, `"secondary":{"usedPercent":100,"resetsAt":1}`
	for _, tc := range []struct {
		result string
		reset  int64 // 0: unknown
	}{
		{`"ordinaryUsageAllowed":false,"rateLimits":{"rateLimitReachedType":"rate_limit_reached",` + full + `}`, 4102531200},
		{`"ordinaryUsageAllowed":false,"rateLimits":{"rateLimitReachedType":"rate_limit_reached",` + past + `}`, 0},
		{`"ordinaryUsageAllowed":false,"rateLimits":{"secondary":{"usedPercent":90,"resetsAt":4102531200}}`, 0},
		{`"rateLimits":{"spendControlReached":true,` + full + `}`, 0},
		{`"rateLimits":{"rateLimitReachedType":"workspace_owner_credits_depleted",` + full + `}`, 0},
	} {
		q := Quota{CLI: "codex", State: OK, Windows: parseUsage("codex", `{"id":2,"method":"server/request"}
{"id":2,"result":{`+tc.result+`}}`)}
		v, w := q.Verdict(95, "", time.Now())
		if v != Reached || w.ResetsAt.IsZero() != (tc.reset == 0) || tc.reset != 0 && w.ResetsAt.Unix() != tc.reset {
			t.Error(tc, v, w)
		}
	}
}
