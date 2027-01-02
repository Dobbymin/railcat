package catalog

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
	"github.com/Dobbymin/railcat/internal/verification"
)

const (
	UsageUnavailable = "USAGE_UNAVAILABLE"
	Reached          = "reached"
	Unknown          = "unknown"
	Below            = "below"
)

type Quota struct {
	CLI     string   `json:"cli"`
	State   string   `json:"state"`
	Reason  string   `json:"reason,omitempty"`
	Windows []Window `json:"windows"`
}

type Window struct {
	Name       string    `json:"name"`
	Scope      string    `json:"scope,omitempty"`
	Used       float64   `json:"used"`
	ResetsAt   time.Time `json:"resets_at,omitzero"`
	thirdParty bool
}

// Percent is for display only: limits are compared unrounded.
func (w Window) Percent() string {
	return strconv.FormatFloat(math.Round(w.Used*100)/100, 'f', -1, 64) + "%"
}

func (q Quota) Verdict(limit float64, model string, now time.Time) (string, Window) {
	if q.State != OK {
		return Unknown, Window{}
	}
	verdict := Unknown
	var deciding, stale Window
	var hasStale bool
	model = strings.ToLower(model)
	for _, w := range q.Windows {
		if w.thirdParty {
			continue
		}
		if q.CLI != "agy" && model != "" {
			words := strings.Fields(w.Scope)
			if len(words) > 0 && !strings.Contains(model, strings.ToLower(words[0])) {
				continue
			}
		}
		if !w.ResetsAt.IsZero() && !w.ResetsAt.After(now) {
			stale, hasStale = w, true
			continue
		}
		if w.Used >= limit {
			if verdict != Reached || w.ResetsAt.IsZero() || (!deciding.ResetsAt.IsZero() && w.ResetsAt.After(deciding.ResetsAt)) {
				deciding = w
			}
			verdict = Reached
		} else if verdict == Unknown || (verdict == Below && w.Used > deciding.Used) {
			verdict, deciding = Below, w
		}
	}
	if hasStale && verdict != Reached {
		return Unknown, stale
	}
	return verdict, deciding
}

func (q Quota) Check(s config.Settings, model, fallback string) execution.Response {
	switch q.State {
	case "CLI_MISSING", "CLI_UNTRUSTED", Interrupted:
		return execution.Response{Code: q.State, NextAction: Listing{CLI: q.CLI, State: q.State}.NextAction()}
	}
	verdict, w := q.Verdict(float64(s.MaxUsage), model, time.Now())
	var r execution.Response
	switch verdict {
	case Reached:
		reset := "reset time unknown"
		wait := "wait until usage resets"
		if !w.ResetsAt.IsZero() {
			reset = w.ResetsAt.Local().Format("2006-01-02 15:04:05 -07:00")
			wait = "wait until " + reset
		}
		r.Code = "USAGE_LIMIT"
		name := w.Name
		if w.Scope != "" {
			name += " (" + w.Scope + ")"
			if q.CLI != "agy" { // an agy scope is the group of every model railcat runs there
				wait += ", or ask the user before using another " + q.CLI + " model with --model"
			}
		}
		r.Detail = fmt.Sprintf("%s %s used %s, limit %d%%, %s", q.CLI, name, w.Percent(), s.MaxUsage, reset)
		var others []string
		for _, cli := range CLIs {
			if cli != q.CLI && slices.Contains(s.Providers, Provider(cli)) {
				others = append(others, cli)
			}
		}
		r.NextAction = wait + " or ask the user to allow another CLI in models.providers"
		if len(others) > 0 {
			r.NextAction = wait + " or ask the user before using " + strings.Join(others, ", ") + " (usage not checked, see railcat quota)"
		}
	case Unknown:
		r.Detail = q.CLI + " usage unknown (확인 불가)"
		if fallback != "" {
			r.Detail += ", " + fallback
		} else {
			r.Code = "USAGE_UNKNOWN"
			r.NextAction = "set budget.calls or budget.seconds and start a new run"
		}
	}
	return r
}

