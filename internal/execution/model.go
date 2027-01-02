package execution

import (
	"slices"
	"strings"

	"github.com/Dobbymin/railcat/internal/config"
)

var tiers = []string{"light", "standard", "deep"}

// A role picks a starting tier. It never grants a permission.
var roleTiers = map[string]int{"researcher": 0, "worker": 1, "reviewer": 2, "debater": 2, "verifier": 1, "architect": 2, "steward": 0}

var difficulties = map[string]int{"low": -1, "medium": 0, "high": 1}

type ModelRequest struct {
	Role, Difficulty string
	Model            string   // explicit user choice, provider/model
	Provider         string   // provider the caller runs on
	Available        []string // models the caller can run; nil means not stated
}

// Recommendation is applied by the calling runtime. The engine calls no model.
type Recommendation struct {
	Role    string   `json:"role"`
	Model   string   `json:"model,omitempty"` // set only when the user chose it
	Tier    string   `json:"tier"`
	Allowed []string `json:"allowed_providers,omitempty"`
	Reason  string   `json:"reason"`
}

// SelectModel applies the user's model and allowed providers first, then picks
// a tier. A setting that cannot be honoured is an error code, never replaced.
func SelectModel(s config.Settings, r ModelRequest, lowBudget bool) (Recommendation, string) {
	rec := Recommendation{Role: r.Role, Model: r.Model, Allowed: s.Providers}
	base, ok := roleTiers[r.Role]
	adjust, ok2 := difficulties[r.Difficulty]
	if !ok || !ok2 {
		return rec, "INVALID_MODEL_REQUEST"
	}
	tier, reason := base+adjust, "role "+r.Role+", difficulty "+r.Difficulty
	if lowBudget {
		tier, reason = tier-1, reason+", low budget"
	}
	rec.Tier = tiers[min(max(tier, 0), len(tiers)-1)]
	if rec.Model == "" {
		rec.Model = s.Models[r.Role]
	}
	if rec.Model != "" {
		reason = "set by the user, " + reason
	}
	rec.Reason = reason
	allowed := func(p string) bool { return s.Providers == nil || slices.Contains(s.Providers, p) }
	provider := r.Provider
	if rec.Model != "" {
		p, name, ok := strings.Cut(rec.Model, "/")
		switch {
		case !ok || p == "" || name == "":
			return rec, "MODEL_UNSUPPORTED" // cannot be checked against providers
		case !allowed(p):
			return rec, "PROVIDER_NOT_ALLOWED"
		case provider != "" && provider != p, r.Available != nil && !slices.Contains(r.Available, rec.Model):
			return rec, "MODEL_UNSUPPORTED"
		}
		provider = p
	}
	switch {
	case provider == "" && s.Providers != nil:
		return rec, "PROVIDER_REQUIRED"
	case provider != "" && !allowed(provider):
		return rec, "PROVIDER_NOT_ALLOWED"
	}
	return rec, ""
}
