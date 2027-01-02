package catalog

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
)

var CLIs = []string{"claude", "codex", "agy", "gemini"}

var families = map[string]struct {
	provider, maker, light, standard, deep string
}{
	"claude": {"anthropic", "claude", "haiku", "sonnet", "opus"},
	"codex":  {"openai", "gpt", "luna", "sol", "astra"},
	"agy":    {"google", "gemini", "helium", "helium", "neon"},
	"gemini": {"google", "gemini", "flash-lite", "flash", "pro"},
}

func Provider(cli string) string { return families[cli].provider }

var efforts = []string{"low", "medium", "high", "xhigh"}
var digits = regexp.MustCompile("^[0-9]+$")

// A snapshot date or build number says nothing about which version is newer.
var date = regexp.MustCompile(`-20[0-9]{2}-?[0-9]{2}-?[0-9]{2}\b`)

type candidate struct {
	id, family string
	version    []int
	preview    bool
	effort     int
}

func parse(id, maker string, agy bool) candidate {
	c := candidate{id: id}
	parts := strings.FieldsFunc(date.ReplaceAllString(id, ""), func(r rune) bool { return r == '-' || r == '.' })
	if len(parts) > 0 && parts[0] == maker {
		parts = parts[1:]
	}
	if agy && len(parts) > 0 {
		if i := slices.Index(efforts, parts[len(parts)-1]); i >= 0 {
			c.effort = i + 1
			parts = parts[:len(parts)-1]
		}
	}
	var name []string
	for _, part := range parts {
		switch {
		case part == "preview":
			c.preview = true
		case part == "latest", part == "customtools":
		case digits.MatchString(part):
			if c.preview || len(part) > 2 || len(part) == 2 && part[0] == '0' {
				continue // preview-05-06, -001
			}
			n, err := strconv.Atoi(part)
			if err != nil {
				return candidate{}
			}
			c.version = append(c.version, n)
		default:
			name = append(name, part)
		}
	}
	c.family = strings.Join(name, "-")
	return c
}

func (c candidate) better(other candidate, effort int) bool {
	if order := slices.Compare(c.version, other.version); order != 0 {
		return order > 0
	}
	if c.preview != other.preview {
		return !c.preview
	}
	distance := func(n int) int {
		if n == 0 {
			return len(efforts)
		}
		return max(n-effort, effort-n)
	}
	return distance(c.effort) < distance(other.effort)
}

func (l Listing) newest(maker, family string, effort int) candidate {
	var best candidate
	for _, id := range l.IDs {
		c := parse(id, maker, l.CLI == "agy")
		if c.family == family && (best.id == "" || c.better(best, effort)) {
			best = c
		}
	}
	return best
}

// Pick returns the CLI's own spelling, including its effort suffix.
func (l Listing) Pick(tier string) (model, reason string) {
	f := families[l.CLI]
	family, effort := f.standard, 2
	switch tier {
	case "light":
		family, effort = f.light, 1
	case "deep":
		family, effort = f.deep, 3
	}
	if c := l.newest(f.maker, family, effort); c.id != "" {
		return f.provider + "/" + c.id, "newest listed " + family
	}
	reason = "no listed " + family
	if l.State != OK {
		reason = "list unavailable"
	}
	if l.CLI == "claude" {
		return f.provider + "/" + family, reason + ", using Claude alias " + family
	}
	return "", reason + ", using CLI default"
}

// shortcut: add new entries by hand as CLI requirements change.
// https://code.claude.com/docs/en/model-config
var requirements = []struct {
	cli, minimum, command string
	models                []string
}{
	{"claude", "2.1.354", "claude update", []string{"claude-opus-5-6", "claude-sonnet-5-6"}},
}

func older(a, b string) bool {
	numbers := func(s string) (v []int) {
		for part := range strings.SplitSeq(s, ".") {
			n, _ := strconv.Atoi(part)
			v = append(v, n)
		}
		return v
	}
	return slices.Compare(numbers(a), numbers(b)) < 0
}

func (l Listing) Notice() string {
	for _, r := range requirements {
		if l.CLI != r.cli || l.Version == "" || !older(l.Version, r.minimum) {
			continue
		}
		var missing []string
		for _, id := range r.models {
			if !slices.Contains(l.IDs, id) {
				missing = append(missing, id)
			}
		}
		if len(missing) != 0 {
			return strings.Join(missing, ", ") + " missing in " + l.CLI + " " + l.Version + ". Run " + r.command + " yourself. The engine does not update it."
		}
	}
	return ""
}

func (l Listing) NewerClaude(claude Listing) []string {
	var notices []string
	for _, family := range []string{"opus", "sonnet"} {
		old := l.newest("claude", family, 0)
		newer := claude.newest("claude", family, 0)
		if old.id != "" && slices.Compare(newer.version, old.version) > 0 {
			notices = append(notices, "agy lists "+old.id+". The newer "+newer.id+" runs through Claude Code.")
		}
	}
	return notices
}
