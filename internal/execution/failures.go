package execution

import (
	"cmp"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/Dobbymin/railcat/internal/state"
)

// Failed is everything recorded as failed about one subject. It counts records:
// whether they share a cause is for the reader to judge.
type Failed struct {
	Kind    string       `json:"kind"`    // check, finding, task or automation
	Subject string       `json:"subject"` // check name, file, run/task or run
	Times   int          `json:"times"`
	Latest  []Occurrence `json:"latest"` // newest first, at most maxOccurrences
}

type Occurrence struct {
	At      int64  `json:"at_unix_ms"`
	Where   string `json:"where,omitempty"` // run/task or branch
	Detail  string `json:"detail,omitempty"`
	Version string `json:"target_version,omitempty"`
	Log     string `json:"log,omitempty"`
}

const (
	maxFailures    = 50
	maxOccurrences = 3
	maxDetail      = 300 // characters
)

var lineNumber = regexp.MustCompile(`(:|#L)\d[\dL:,\s-]*$`)

// Failures lists what failed in the project, the most frequent first. It changes
// nothing. A check counts once per content, whatever the commit, and a dismissed
// finding not at all. Uncommitted content has no tree to compare, so it counts
// apart from the commit made of it.
func (e *Engine) Failures() Response {
	type record struct {
		kind, subject string
		Occurrence
	}
	var all []record
	err := e.Store.Update(func(tx *state.Tx) error {
		return query(tx, func(scan func(...any) error) error {
			var v record
			err := scan(&v.kind, &v.subject, &v.At, &v.Where, &v.Detail, &v.Version, &v.Log)
			all = append(all, v)
			return err
		}, `SELECT 'check', name, at, CASE run_id WHEN '' THEN '' ELSE run_id || '/' || task_id END, result || ' ' || reason, target_version, log
				FROM checks WHERE result IN ('FAIL', 'BLOCKED')
			UNION ALL SELECT 'finding', f.location, r.at, r.branch, f.grade || ' #' || f.id || ' ' || f.summary, r.target_version, ''
				FROM findings f JOIN reviews r ON r.id = f.review_id
				WHERE NOT EXISTS (SELECT 1 FROM resolutions c WHERE c.finding_id = f.id AND c.action = 'dismissed')
			UNION ALL SELECT 'task', run_id || '/' || subject, at, run_id || '/' || subject, kind, '', ''
				FROM events WHERE kind IN ('TASK_FAILED', 'TASK_BLOCKED')
			UNION ALL SELECT 'automation', run_id, at, run_id, actor, '', ''
				FROM events WHERE kind = 'AUTOMATION_ENDED' AND actor <> ''
			ORDER BY at DESC`)
	})
	if err != nil {
		return Failure(err)
	}

	var commits []string
	for _, v := range all {
		if v.kind == "check" && !strings.Contains(v.Version, "+") {
			commits = append(commits, v.Version)
		}
	}
	trees := e.trees(commits)
	r := Response{Status: "OK", Code: "OK"}
	index, seen := map[[2]string]int{}, map[[2]string]bool{}
	for _, v := range all {
		if v.kind == "check" {
			content := [2]string{v.subject, cmp.Or(trees[v.Version], v.Version)}
			if seen[content] {
				continue
			}
			seen[content] = true
		} else if v.kind == "finding" {
			v.subject = lineNumber.ReplaceAllString(v.subject, "")
		}
		if text := []rune(v.Detail); len(text) > maxDetail {
			v.Detail = string(text[:maxDetail]) + "…"
		}
		if v.Log != "" {
			v.Log = filepath.Join(e.Store.Dir, v.Log)
		}
		key := [2]string{v.kind, v.subject}
		i, ok := index[key]
		if !ok {
			i = len(r.Failures)
			index[key] = i
			r.Failures = append(r.Failures, Failed{Kind: v.kind, Subject: v.subject})
		}
		f := &r.Failures[i]
		f.Times++
		if len(f.Latest) < maxOccurrences {
			f.Latest = append(f.Latest, v.Occurrence)
		}
	}
	slices.SortStableFunc(r.Failures, func(a, b Failed) int { return cmp.Compare(b.Times, a.Times) })
	if n := len(r.Failures) - maxFailures; n > 0 {
		r.Failures, r.Omitted = r.Failures[:maxFailures], n
	}
	return r
}

// trees maps commits to their trees and leaves out those Git no longer has.
func (e *Engine) trees(commits []string) map[string]string {
	all := map[string]string{}
	slices.Sort(commits)
	for some := range slices.Chunk(slices.Compact(commits), 1000) {
		out, err := git(e.Settings.Root, append([]string{"log", "--no-walk", "--ignore-missing", "--no-show-signature", "--format=%H %T"}, some...)...)
		if err != nil {
			continue
		}
		for line := range strings.Lines(string(out)) {
			if commit, tree, ok := strings.Cut(strings.TrimSpace(line), " "); ok {
				all[commit] = tree
			}
		}
	}
	return all
}
