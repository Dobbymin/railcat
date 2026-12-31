// Package policy evaluates one proposed action. It never performs the action.
package policy

import (
	"github.com/Dobbymin/railcat/internal/config"
	"path"
	"strings"
)

type Request struct {
	Action, Target, Risk string
}

type Result struct {
	Status string `json:"status"`
	Code   string `json:"code"`
	Risk   string `json:"risk,omitempty"`
}

var levels = []string{"low", "medium", "high", "critical"}

func Level(s string) int {
	for i, name := range levels {
		if name == s {
			return i
		}
	}
	return -1
}

func Check(r Request, s config.Settings) Result {
	invalid := Result{Status: "BLOCKED", Code: "INVALID_REQUEST"}
	if r.Target == "" || strings.ContainsAny(r.Target, "\x00\r\n") || strings.TrimSpace(r.Target) != r.Target {
		return invalid
	}
	risk := 0
	if r.Risk != "" {
		risk = Level(r.Risk)
		if risk < 0 {
			return invalid
		}
	}
	for _, rule := range []struct {
		paths []string
		level int
	}{{s.High, 2}, {s.Critical, 3}} {
		for _, p := range rule.paths {
			if p == "." || r.Target == p || strings.HasPrefix(r.Target, p+"/") {
				risk = max(risk, rule.level)
			}
		}
	}
	switch r.Action {
	case "read", "test":
	case "commit", "push":
		branch := strings.TrimPrefix(r.Target, "refs/heads/")
		if branch == "main" || branch == "master" {
			return Result{"DENY", "PROTECTED_BRANCH", levels[max(2, risk)]}
		}
		if branch == "" || branch == "HEAD" || strings.HasPrefix(branch, "-") || strings.ContainsAny(branch, " :+*?[]~^\\") || strings.HasPrefix(branch, "refs/") {
			return invalid
		}
		risk = max(risk, 1)
	case "edit":
		if path.IsAbs(r.Target) || path.Clean(r.Target) != r.Target || r.Target == "." || r.Target == ".." || strings.HasPrefix(r.Target, "../") || strings.ContainsAny(r.Target, "\\:") {
			return invalid
		}
		risk = max(risk, 1)
		for _, part := range strings.Split(strings.ToLower(r.Target), "/") {
			switch part {
			case "auth", "payment", "payments", "migrations", ".github", ".railcat", "hooks":
				risk = max(risk, 2)
			}
		}
	case "merge", "deploy":
		risk = max(risk, 2)
	case "delete-data", "change-permissions", "irreversible-migration":
		risk = 3
	case "force-push", "skip-checks", "delete-volume":
		return Result{"DENY", "PROHIBITED", "critical"}
	default:
		return invalid
	}
	// No trusted approval provider in M1. Never accept approvals from stdin.
	if risk == 3 {
		return Result{"BLOCKED", "DIRECT_APPROVAL_REQUIRED", levels[risk]}
	}
	if (r.Action == "commit" && s.Workflow == "none") || ((r.Action == "push" || r.Action == "merge") && (s.Workflow == "none" || s.Workflow == "local")) {
		return Result{"DENY", "GIT_DISABLED", levels[risk]}
	}
	if r.Action == "merge" || r.Action == "deploy" {
		return Result{"BLOCKED", "EVIDENCE_REQUIRED", levels[risk]}
	}
	if risk == 2 || (risk > 0 && s.Mode == "guided") || r.Action == "push" {
		return Result{"ASK", "REVIEW_REQUIRED", levels[risk]}
	}
	return Result{"ALLOW", "OK", levels[risk]}
}
