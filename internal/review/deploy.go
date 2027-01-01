package review

import (
	"maps"
	"regexp"
	"slices"
	"strings"
)

// The same rule as skills/railcat-github/scripts/on-merge.mjs, which also asks
// GitHub who approves. scripts/tests/fixtures/on-merge.json binds both.
var (
	deploySign  = regexp.MustCompile(`(?im)deploy|publish|environment:|(^|[^-/\w])release|gh-release|create-release|semantic-release|release-please|changesets/action|docker push|--push\b|push:\s*["']?(true|\$)|self-hosted|(contents|packages|pages|id-token):\s*write|write-all|secrets:\s*inherit|uses:\s*["']?[^.\s"'][^\s]*/\.github/workflows/|kubectl|helm |terraform apply|pulumi up|rsync |scp |ssh[ -]|wrangler|flyctl|vercel|netlify|firebase|gcloud |aws `)
	secret      = regexp.MustCompile(`\bsecrets\s*(?:\.\s*|\[\s*["'])(\w+)`)
	harmless    = regexp.MustCompile(`(?i)^(GITHUB|CODECOV|CODECLIMATE|COVERALLS|SONAR|SNYK|TURBO|NX_CLOUD_ACCESS|CHROMATIC_PROJECT)_(TOKEN|REPO_TOKEN)$`)
	calls       = regexp.MustCompile(`uses:\s*["']?\./(\.github/workflows/[\w.-]+)`)
	plain       = regexp.MustCompile(`^[\w./@*-]+$`)
	comment     = regexp.MustCompile(`^\s*#`)
	trailing    = regexp.MustCompile(`\s#.*`)
	onKey       = regexp.MustCompile(`^["']?on["']?\s*:`)
	onBody      = regexp.MustCompile(`^([\s\-\]}]|$)`)
	afterMerge  = regexp.MustCompile(`\b(workflow_run|closed)\b`)
	pushWord    = regexp.MustCompile(`\bpush\b`)
	pushKey     = regexp.MustCompile(`^\s*["']?push["']?\s*:\s*$`)
	item        = regexp.MustCompile(`^\s*-\s`)
	mergeConfig = regexp.MustCompile(`(?m)^[^#\n]*\btrigger\s*:\s*["']?on-merge\b`)
)

func indent(line string) int { return len(line) - len(strings.TrimLeft(line, " \t")) }

// matches rules out only by a plain name, or a name with *. Anything else (an
// anchor, a class, an expression) is a match.
func matches(pattern, name string) bool {
	if !plain.MatchString(pattern) {
		return true
	}
	prefix, _, star := strings.Cut(pattern, "*")
	return pattern == name || star && strings.HasPrefix(name, prefix)
}

// entries lists the values of a key in the push filter.
func entries(push, key string) (list []string, found bool) {
	at := regexp.MustCompile(`(^|[\s{,])["']?` + key + `["']?\s*:`).FindStringIndex(push)
	if at == nil {
		return nil, false
	}
	rest := push[at[1]:]
	lines := strings.Split(rest, "\n")
	var raw []string
	if flow, ok := strings.CutPrefix(strings.TrimSpace(rest), "["); ok {
		flow, _, _ = strings.Cut(flow, "]")
		raw = strings.Split(flow, ",")
	} else if strings.TrimSpace(lines[0]) != "" {
		raw = lines[:1]
	} else {
		for _, l := range lines[1:] {
			if strings.TrimSpace(l) == "" {
				continue
			}
			if !item.MatchString(l) {
				break
			}
			raw = append(raw, item.ReplaceAllString(l, ""))
		}
	}
	for _, v := range raw {
		v = strings.TrimSpace(v)
		if v != "" && strings.ContainsRune(`"'`, rune(v[0])) {
			v = v[1:]
		}
		if v != "" && strings.ContainsRune(`"'`, rune(v[len(v)-1])) {
			v = v[:len(v)-1]
		}
		if v != "" && v[0] != '!' {
			list = append(list, v)
		}
	}
	return list, true
}

