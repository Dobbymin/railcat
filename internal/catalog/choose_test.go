package catalog

import (
	"strings"
	"testing"
)

func TestPick(t *testing.T) {
	for _, tc := range []struct {
		cli, ids, light, standard, deep string
	}{
		{"claude", "claude-haiku-4 claude-sonnet-5-5 claude-sonnet-5-20261231 claude-opus-9-9 claude-opus-9-10-preview claude-opus-9-10", "claude-haiku-4", "claude-sonnet-5-5", "claude-opus-9-10"},
		{"gemini", "gemini-3-flash-lite gemini-3-flash gemini-3-pro-preview-11-06 gemini-3-pro-001 gemini-3.1-pro", "gemini-3-flash-lite", "gemini-3-flash", "gemini-3.1-pro"},
		{"codex", "gpt-6-luna gpt-6-sol gpt-6-astra-2026-09-01 gpt-6-astra-20261120 gpt-6.3-astra", "gpt-6-luna", "gpt-6-sol", "gpt-6.3-astra"},
		{"codex", "gpt-9-reserve gpt-7.4-luna gpt-7.1-sol-customtools gpt-7.10-astra gpt-7.9-astra", "gpt-7.4-luna", "gpt-7.1-sol-customtools", "gpt-7.10-astra"},
		{"agy", "claude-neon-99 gemini-helium-high gemini-helium-low gemini-helium-medium gemini-neon-low gemini-neon-xhigh", "gemini-helium-low", "gemini-helium-medium", "gemini-neon-xhigh"},
		{"gemini", "gemini-3-flash-lite gemini-3-flash-latest gemini-pro-orchestrator-neon gemini-3-pro-preview gemini-3-pro", "gemini-3-flash-lite", "gemini-3-flash-latest", "gemini-3-pro"},
	} {
		l := Listing{CLI: tc.cli, State: OK, IDs: strings.Fields(tc.ids)}
		for tier, id := range map[string]string{"light": tc.light, "standard": tc.standard, "deep": tc.deep} {
			if got, _ := l.Pick(tier); got != Provider(tc.cli)+"/"+id {
				t.Error(tc.cli, tier, got)
			}
		}
		l.IDs = []string{"unknown", "gpt-reserve", "gemini-pro-orchestrator-neon", "claude-opus-5-5-high"}
		for _, state := range []string{OK, Unavailable} {
			l.State = state
			got, reason := l.Pick("deep")
			if tc.cli == "claude" {
				if got != "anthropic/opus" || !strings.Contains(reason, "alias") {
					t.Error(got, reason)
				}
			} else if got != "" || !strings.Contains(reason, "CLI default") {
				t.Error(got, reason)
			}
		}
	}
}

func TestNotice(t *testing.T) {
	l := Listing{CLI: "claude", Version: "2.1.345", IDs: []string{"claude-opus-5-6"}}
	if n := l.Notice(); strings.Contains(n, "opus") || !strings.Contains(n, "claude-sonnet-5-6") {
		t.Fatal(n)
	}
	l.IDs = append(l.IDs, "claude-sonnet-5-6")
	if n := l.Notice(); n != "" {
		t.Fatal(n)
	}
	l.IDs = nil
	for _, v := range []string{"2.1.354", "2.1.355", ""} {
		l.Version = v
		if n := l.Notice(); n != "" {
			t.Fatal(n)
		}
	}
}
