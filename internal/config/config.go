// Package config reads preferences and combines restrictive policy layers.
package config

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"
)

var invalid = errors.New("invalid configuration")
var modes = []string{"guided", "auto", "autopilot"}
var workflows = []string{"none", "local", "pr", "github"}

// Roles are the agent roles a model can be set for.
var Roles = []string{"researcher", "worker", "reviewer", "debater", "verifier", "architect", "steward"}

type Settings struct {
	Root           string          `json:"-"`
	Mode           string          `json:"mode"`
	Workflow       string          `json:"workflow"`
	MaxRounds      int             `json:"max_rounds"`
	Packs          map[string]bool `json:"packs"`
	Automation     bool            `json:"automation"`
	High, Critical []string        `json:"-"`
	// Providers is nil when no layer restricts them. Empty allows none.
	Providers []string          `json:"providers,omitempty"`
	MaxUsage  int               `json:"max_usage,omitempty"`
	Models    map[string]string `json:"models,omitempty"` // by role, as provider/model
	Budget    map[string]int64  `json:"budget,omitempty"` // project limits by dimension
	Parallel  int               `json:"parallel"`         // tasks claimed at once in the project
}
type layer struct {
	parallel  int // github.parallel, 0 when unset
	Version   int `yaml:"schema_version"`
	Execution struct{ Mode string }
	Git       struct{ Workflow string }
	Review    struct {
		Rounds int `yaml:"max_rounds"`
	}
	Automation struct{ Enabled *bool }
	Packs      map[string]bool
	Risk       struct{ High, Critical []string }
	Models     struct {
		Providers []string
		MaxUsage  int `yaml:"max_usage"`
		Roles     map[string]string
	}
	Budget map[string]int64
}

// Keep legacy and extension keys verbatim, but reject misspelled policy fields.
func parse(b []byte) (layer, error) {
	var l layer
	d := yaml.NewDecoder(bytes.NewReader(b))
	var doc yaml.Node
	var fields map[string]yaml.Node
	if d.Decode(&doc) != nil || doc.Decode(&fields) != nil || fields == nil || d.Decode(new(any)) != io.EOF {
		return l, invalid
	}
	for i, node := range doc.Content[0].Content {
		if i%2 == 0 && node.Tag != "!!str" {
			return l, invalid
		}
	}
	// The other github keys belong to the skills and stay unchecked.
	if n := fields["github"]; n.Kind == yaml.MappingNode {
		for i := 0; i < len(n.Content); i += 2 {
			if n.Content[i].Value == "parallel" && (n.Content[i+1].Tag != "!!int" || n.Content[i+1].Decode(&l.parallel) != nil || l.parallel < 1) {
				return l, invalid
			}
		}
	}
	for k, n := range fields {
		allowed := map[string]string{"execution": "mode", "git": "workflow", "review": "max_rounds", "automation": "enabled", "risk": "high critical", "packs": "scaffold migrate deploy observability", "models": "providers roles max_usage", "budget": "*"}[k]
		if allowed == "" {
			continue
		}
		if n.Kind != yaml.MappingNode {
			return l, invalid
		}
		for i := 0; i < len(n.Content); i += 2 {
			v := n.Content[i+1]
			if k == "risk" || (k == "models" && n.Content[i].Value == "providers") {
				if v.Kind != yaml.SequenceNode {
					return l, invalid
				}
				for _, p := range v.Content {
					if p.Tag != "!!str" {
						return l, invalid
					}
				}
			}
			if k == "models" && n.Content[i].Value == "roles" {
				if v.Kind != yaml.MappingNode {
					return l, invalid
				}
				for j := 0; j < len(v.Content); j += 2 {
					if !slices.Contains(Roles, v.Content[j].Value) || v.Content[j+1].Tag != "!!str" {
						return l, invalid
					}
				}
			}
			if k == "models" && n.Content[i].Value == "max_usage" {
				var limit int
				if v.Tag != "!!int" || v.Decode(&limit) != nil || limit < 1 || limit > 100 {
					return l, invalid
				}
			}
			if k == "budget" && v.Tag != "!!int" {
				return l, invalid
			}
			if (allowed != "*" && !slices.Contains(strings.Fields(allowed), n.Content[i].Value)) || v.Tag == "!!null" || v.Kind == yaml.AliasNode {
				return l, invalid
			}
		}
	}
	if yaml.Unmarshal(b, &l) != nil || l.Version < 0 || l.Version > 2 {
		return l, invalid
	}
	if _, ok := fields["schema_version"]; ok && l.Version == 0 {
		return l, invalid
	}
	if _, ok := fields["execution"]; ok && !slices.Contains(modes, l.Execution.Mode) {
		return l, invalid
	}
	if _, ok := fields["git"]; ok && !slices.Contains(workflows, l.Git.Workflow) {
		return l, invalid
	}
	if _, ok := fields["review"]; ok && l.Review.Rounds < 1 {
		return l, invalid
	}
	for _, p := range append(l.Risk.High, l.Risk.Critical...) {
		if p == "" || path.IsAbs(p) || path.Clean(p) != p || p == ".." || strings.HasPrefix(p, "../") || strings.ContainsAny(p, "\\:*?[]") {
			return l, invalid
		}
	}
	for _, v := range l.Budget {
		if v < 0 {
			return l, invalid
		}
	}
	return l, nil
}

