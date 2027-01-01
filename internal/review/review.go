// Package review keeps what independent reviewers found and judges whether a
// branch may be merged automatically. It merges nothing.
package review

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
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
// branch, and the paths it changes with their content.
type scope struct {
	branch, base, top string
	commits           map[string]bool
	paths             map[string]string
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

// contents maps each path to the Git blob id of what the worktree holds: "" when
// it is deleted, "?" when it is no regular file.
func (e *Engine) contents(paths []string) (map[string]string, error) {
	out := map[string]string{}
	var files []string
	for _, p := range paths {
		info, err := os.Lstat(filepath.Join(e.Dir, p))
		switch {
		case errors.Is(err, fs.ErrNotExist), errors.Is(err, syscall.ENOTDIR):
			out[p] = ""
		case err != nil:
			return nil, err
		case info.Mode().IsRegular():
			files = append(files, p)
		default:
			out[p] = "?"
		}
	}
	for some := range slices.Chunk(files, 500) {
		ids, err := e.git(append([]string{"hash-object", "--"}, some...)...)
		list := strings.Fields(ids)
		if err != nil || len(list) != len(some) {
			return nil, refusal("UNREADABLE_CHANGE")
		}
		for i, p := range some {
			out[p] = list[i]
		}
	}
	return out, nil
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

func overlap(a, b map[string]string) bool {
	for p := range a {
		if _, ok := b[p]; ok {
			return true
		}
	}
	return false
}

// landed reports whether the default branch took what r reviewed in the files of
// found, somewhere between the base of found and this base. A squash merge keeps
// no commit, but it keeps the content. Anything unclear is a no.
func (e *Engine) landed(found, r state.Review, base string) bool {
	for p := range found.Paths {
		blob, ok := r.Paths[p]
		var out string
		var err error
		switch {
		case !ok || blob == "?":
			return false
		case blob == "":
			out, err = e.git("--literal-pathspecs", "ls-tree", "--name-only", base, "--", p)
			ok = out == "" && found.Base != base
		default:
			out, err = e.git("--literal-pathspecs", "log", "-1", "--format=%H", "--find-object="+blob, found.Base+".."+base, "--", p)
			ok = out != ""
		}
		if err != nil || !ok {
			return false
		}
	}
	return len(found.Paths) > 0
}

// applies reports whether a finding of another branch counts here. It does when
// the files overlap, until the branch it was found on closed it and that content
// was merged into what this branch started from.
func (e *Engine) applies(h history, s scope, found state.Review, closedBy int64) bool {
	if !overlap(found.Paths, s.paths) {
		return false
	}
	for p, blob := range found.Paths {
		if here, ok := s.paths[p]; ok && here == blob { // the very content it was found in
			return true
		}
	}
	if closedBy == 0 {
		return true
	}
	// A rebase does not drop a finding that already counted at an earlier base.
	bases := map[string]bool{s.base: true}
	for _, r := range h.reviews {
		if r.ID > found.ID && overlap(r.Paths, found.Paths) {
			bases[r.Base] = true
		}
	}
	for base := range bases {
		merged := false
		for _, r := range h.byID {
			merged = merged || r.ID >= closedBy && r.Branch == found.Branch && r.Result != Blocked && e.landed(found, r, base)
		}
		if !merged {
			return true
		}
	}
	return false
}

// history is what applies to one scope. reviews are the direct ones: rounds,
// authors and the reviewed version come from them only. open also holds what was
// found on any other branch in a file this one changes, because work moves
// between branches.
type history struct {
	reviews []state.Review
	byID    map[int64]state.Review // every review
	open    []state.Finding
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
		first, closed := int64(0), false // the first review that closed it on the branch it was found on
		for _, c := range resolutions {
			if c.Finding == f.ID {
				if h.byID[c.Review].Branch == found.Branch && (first == 0 || c.Review < first) {
					first = c.Review
				}
				closed = closed || h.byID[c.Review].Branch == s.branch // only a decision made here closes it here
			}
		}
		if closed {
			continue
		}
		if !s.direct(found) && !e.applies(h, s, found, first) {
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
			case c.Action == "fixed" && found.Version == rec.Version:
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
	paths, err := e.changed(s.base)
	if err != nil {
		return s, "", err
	}
	if s.paths, err = e.contents(paths); err != nil {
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
