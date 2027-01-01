package review

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/policy"
	"github.com/Dobbymin/railcat/internal/state"
	"github.com/Dobbymin/railcat/internal/verification"
)

// Gate judges whether the committed content of this branch may be merged
// without asking the user. Every reason against it is reported. It has no
// bypass, and merges nothing.
func (e *Engine) Gate(t Target, require []string, author, base, declared string) Response {
	out := Response{Status: Blocked, Code: "NOT_ELIGIBLE"}
	add := func(reason string) {
		if !slices.Contains(out.Reasons, reason) {
			out.Reasons = append(out.Reasons, reason)
		}
	}
	stop := func(err error) Response {
		f := failure(err)
		add(f.Code)
		out.Detail = f.Detail
		return out
	}
	risk := 0
	if declared != "" {
		if risk = policy.Level(declared); risk < 0 {
			add("INVALID_REQUEST")
		}
	}
	if !slices.Contains(vendors, author) {
		add("UNKNOWN_VENDOR")
	}
	if e.Settings.Workflow == "none" || e.Settings.Workflow == "local" {
		add("GIT_DISABLED")
	}
	if e.Settings.Mode != "autopilot" {
		add("USER_APPROVAL_REQUIRED")
	}
	s, before, err := e.prepare(t)
	if err != nil {
		return stop(err)
	}
	out.Version = before
	if t.Run != "" {
		var mode string
		err := e.Store.Update(func(tx *state.Tx) error {
			err := tx.QueryRow("SELECT mode FROM runs WHERE run_id = ?", t.Run).Scan(&mode)
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			return err
		})
		if err != nil {
			return stop(err)
		}
		if mode != "autopilot" {
			add("USER_APPROVAL_REQUIRED")
		}
	}
	if strings.Contains(before, "+") {
		add("UNCOMMITTED_CHANGES") // a merge takes the commit
	}

	// --base can only widen what is judged.
	from := s.base
	if base != "" {
		commit, err := e.git("rev-parse", "--verify", "-q", "--end-of-options", base+"^{commit}")
		if err == nil {
			commit, err = e.git("merge-base", commit, "HEAD")
		}
		if err != nil {
			add("BASE_UNRESOLVED")
		} else if e.ancestor(commit, from) {
			from = commit
		}
	}
	out.Base = from
	paths, err := e.changed(from)
	if err != nil {
		return stop(err)
	}
	if len(paths) == 0 {
		add("NOTHING_TO_MERGE")
	}
	if changesConfig(paths) {
		add("CONFIG_CHANGED")
	}
	// The merge would start a deployment, which needs its own approval.
	deploys, err := e.deployments(s.target, paths)
	if err != nil {
		return stop(err)
	}
	for _, file := range deploys {
		add("DEPLOY_APPROVAL_REQUIRED:" + file)
	}
	for _, p := range paths {
		level := policy.Level(policy.Check(policy.Request{Action: "edit", Target: p}, e.Settings).Risk)
		if level < 0 {
			add("RISK_UNKNOWN:" + p)
		}
		risk = max(risk, level)
	}
	out.Risk = []string{"low", "medium", "high", "critical"}[max(risk, 0)]
	if out.Risk == "critical" {
		add("DIRECT_APPROVAL_REQUIRED")
	}

	if len(require) == 0 {
		add("REQUIRE_MISSING")
	} else {
		checks := (&verification.Engine{Store: e.Store, Dir: e.Dir}).Status(t, require)
		for _, c := range checks.Checks {
			switch {
			case c.Code != "":
				add(c.Code + ":" + c.Name)
			case c.Source != observed: // a claim merges nothing by itself
				add("CHECK_REPORTED:" + c.Name)
			}
		}
		if checks.Status != "OK" && len(checks.Checks) == 0 {
			add(checks.Code)
		}
	}

	var h history
	s.paths = paths // a wider --base also widens which findings apply
	if err := e.Store.Update(func(tx *state.Tx) (err error) { h, err = e.load(tx, s); return }); err != nil {
		return stop(err)
	}
	authors := []string{author}
	for _, r := range h.reviews {
		authors = append(authors, r.Author)
	}
	// has a review of this content, and one that passed it since the last blocking finding
	var independent, accepted, cross, crossAccepted bool
	for _, r := range h.reviews {
		// only a review of exactly this content, of at least this much of it
		if r.Result == Blocked || r.Version != before || !e.ancestor(r.Base, from) {
			continue
		}
		passed := r.Result == Pass && r.ID >= h.last
		independent, accepted = true, accepted || passed
		if r.Source == observed && !slices.Contains(authors, r.Reviewer) && slices.Contains(e.Settings.Providers, r.Reviewer) {
			cross, crossAccepted = true, crossAccepted || passed
		}
	}
	if !independent {
		add("NO_INDEPENDENT_REVIEW")
	}
	if risk < policy.Level("high") {
		cross, crossAccepted = true, true
	}
	if !cross {
		add("NO_CROSS_VENDOR_REVIEW")
	}
	if !slices.ContainsFunc(h.open, blocks) && (independent && !accepted || cross && !crossAccepted) {
		add("REVIEW_OUTDATED")
	}
	for _, f := range h.open {
		if blocks(f) {
			add(fmt.Sprintf("OPEN_%s:%d", f.Grade, f.ID))
		}
	}
	out.Open = views(h.open)
	if execution.Fingerprint(e.Dir) != before {
		add("TARGET_CHANGED")
	}
	if len(out.Reasons) == 0 {
		out.Status, out.Code = "OK", "ELIGIBLE"
		out.NextAction = "this is a judgement only: the merge still follows the repository's protection rules"
	}
	return out
}
