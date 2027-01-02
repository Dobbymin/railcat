package main

import (
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/Dobbymin/railcat/internal/catalog"
	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
)

// The CLIs start slowly on a busy machine.
const probeTimeout = 30 * time.Second

func cliProvider(command, cli, requested string) (string, execution.Response) {
	provider := catalog.Provider(cli)
	if provider == "" {
		return "", execution.Response{Status: "BLOCKED", Code: "INVALID_MODEL_REQUEST", NextAction: correct(command)}
	}
	if requested != "" && requested != provider {
		return "", execution.Response{Status: "BLOCKED", Code: "MODEL_UNSUPPORTED", NextAction: "use provider " + provider + " for " + cli}
	}
	return provider, execution.Response{}
}

func selectCLI(s config.Settings, req execution.ModelRequest, cli string) execution.Response {
	provider, failure := cliProvider("model", cli, req.Provider)
	if failure.Code != "" {
		return failure
	}
	req.Provider = provider
	rec, code := execution.SelectModel(s, req, false)
	r := execution.Response{Status: "OK", Code: "OK", Model: &rec}
	if code != "" {
		r.Status, r.Code = "BLOCKED", code
		return r
	}
	l := catalog.Probe(execution.Toplevel(s.Root), cli, probeTimeout)
	if l.State != catalog.OK && l.State != catalog.Unavailable {
		return execution.Response{Status: "BLOCKED", Code: l.State, NextAction: l.NextAction()}
	}
	r.Detail = l.Notice()
	if rec.Model != "" {
		if !slices.Contains(l.IDs, strings.TrimPrefix(rec.Model, provider+"/")) {
			if l.State == catalog.OK {
				rec.Reason += ", user choice kept, not in the list"
			} else {
				rec.Reason += ", user choice kept, list unavailable"
			}
		}
	} else {
		var reason string
		rec.Model, reason = l.Pick(rec.Tier)
		rec.Reason += ", " + reason
	}
	if l.Login == "unknown" {
		rec.Reason += ", login unknown"
	}
	return r
}

type overview struct {
	catalog.Listing
	Tiers      map[string]string `json:"tiers,omitempty"`
	Notices    []string          `json:"notices,omitempty"`
	NextAction string            `json:"next_action,omitempty"`
}

func models(s config.Settings, cli string, machine bool, out io.Writer) int {
	names := catalog.CLIs
	if cli != "" {
		if !slices.Contains(names, cli) {
			return print(execution.Response{Status: "BLOCKED", Code: "INVALID_COMMAND", NextAction: correct("models")}, machine, out)
		}
		names = []string{cli}
	}
	top := execution.Toplevel(s.Root)
	rows := make([]overview, len(names))
	var wg sync.WaitGroup
	for i, name := range names {
		if s.Providers != nil && !slices.Contains(s.Providers, catalog.Provider(name)) {
			rows[i].Listing = catalog.Listing{CLI: name, State: "PROVIDER_NOT_ALLOWED", IDs: []string{}}
			continue
		}
		wg.Go(func() { rows[i].Listing = catalog.Probe(top, name, probeTimeout) })
	}
	wg.Wait()
	tiers := []string{"light", "standard", "deep"}
	var b strings.Builder
	for i := range rows {
		row := &rows[i]
		row.NextAction = row.Listing.NextAction()
		if row.State == catalog.OK {
			row.Tiers = map[string]string{}
			for _, tier := range tiers {
				model, _ := row.Pick(tier)
				if slices.Contains(row.IDs, strings.TrimPrefix(model, catalog.Provider(row.CLI)+"/")) {
					row.Tiers[tier] = model
				}
			}
		}
		if notice := row.Notice(); notice != "" {
			row.Notices = append(row.Notices, notice)
		}
		if row.CLI == "agy" && cli == "" {
			row.Notices = append(row.Notices, row.NewerClaude(rows[0].Listing)...)
		}
		fmt.Fprintf(&b, "%s %s version=%s login=%s\n", row.CLI, row.State, row.Version, row.Login)
		for _, tier := range tiers {
			if model := row.Tiers[tier]; model != "" {
				fmt.Fprintf(&b, "  %s %s\n", tier, model)
			}
		}
		if len(row.IDs) > 0 {
			fmt.Fprintf(&b, "  models: %s\n", strings.Join(row.IDs, ", "))
		}
		for _, notice := range row.Notices {
			fmt.Fprintln(&b, " ", notice)
		}
		if row.NextAction != "" {
			fmt.Fprintln(&b, "  next:", row.NextAction)
		}
	}
	if machine {
		b.Reset()
		if json.NewEncoder(&b).Encode(rows) != nil {
			return 1
		}
	}
	if _, err := io.WriteString(out, b.String()); err != nil {
		return 1
	}
	if slices.ContainsFunc(rows, func(r overview) bool { return r.State == catalog.Interrupted }) {
		return 2
	}
	return 0
}
