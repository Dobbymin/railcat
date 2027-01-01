// Package review keeps what independent reviewers found and judges whether a
// branch may be merged automatically. It merges nothing.
package review

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/state"
	"github.com/Dobbymin/railcat/internal/verification"
)

const (
	Pass    = "PASS"
	Changes = "CHANGES_REQUESTED"
	Blocked = "BLOCKED"

	observed = "observed" // the engine ran the reviewer's CLI
	reported = "reported" // an agent handed the review in

	maxInput = 256 << 10
)

var vendors = []string{"anthropic", "openai", "google"}

var grades = []string{"P0", "P1", "P2", "P3"}

type Finding struct {
	ID       int64  `json:"id,omitempty"`
	Grade    string `json:"grade"`
	Location string `json:"location"`
	Summary  string `json:"summary"`
	Evidence string `json:"evidence"`
	Violates *bool  `json:"violates_contract"`
}

type Resolution struct {
	ID     int64  `json:"id"`
	Action string `json:"action"` // fixed or dismissed
	Reason string `json:"reason"`
}

type Input struct {
	Findings    []Finding    `json:"findings"`
	Resolutions []Resolution `json:"resolutions"`
}

type Record struct {
	ID       int64  `json:"id"`
	Reviewer string `json:"reviewer"`
	Model    string `json:"model,omitempty"`
	Source   string `json:"source"`
	Result   string `json:"result"`
	Round    int    `json:"round"`
	Log      string `json:"log,omitempty"`
}

type Response struct {
	Status     string    `json:"status"`
	Code       string    `json:"code"`
	Detail     string    `json:"detail,omitempty"`
	Reasons    []string  `json:"reasons,omitempty"` // every reason the gate refused
	Risk       string    `json:"risk,omitempty"`
	Version    string    `json:"target_version,omitempty"`
	Base       string    `json:"base_commit,omitempty"`
	Review     *Record   `json:"review,omitempty"`
	Open       []Finding `json:"open_findings,omitempty"`
	NextAction string    `json:"next_action,omitempty"`
}

// Target is where a review belongs: a task of a run, or with both empty the
// project.
type Target = verification.Target

type Engine struct {
	Store    *state.Store
	Settings config.Settings
	Dir      string // the caller's working directory
}

func refuse(code string) Response { return Response{Status: Blocked, Code: code} }

func failure(err error) Response {
	var r refusal
	if errors.As(err, &r) {
		out := refuse(string(r))
		if r == roundsExhausted {
			out.NextAction = "blocking findings are still open after the last allowed round: report them to the user"
		}
		return out
	}
	return Response{Status: Blocked, Code: "ENGINE_ERROR", Detail: err.Error()}
}

type refusal string

func (r refusal) Error() string { return string(r) }

const roundsExhausted = refusal("ROUNDS_EXHAUSTED")

func (e *Engine) git(args ...string) (string, error) {
	out, err := execution.Git(e.Dir, args...)
	return strings.TrimSuffix(string(out), "\n"), err
}

func (e *Engine) ancestor(a, b string) bool {
	_, err := e.git("merge-base", "--is-ancestor", a, b)
	return err == nil
}

// scope is the branch under review: its name, the commits it adds to the default
// branch, and the paths it changes.
type scope struct {
	branch, base, top string
	target            string // the default branch
	version           string
	commits           map[string]bool
	paths             []string
}

