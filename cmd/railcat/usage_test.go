package main

import (
	"bytes"
	"slices"
	"strings"
	"testing"
)

func TestUsage(t *testing.T) {
	run1 := func(args ...string) (string, int) {
		var out bytes.Buffer
		code := run(args, strings.NewReader(""), &out)
		return out.String(), code
	}
	// Every flag of every command is named, and the required ones are not optional.
	for name, spec := range commands {
		i := slices.IndexFunc(usage, func(l string) bool { return strings.HasPrefix(l, name+" ") })
		if i < 0 {
			t.Fatal("no usage for", name)
		}
		required, optional, _ := strings.Cut(spec, "|")
		for _, f := range strings.Fields(required) {
			if !strings.Contains(usage[i], " --"+f+" ") || strings.Contains(usage[i], "[--"+f+" ") {
				t.Errorf("%s: --%s must be shown as required", name, f)
			}
		}
		for _, f := range strings.Fields(optional) {
			if !strings.Contains(usage[i], "--"+f+" ") {
				t.Errorf("%s: --%s is missing", name, f)
			}
		}
	}
	for _, args := range [][]string{{"help"}, {"--help"}, {"run", "claim", "--help"}, {"help", "run", "claim"}, {"review", "-h"}, {"help", "nonsense"}} {
		if out, code := run1(args...); code != 0 || !strings.Contains(out, "railcat r") || strings.Contains(out, "INVALID") {
			t.Errorf("%v: %d %s", args, code, out)
		}
	}
	if out, _ := run1("run", "claim", "--help"); strings.Count(out, "railcat ") != 1 {
		t.Error(out)
	}
	for args, want := range map[string]string{
		"run resolve --action x":           "usage: railcat run resolve --run",
		"run resume --run x --owner y":     "usage: railcat run resume --run <id>",
		"verify run --check unit true":     "usage: railcat verify run --check",
		"review gate --nope":               "usage: railcat review gate --author",
		"verify run --check unit false -h": "usage: railcat verify run --check",
		"run claim --run -h --task a":      "usage: railcat run claim",
		"policy check {}":                  "usage: railcat policy check <",
		"policy check":                     "usage: railcat policy check <",
		"run nonsense":                     "railcat help",
		"nonsense":                         "railcat help",
		"run resolve --action x --json":    `"next_action":"usage: railcat run resolve`,
		"policy check extra words --json":  `"next_action":"usage: railcat policy check`,
	} {
		if out, code := run1(strings.Fields(args)...); code != 2 || !strings.Contains(out, want) {
			t.Errorf("%s: %d %s", args, code, out)
		}
	}
}