func Usage(top, cli string, timeout time.Duration) Quota {
	q := Quota{CLI: cli, State: UsageUnavailable, Reason: "unsupported", Windows: []Window{}}
	if cli == "gemini" || Provider(cli) == "" {
		return q
	}
	r := newRunner(top, cli, timeout, &q.State)
	if r == nil {
		q.Reason = "CLI unavailable"
		return q
	}
	q.Reason = "invalid or empty usage"
	var out, result string
	switch cli {
	case "claude":
		v := r.version()
		if v == "" || older(v, "2.1.273") {
			if q.State == Interrupted {
				q.Reason = "interrupted"
			} else {
				q.Reason = "Claude version unavailable or too old"
			}
			return q
		}
		out, result = r.claude(`{"type":"user","message":{"role":"user","content":"/usage"},"parent_tool_use_id":null,"session_id":""}` + "\n")
	case "codex":
		const input = `{"id":1,"method":"initialize","params":{"clientInfo":{"name":"railcat","version":"dev"}}}
{"method":"initialized"}
{"id":2,"method":"account/rateLimits/read","params":{"excludeResetCreditDetails":true}}
`
		out, result = r.run(input, "app-server")
	case "agy":
		out, result = r.run("", "usage", "--json")
	}
	if q.State == Interrupted {
		q.Reason = "interrupted"
		return q
	}
	if result != verification.Pass && cli != "codex" {
		q.Reason = "query failed"
		return q
	}
	if windows := parseUsage(cli, out); len(windows) > 0 {
		q.State, q.Reason, q.Windows = OK, "", windows
	}
	return q
}

type codexOutput struct {
	out    *Capped
	stdin  *os.File
	offset int
}

type reply struct {
	ID            int
	Result, Error json.RawMessage
}

// The server drops pending replies on EOF, even after it has read the request.
func (c *codexOutput) Write(p []byte) (int, error) {
	n, err := c.out.Write(p)
	if c.stdin == nil || c.out.Over {
		return n, err
	}
	buf := c.out.Buffer.Bytes()
	for {
		line, _, complete := bytes.Cut(buf[c.offset:], []byte{'\n'})
		if !complete {
			break
		}
		c.offset += len(line) + 1
		var v reply
		if json.Unmarshal(line, &v) == nil && v.ID == 2 && (v.Result != nil || v.Error != nil) {
			c.stdin.Close()
			c.stdin = nil
			break
		}
	}
	return n, err
}

func parseUsage(cli, out string) []Window {
	switch cli {
	case "codex":
		for line := range strings.SplitSeq(out, "\n") {
			var v reply
			if json.Unmarshal([]byte(line), &v) == nil && v.ID == 2 && (v.Result != nil || v.Error != nil) {
				if v.Error != nil {
					return nil
				}
				return codexWindows(v.Result)
			}
		}
	case "claude":
		for line := range strings.SplitSeq(out, "\n") {
			var v struct {
				Type   string
				Report *struct {
					RateLimits struct {
						Limits []struct {
							Kind, Group string
							Percent     *float64
							Reset       time.Time `json:"resets_at"`
							Scope       struct {
								Model struct {
									DisplayName string `json:"display_name"`
								}
							}
						}
					} `json:"rate_limits"`
				} `json:"usage_report"`
			}
			if json.Unmarshal([]byte(line), &v) != nil || v.Type != "assistant" || v.Report == nil {
				continue
			}
			var windows []Window
			for _, l := range v.Report.RateLimits.Limits {
				if l.Percent == nil || *l.Percent < 0 {
					return nil
				}
				name := l.Kind
				if name == "" {
					name = l.Group
				}
				windows = append(windows, Window{Name: name, Scope: l.Scope.Model.DisplayName, Used: *l.Percent, ResetsAt: l.Reset})
			}
			return windows
		}
	case "agy":
		var v struct {
			Status  string
			Command struct {
				Data struct {
					Groups []struct {
						Name    string
						Buckets []struct {
							ID, Window string
							Remaining  *float64  `json:"remaining_fraction"`
							Reset      time.Time `json:"reset_time"`
						}
					}
				}
			}
		}
		if json.Unmarshal([]byte(out), &v) != nil || v.Status != "SUCCESS" {
			return nil
		}
		var windows []Window
		for _, g := range v.Command.Data.Groups {
			for _, b := range g.Buckets {
				if b.Remaining == nil || *b.Remaining < 0 || *b.Remaining > 1 {
					return nil
				}
				// Rounded: 100*(1-0.8) is just below 20 and would miss a limit of 20.
				windows = append(windows, Window{Name: b.Window, Scope: g.Name, Used: math.Round(1e8*(1-*b.Remaining)) / 1e6, ResetsAt: b.Reset, thirdParty: strings.HasPrefix(b.ID, "3p-")})
			}
		}
		return windows
	}
	return nil
}