func (e *Engine) scope() (s scope, err error) {
	if s.top, err = e.git("rev-parse", "--show-toplevel"); err != nil {
		return s, refusal("UNKNOWN_TARGET")
	}
	e.Dir = s.top // diff paths are relative to it
	if s.branch, err = e.git("symbolic-ref", "-q", "--short", "HEAD"); err != nil {
		return s, refusal("DETACHED_HEAD")
	}
	refs := []string{"refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"}
	if ref, err := e.git("symbolic-ref", "-q", "refs/remotes/origin/HEAD"); err == nil {
		refs = append([]string{ref}, refs...)
	}
	for _, ref := range refs {
		if base, err := e.git("merge-base", ref, "HEAD"); err == nil && base != "" {
			s.base = base
			s.target = strings.TrimPrefix(strings.TrimPrefix(ref, "refs/remotes/origin/"), "refs/heads/")
			break
		}
	}
	if s.base == "" {
		return s, refusal("BASE_UNRESOLVED")
	}
	list, err := e.git("rev-list", s.base+"..HEAD")
	if err != nil {
		return s, err
	}
	s.commits = map[string]bool{}
	for _, c := range strings.Fields(list) {
		s.commits[c] = true
	}
	return s, nil
}

// changed lists every path that differs from base, committed or not. A rename
// counts as a deletion and an addition.
func (e *Engine) changed(base string) ([]string, error) {
	var all []string
	for _, args := range [][]string{
		{"diff", "--no-renames", "--ignore-submodules=none", "--name-only", "-z", base},
		{"diff", "--no-renames", "--ignore-submodules=none", "--name-only", "-z", base, "HEAD"},
		{"ls-files", "--others", "--exclude-standard", "-z"},
	} {
		out, err := execution.Git(e.Dir, args...)
		if err != nil {
			return nil, err
		}
		for _, name := range bytes.Split(out, []byte{0}) {
			if len(name) > 0 {
				all = append(all, string(name))
			}
		}
	}
	slices.Sort(all)
	return slices.Compact(all), nil
}

// A change to the rules must not approve itself.
func changesConfig(paths []string) bool {
	return slices.ContainsFunc(paths, func(p string) bool {
		return strings.EqualFold(p, ".railcat") || strings.EqualFold(p, ".railcat/config.yaml") || strings.EqualFold(p, ".railcat/local.yaml")
	})
}

// direct reports whether a review was of this branch, by its name or by a commit
// the branch holds.
func (s scope) direct(r state.Review) bool {
	head, _, _ := strings.Cut(r.Version, "+")
	return r.Branch == s.branch || s.commits[head]
}

// same reports whether two versions have the same content, whatever the commit.
func (e *Engine) same(a, b string) bool {
	if a == b {
		return true
	}
	if strings.Contains(a+b, "+") { // uncommitted content has no tree
		return false
	}
	_, err := e.git("diff", "--quiet", "--no-ext-diff", a, b, "--")
	return err == nil
}

func overlap(a, b []string) bool {
	return slices.ContainsFunc(a, func(p string) bool { return slices.Contains(b, p) })
}

// history is what applies to one scope. reviews are the direct ones: rounds,
// authors and the reviewed version come from them only. open also holds what was
// found on any other branch in a file this one changes, because work moves
// between branches.
type history struct {
	reviews []state.Review
	byID    map[int64]state.Review // every review
	open    []state.Finding
	last    int64 // the newest review with a blocking finding that applies, closed or not
}

func (e *Engine) load(tx *state.Tx, s scope) (h history, err error) {
	all, err := tx.Reviews()
	if err != nil {
		return h, err
	}
	h.byID = map[int64]state.Review{}
	for _, r := range all {
		h.byID[r.ID] = r
		if s.direct(r) {
			h.reviews = append(h.reviews, r)
		}
	}
	findings, err := tx.Findings()
	if err != nil {
		return h, err
	}
	resolutions, err := tx.Resolutions()
	if err != nil {
		return h, err
	}
	for _, f := range findings {
		found := h.byID[f.Review]
		// Only a review of this branch closes it here, and only while the branch
		// holds the commit that review accepted. Git cannot show whether a fix made
		// elsewhere reached a copy of the code.
		closed := slices.ContainsFunc(resolutions, func(c state.Resolution) bool {
			by := h.byID[c.Review]
			return c.Finding == f.ID && by.Branch == s.branch && (by.Version == s.version || s.commits[by.Version]) &&
				(c.Action != "fixed" || !e.same(found.Version, s.version)) // a fix that was undone
		})
		if !s.direct(found) && !overlap(found.Paths, s.paths) {
			continue
		}
		if blocks(f) {
			h.last = max(h.last, f.Review)
		}
		if closed {
			continue
		}
		h.open = append(h.open, f)
	}
	return h, nil
}

