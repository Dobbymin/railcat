package review

import (
	"regexp"
	"slices"
	"strings"
)

// The same rule as skills/railcat-github/scripts/on-merge.mjs, which also asks
// GitHub who approves. scripts/tests/fixtures/on-merge.json binds both.
var (
	deploySign  = regexp.MustCompile(`(?im)deploy|environment:|(^|[^-/\w])(release|publish)|gh-release|create-release|semantic-release|release-please|changesets/action|docker push|push:\s*true|kubectl|helm |terraform apply|pulumi up|rsync |scp |ssh |wrangler|flyctl|vercel|netlify|firebase|gcloud |aws `)
	comment     = regexp.MustCompile(`^\s*#`)
	trailing    = regexp.MustCompile(`\s#.*`)
	onKey       = regexp.MustCompile(`^["']?on["']?\s*:`)
	onBody      = regexp.MustCompile(`^([\s\-\]}]|$)`)
	afterMerge  = regexp.MustCompile(`\b(workflow_run|closed)\b`)
	pushWord    = regexp.MustCompile(`\bpush\b`)
	pushKey     = regexp.MustCompile(`^\s*["']?push["']?\s*:`)
	item        = regexp.MustCompile(`^\s*-\s`)
	mergeConfig = regexp.MustCompile(`(?m)^[^#\n]*\btrigger\s*:\s*["']?on-merge\b`)
)

func indent(line string) int { return len(line) - len(strings.TrimLeft(line, " \t")) }

// matches treats a filter that is not a plain name or a name with * as a match.
func matches(pattern, name string) bool {
	if strings.ContainsAny(pattern, `?+[\`) {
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

// deploysOnMerge reports whether a push of changed to branch runs this
// workflow, and the workflow looks like a deployment.
func deploysOnMerge(file, text, branch string, changed []string) bool {
	lines := slices.DeleteFunc(strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n"), comment.MatchString)
	if !deploySign.MatchString(file + "\n" + strings.Join(lines, "\n")) {
		return false
	}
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
	word := pushWord.FindStringIndex(all)
	if word == nil {
		return false
	}
	push := all[word[0]:]
	if at := slices.IndexFunc(on, pushKey.MatchString); at >= 0 {
		body := []string{pushKey.ReplaceAllString(on[at], "")}
		for _, l := range on[at+1:] {
			if strings.TrimSpace(l) != "" && indent(l) <= indent(on[at]) {
				break
			}
			body = append(body, l)
		}
		push = strings.Join(body, "\n")
	}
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
	for _, file := range strings.Split(out, "\x00") {
		config := file == ".railcat/config.yaml"
		if !config && !strings.HasSuffix(file, ".yml") && !strings.HasSuffix(file, ".yaml") {
			continue
		}
		text, err := e.git("show", "HEAD:"+file)
		if err != nil {
			return nil, err
		}
		if config && mergeConfig.MatchString(text) || !config && deploysOnMerge(file, text, branch, changed) {
			found = append(found, file)
		}
	}
	return found, nil
}