func passes(list []string, names ...string) bool {
	return len(list) == 0 || slices.ContainsFunc(list, func(p string) bool {
		return slices.ContainsFunc(names, func(n string) bool { return matches(p, n) })
	})
}

// code drops the comment lines.
func code(text string) []string {
	return slices.DeleteFunc(strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n"), comment.MatchString)
}

// signs also follows the workflows of this repository that this one calls.
func signs(file string, workflows map[string]string, seen map[string]bool) bool {
	if seen[file] {
		return false
	}
	seen[file] = true
	text := file + "\n" + strings.Join(code(workflows[file]), "\n")
	if deploySign.MatchString(text) {
		return true
	}
	for _, m := range secret.FindAllStringSubmatch(text, -1) {
		if !harmless.MatchString(m[1]) {
			return true
		}
	}
	return slices.ContainsFunc(calls.FindAllStringSubmatch(text, -1), func(m []string) bool { return signs(m[1], workflows, seen) })
}

// deploysOnMerge reports whether a push of changed to branch runs this
// workflow, and it looks like a deployment.
func deploysOnMerge(file string, workflows map[string]string, branch string, changed []string) bool {
	if !signs(file, workflows, map[string]bool{}) {
		return false
	}
	lines := code(workflows[file])
	start := slices.IndexFunc(lines, onKey.MatchString)
	if start < 0 {
		return true // not readable this way
	}
	on := []string{trailing.ReplaceAllString(onKey.ReplaceAllString(lines[start], ""), "")}
	for _, l := range lines[start+1:] {
		if !onBody.MatchString(l) {
			break
		}
		on = append(on, trailing.ReplaceAllString(l, ""))
	}
	all := strings.Join(on, "\n")
	if afterMerge.MatchString(all) { // after CI on the default branch, or when a PR is closed
		return true
	}
	if !pushWord.MatchString(all) {
		return false
	}
	// a filter is only read below a line of its own: "push:"
	at := slices.IndexFunc(on, pushKey.MatchString)
	if at < 0 {
		return true
	}
	body := on[at+1:]
	if end := slices.IndexFunc(body, func(l string) bool { return strings.TrimSpace(l) != "" && indent(l) <= indent(on[at]) }); end >= 0 {
		body = body[:end]
	}
	push := strings.Join(body, "\n")
	branches, some := entries(push, "branches")
	_, ignore := entries(push, "branches-ignore")
	_, tags := entries(push, "tags")
	_, noTags := entries(push, "tags-ignore")
	if !some && !ignore && (tags || noTags) {
		return false
	}
	paths, _ := entries(push, "paths")
	return passes(branches, branch) && passes(paths, changed...)
}

// deployments names what would deploy when HEAD is merged. Who approves that is
// only known on GitHub, so each one needs the user.
func (e *Engine) deployments(branch string, changed []string) (found []string, err error) {
	out, err := e.git("ls-tree", "-r", "--name-only", "-z", "HEAD", "--", ".github/workflows/", ".railcat/config.yaml")
	if err != nil {
		return nil, err
	}
	workflows := map[string]string{}
	for _, file := range strings.Split(out, "\x00") {
		config := file == ".railcat/config.yaml"
		if !config && !strings.HasSuffix(file, ".yml") && !strings.HasSuffix(file, ".yaml") {
			continue
		}
		text, err := e.git("show", "HEAD:"+file)
		if err != nil {
			return nil, err
		}
		if !config {
			workflows[file] = text
		} else if mergeConfig.MatchString(text) {
			found = append(found, file)
		}
	}
	for _, file := range slices.Sorted(maps.Keys(workflows)) {
		if deploysOnMerge(file, workflows, branch, changed) {
			found = append(found, file)
		}
	}
	return found, nil
}