func blocks(f state.Finding) bool {
	return f.Grade == "P0" || f.Grade == "P1" || f.Grade == "P2" && f.Violates
}

// round numbers the next review. Reviewers of the same content share a round,
// until the engine asks the same vendor again.
func (h history) round(version, source, reviewer string) int {
	var last state.Review
	for _, r := range h.reviews {
		if r.Result != Blocked {
			last = r
		}
	}
	if last.Round == 0 || last.Version != version {
		return last.Round + 1
	}
	for _, r := range h.reviews {
		if source == observed && r.Result != Blocked && r.Round == last.Round && r.Source == observed && r.Reviewer == reviewer {
			return last.Round + 1
		}
	}
	return last.Round
}

func (e *Engine) nextRound(h history, version, source, reviewer string) (int, error) {
	n := h.round(version, source, reviewer)
	if n > e.Settings.MaxRounds && slices.ContainsFunc(h.open, blocks) {
		return 0, roundsExhausted
	}
	return n, nil
}

func views(findings []state.Finding) []Finding {
	var out []Finding
	for _, f := range findings {
		out = append(out, Finding{ID: f.ID, Grade: f.Grade, Location: f.Location, Summary: f.Summary, Evidence: f.Evidence, Violates: &f.Violates})
	}
	return out
}