type codexWindow struct {
	UsedPercent *float64
	ResetsAt    *int64
}

type codexLimits struct {
	LimitID, LimitName, NormalModelSlug string
	Primary, Secondary                  *codexWindow
	IndividualLimit                     *struct {
		Limit            string
		RemainingPercent *float64
		ResetsAt         *int64
	}
	SpendControlReached  bool
	RateLimitReachedType any
}

func codexWindows(data json.RawMessage) []Window {
	var v struct {
		OrdinaryUsageAllowed *bool
		RateLimits           codexLimits
		RateLimitsByLimitID  map[string]codexLimits
	}
	if json.Unmarshal(data, &v) != nil {
		return nil
	}
	base := v.RateLimits
	if base.LimitID == "" {
		base.LimitID = "codex"
	}
	delete(v.RateLimitsByLimitID, base.LimitID)
	ids := []string{base.LimitID}
	for id := range v.RateLimitsByLimitID {
		ids = append(ids, id)
	}
	slices.Sort(ids[1:])
	var windows []Window
	for i, id := range ids {
		l, scope := base, ""
		if i > 0 {
			l = v.RateLimitsByLimitID[id]
			scope = l.LimitName
			if scope == "" {
				scope = l.NormalModelSlug
			}
			if scope == "" {
				scope = id
			}
		}
		add := func(name string, used float64, reset *int64) {
			w := Window{Name: name, Scope: scope, Used: used}
			if reset != nil {
				w.ResetsAt = time.Unix(*reset, 0).UTC()
			}
			windows = append(windows, w)
		}
		other := l.SpendControlReached || l.RateLimitReachedType != nil && l.RateLimitReachedType != "rate_limit_reached"
		full := false // a full window already says when the limit reopens
		for j, p := range []*codexWindow{l.Primary, l.Secondary} {
			if p == nil {
				continue
			}
			if p.UsedPercent == nil || *p.UsedPercent < 0 {
				return nil
			}
			add([]string{"primary", "secondary"}[j], *p.UsedPercent, p.ResetsAt)
			if *p.UsedPercent >= 100 && p.ResetsAt != nil && time.Unix(*p.ResetsAt, 0).After(time.Now()) {
				full = true
			}
		}
		if p := l.IndividualLimit; p != nil && p.Limit != "unlimited" {
			if p.RemainingPercent == nil || *p.RemainingPercent < 0 || *p.RemainingPercent > 100 {
				return nil
			}
			add("individual", 100-*p.RemainingPercent, p.ResetsAt)
		}
		if l.RateLimitReachedType == "rate_limit_reached" || i == 0 && v.OrdinaryUsageAllowed != nil && !*v.OrdinaryUsageAllowed {
			other = other || !full
		}
		if other {
			add("reached", 100, nil)
		}
	}
	return windows
}
