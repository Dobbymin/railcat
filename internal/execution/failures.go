package execution

import (
	"cmp"
	"path/filepath"
	"regexp"
	"slices"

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
	At     int64  `json:"at_unix_ms"`
	Where  string `json:"where,omitempty"` // run/task or branch
	Detail string `json:"detail,omitempty"`
	Log    string `json:"log,omitempty"`
}

const (
	maxFailures    = 50
	maxOccurrences = 3
	maxDetail      = 300 // characters
)

var lineNumber = regexp.MustCompile(`:\d[\d:,-]*$`)

// Failures lists what failed in the project, the most frequent first. It changes
// nothing. The same check on the same content counts once.
func (e *Engine) Failures() Response {
	r := Response{Status: "OK", Code: "OK"}
	index := map[[2]string]int{}
	err := e.Store.Update(func(tx *state.Tx) error {
		return query(tx, func(scan func(...any) error) error {
			var kind, subject string
			var o Occurrence
			if err := scan(&kind, &subject, &o.At, &o.Where, &o.Detail, &o.Log); err != nil {
				return err
			}
			if kind == "finding" {
				subject = lineNumber.ReplaceAllString(subject, "")
			}
			if text := []rune(o.Detail); len(text) > maxDetail {
				o.Detail = string(text[:maxDetail]) + "…"
			}
			if o.Log != "" {
				o.Log = filepath.Join(e.Store.Dir, o.Log)
			}
			key := [2]string{kind, subject}
			i, ok := index[key]
			if !ok {
				i = len(r.Failures)
				index[key] = i
				r.Failures = append(r.Failures, Failed{Kind: kind, Subject: subject})
			}
			f := &r.Failures[i]
			f.Times++
			if len(f.Latest) < maxOccurrences {
				f.Latest = append(f.Latest, o)
			}
			return nil
		}, `SELECT 'check', name, MAX(at) AS at, CASE run_id WHEN '' THEN '' ELSE run_id || '/' || task_id END, result || ' ' || reason, log
				FROM checks WHERE result IN ('FAIL', 'BLOCKED') GROUP BY name, target_version
			UNION ALL SELECT 'finding', f.location, r.at, r.branch, f.grade || ' #' || f.id || ' ' || f.summary, ''
				FROM findings f JOIN reviews r ON r.id = f.review_id
			UNION ALL SELECT 'task', run_id || '/' || subject, at, run_id || '/' || subject, kind, ''
				FROM events WHERE kind IN ('TASK_FAILED', 'TASK_BLOCKED')
			UNION ALL SELECT 'automation', run_id, at, run_id, actor, ''
				FROM events WHERE kind = 'AUTOMATION_ENDED' AND actor <> ''
			ORDER BY at DESC`)
	})
	if err != nil {
		return Failure(err)
	}
	slices.SortStableFunc(r.Failures, func(a, b Failed) int { return cmp.Compare(b.Times, a.Times) })
	if n := len(r.Failures) - maxFailures; n > 0 {
		r.Failures, r.Omitted = r.Failures[:maxFailures], n
	}
	return r
}