// decode reads one review, refusing anything it does not know or cannot judge.
func decode(b []byte) (Input, error) {
	var in Input
	bad := refusal("INVALID_FINDINGS")
	if len(b) > maxInput || !utf8.Valid(b) {
		return in, bad
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || in.Findings == nil {
		return in, bad
	}
	if _, err := d.Token(); err != io.EOF {
		return in, bad
	}
	blank := func(s string) bool { return strings.TrimSpace(s) == "" }
	for _, f := range in.Findings {
		if f.ID != 0 || !slices.Contains(grades, f.Grade) || blank(f.Summary) ||
			f.Grade != "P3" && (blank(f.Location) || blank(f.Evidence)) || f.Grade == "P2" && f.Violates == nil {
			return in, bad
		}
	}
	return in, nil
}

var pathLine = regexp.MustCompile(`^[\w./@+-]*[./][\w./@+-]*:\d+([:-]\d+)?$`)

// location keeps a plain path:line, which the masker would take for a setting
// in a file such as token.go.
func location(s string) string {
	if pathLine.MatchString(s) && !verification.Token.MatchString(s) {
		return s
	}
	return verification.Mask(s)
}

// save stores one review in one transaction. A BLOCKED review keeps what it
// found but closes nothing and counts no round.
func (e *Engine) save(s scope, rec state.Review, in Input) (Response, error) {
	var out Response
	err := e.Store.Update(func(tx *state.Tx) error {
		h, err := e.load(tx, s)
		if err != nil {
			return err
		}
		var closing []Resolution
		if rec.Result != Blocked {
			if rec.Round, err = e.nextRound(h, rec.Version, rec.Source, rec.Reviewer); err != nil {
				return err
			}
			closing = in.Resolutions
		}
		seen := map[int64]bool{}
		for _, c := range closing {
			i := slices.IndexFunc(h.open, func(f state.Finding) bool { return f.ID == c.ID })
			if i < 0 || seen[c.ID] {
				return refusal("INVALID_RESOLUTION")
			}
			seen[c.ID] = true
			found := h.byID[h.open[i].Review]
			switch {
			case found.Source == observed && rec.Source != observed:
				return refusal("OBSERVED_FINDING")
			// moved work keeps its author, who cannot close what another vendor ran
			case found.Source == observed && rec.Reviewer == found.Author:
				return refusal("SAME_VENDOR")
			case c.Action == "fixed" && e.same(found.Version, rec.Version):
				return refusal("NOT_CHANGED")
			case c.Action == "dismissed" && strings.TrimSpace(c.Reason) == "":
				return refusal("REASON_REQUIRED")
			case c.Action != "fixed" && c.Action != "dismissed":
				return refusal("INVALID_RESOLUTION")
			}
		}
		if rec.Result != Blocked {
			still := slices.ContainsFunc(h.open, func(f state.Finding) bool { return blocks(f) && !seen[f.ID] })
			for _, f := range in.Findings {
				still = still || blocks(state.Finding{Grade: f.Grade, Violates: f.Violates != nil && *f.Violates})
			}
			rec.Result = Pass
			if still {
				rec.Result = Changes
			}
		}
		id, err := tx.AddReview(rec)
		if err != nil {
			return err
		}
		for _, f := range in.Findings {
			err := tx.AddFinding(state.Finding{Review: id, Grade: f.Grade, Location: location(f.Location),
				Summary: verification.Mask(f.Summary), Evidence: verification.Mask(f.Evidence), Violates: f.Violates != nil && *f.Violates})
			if err != nil {
				return err
			}
		}
		for _, c := range closing {
			if err := tx.AddResolution(state.Resolution{Finding: c.ID, Review: id, Action: c.Action, Reason: verification.Mask(c.Reason)}); err != nil {
				return err
			}
		}
		if h, err = e.load(tx, s); err != nil {
			return err
		}
		out = Response{Status: "OK", Code: "OK", Version: rec.Version, Base: rec.Base, Open: views(h.open),
			Review: &Record{ID: id, Reviewer: rec.Reviewer, Model: rec.Model, Source: rec.Source, Result: rec.Result, Round: rec.Round}}
		if rec.Log != "" {
			out.Review.Log = e.Store.Dir + "/" + rec.Log
		}
		return nil
	})
	return out, err
}

// prepare checks what both kinds of review need before anything happens.
func (e *Engine) prepare(t Target) (s scope, version string, err error) {
	code, err := (&verification.Engine{Store: e.Store, Dir: e.Dir}).Target(t)
	if err != nil {
		return s, "", err
	} else if code != "" {
		return s, "", refusal(code)
	}
	if s, err = e.scope(); err != nil {
		return s, "", err
	}
	if version = execution.Fingerprint(e.Dir); version == "" {
		return s, "", refusal("UNKNOWN_TARGET")
	}
	s.version = version
	if s.paths, err = e.changed(s.base); err != nil {
		return s, "", err
	}
	return s, version, nil
}

// Record stores a review an agent handed in. It is marked as reported.
func (e *Engine) Record(t Target, author, reviewer string, in io.Reader) Response {
	if !slices.Contains(vendors, author) || !slices.Contains(vendors, reviewer) {
		return refuse("UNKNOWN_VENDOR")
	}
	b, err := io.ReadAll(io.LimitReader(in, maxInput+1))
	if err != nil {
		return failure(err)
	}
	input, err := decode(b)
	if err != nil {
		return failure(err)
	}
	s, version, err := e.prepare(t)
	if err != nil {
		return failure(err)
	}
	r, err := e.save(s, state.Review{Run: t.Run, Task: t.Task, Branch: s.branch, Base: s.base,
		Author: author, Reviewer: reviewer, Source: reported, Version: version, Paths: s.paths}, input)
	if err != nil {
		return failure(err)
	}
	return r
}

// List shows the open findings of this branch.
func (e *Engine) List(t Target) Response {
	s, version, err := e.prepare(t)
	if err != nil {
		return failure(err)
	}
	var h history
	if err := e.Store.Update(func(tx *state.Tx) (err error) { h, err = e.load(tx, s); return }); err != nil {
		return failure(err)
	}
	return Response{Status: "OK", Code: "LISTED", Version: version, Base: s.base, Open: views(h.open)}
}