func read(file string) ([]byte, error) {
	for _, p := range []string{filepath.Dir(file), file} {
		f, e := os.Lstat(p)
		if os.IsNotExist(e) {
			return nil, nil
		}
		if e != nil || f.Mode()&os.ModeSymlink != 0 || (p == file && (!f.Mode().IsRegular() || f.Size() > 1<<20)) {
			return nil, invalid
		}
	}
	return os.ReadFile(file)
}

func root() (string, error) {
	cwd, e := os.Getwd()
	if e != nil {
		return "", e
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	candidate := ""
	for p := cwd; ; p = filepath.Dir(p) {
		if _, e := os.Lstat(filepath.Join(p, ".git")); e == nil {
			return p, nil
		} else if !os.IsNotExist(e) {
			return "", e
		}
		if p == home || filepath.Dir(p) == p {
			break
		}
		if candidate == "" {
			for _, name := range []string{"config.yaml", "local.yaml"} {
				if _, e := os.Lstat(filepath.Join(p, ".railcat", name)); e == nil {
					candidate = p
					break
				} else if !os.IsNotExist(e) {
					return "", e
				}
			}
		}
	}
	if candidate != "" {
		return candidate, nil
	}
	return cwd, nil
}

func Load() (Settings, error) {
	s := Settings{Mode: "auto", Workflow: "github", MaxRounds: 3, Packs: map[string]bool{}}
	project, e := root()
	if e != nil {
		return s, e
	}
	home, e := os.UserHomeDir()
	if e != nil {
		return s, e
	}
	s.Root = project
	modeSet, autoSet := false, false
	for i, file := range []string{filepath.Join(home, ".railcat/config.yaml"), filepath.Join(project, ".railcat/config.yaml"), filepath.Join(project, ".railcat/local.yaml")} {
		b, e := read(file)
		if e != nil {
			return s, e
		}
		if b == nil {
			continue
		}
		l, e := parse(b)
		if e != nil {
			return s, e
		}
		if m := l.Execution.Mode; m != "" {
			if i == 2 && slices.Index(modes, m) > slices.Index(modes, s.Mode) {
				return s, invalid
			}
			if !modeSet || slices.Index(modes, m) < slices.Index(modes, s.Mode) {
				s.Mode = m
			}
			modeSet = true
		}
		if w := l.Git.Workflow; w != "" {
			if slices.Index(workflows, w) < slices.Index(workflows, s.Workflow) {
				s.Workflow = w
			}
		}
		if l.Review.Rounds > 0 {
			s.MaxRounds = l.Review.Rounds
		}
		for k, v := range l.Packs {
			s.Packs[k] = v
		}
		if l.Automation.Enabled != nil {
			if i == 2 && *l.Automation.Enabled && !s.Automation {
				return s, invalid
			}
			s.Automation = (!autoSet || s.Automation) && *l.Automation.Enabled
			autoSet = true
		}
		// Restrictions all apply: providers intersect and the lowest limit wins.
		if m := l.Models.MaxUsage; m > 0 && (s.MaxUsage == 0 || m < s.MaxUsage) {
			s.MaxUsage = m
		}
		if p := l.Models.Providers; p != nil {
			if s.Providers == nil {
				s.Providers = p
			} else {
				s.Providers = slices.DeleteFunc(slices.Clone(s.Providers), func(v string) bool { return !slices.Contains(p, v) })
			}
		}
		for k, v := range l.Models.Roles {
			if s.Models == nil {
				s.Models = map[string]string{}
			}
			s.Models[k] = v
		}
		if l.parallel > 0 && (s.Parallel == 0 || l.parallel < s.Parallel) {
			s.Parallel = l.parallel
		}
		for k, v := range l.Budget {
			if s.Budget == nil {
				s.Budget = map[string]int64{}
			}
			if old, ok := s.Budget[k]; !ok || v < old {
				s.Budget[k] = v
			}
		}
		s.High = append(s.High, l.Risk.High...)
		s.Critical = append(s.Critical, l.Risk.Critical...)
	}
	if s.Parallel == 0 {
		s.Parallel = 4
	}
	return s, nil
}
