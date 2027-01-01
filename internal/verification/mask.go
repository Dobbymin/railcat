package verification

import (
	"os"
	"regexp"
	"strings"
)

// Best effort, the same families as the deploy log filter. A program should
// still not print secrets.
const secretName = `(?:password|passwd|passphrase|secret|token|credential|(?:api|access|private)[_-]?key)`

const value = `(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^\s,;&"']+)`

var masks = []struct {
	re   *regexp.Regexp
	with string
}{
	{regexp.MustCompile(`(?i)((?:authorization|cookie)["']?\s*[:=]\s*).+`), "${1}[masked]"},
	{regexp.MustCompile(`(?i)\b(bearer|basic)\s+[a-z0-9._~+/=-]{8,}`), "${1} [masked]"},
	{regexp.MustCompile(`(?i)([\w.-]*` + secretName + `[\w.-]*["']?\s*[:=]\s*)` + value), "${1}[masked]"},
	{regexp.MustCompile(`(?i)((?:^|[^a-z])(?:pass|pwd)["']?\s*[:=]\s*)` + value), "${1}[masked]"},
	{regexp.MustCompile(`(?i)(--?[\w-]*` + secretName + `[\w-]*\s+)` + value), "${1}[masked]"},
	{regexp.MustCompile(`(?i)([a-z][a-z0-9+.-]*://)[^/@\s"']*:[^@\s"']*@`), "${1}[masked]@"},
	{regexp.MustCompile(`\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?`), "[masked]"},
	{Token, "[masked]"},
}

// Token matches formats only a real credential has.
var Token = regexp.MustCompile(`\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|[sr]k_(?:live|test)_|sk-|xox[a-z]-|AIza)[\w-]{10,})`)

var (
	secretEnv  = regexp.MustCompile(`(?i)(` + secretName + `|_pwd$|_key$)`)
	secretFlag = regexp.MustCompile(`(?i)^(?:--?[\w-]*` + secretName + `[\w-]*|-u|--user)$`)
	pemBegin   = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----`)
	pemEnd     = regexp.MustCompile(`-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----`)
)

// masker hides secrets line by line. It remembers an open private key block.
type masker struct {
	env []string // values of secret looking environment variables
	key bool
}

func newMasker() *masker {
	m := &masker{}
	for _, v := range os.Environ() {
		if name, value, _ := strings.Cut(v, "="); len(value) >= 8 && secretEnv.MatchString(name) {
			m.env = append(m.env, value)
		}
	}
	return m
}

func (m *masker) line(s string) string {
	if m.key || pemBegin.MatchString(s) {
		m.key = !pemEnd.MatchString(s)
		return "[masked private key]"
	}
	for _, v := range m.env {
		s = strings.ReplaceAll(s, v, "[masked]")
	}
	for _, r := range masks {
		s = r.re.ReplaceAllString(s, r.with)
	}
	return s
}

// text masks a value that is stored whole, such as a reason.
func (m *masker) text(s string) string {
	lines := strings.Split(s, "\n")
	for i := range lines {
		lines[i] = m.line(lines[i])
	}
	m.key = false
	return strings.Join(lines, "\n")
}

// command masks each argument, also a secret given as its own argument.
func (m *masker) command(args []string) []string {
	out := make([]string, len(args))
	hide := false
	for i, a := range args {
		if hide && !strings.HasPrefix(a, "-") {
			out[i] = "[masked]"
		} else {
			out[i] = m.text(a)
		}
		hide = secretFlag.MatchString(a)
	}
	return out
}

// Mask hides secrets in a value that is about to be stored.
func Mask(s string) string { return newMasker().text(s) }
