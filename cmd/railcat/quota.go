package main

import (
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"sync"

	"github.com/Dobbymin/railcat/internal/catalog"
	"github.com/Dobbymin/railcat/internal/config"
	"github.com/Dobbymin/railcat/internal/execution"
)

func quota(s config.Settings, cli string, machine bool, out io.Writer) int {
	names := catalog.CLIs
	if cli != "" {
		if !slices.Contains(names, cli) {
			return print(execution.Response{Status: "BLOCKED", Code: "INVALID_COMMAND", NextAction: correct("quota")}, machine, out)
		}
		names = []string{cli}
	}
	top := execution.Toplevel(s.Root)
	rows := make([]catalog.Quota, len(names))
	var wg sync.WaitGroup
	for i, name := range names {
		if s.Providers != nil && !slices.Contains(s.Providers, catalog.Provider(name)) {
			rows[i] = catalog.Quota{CLI: name, State: "PROVIDER_NOT_ALLOWED", Windows: []catalog.Window{}}
			continue
		}
		wg.Go(func() { rows[i] = catalog.Usage(top, name, probeTimeout) })
	}
	wg.Wait()
	var b strings.Builder
	if machine {
		if json.NewEncoder(&b).Encode(rows) != nil {
			return 1
		}
	} else {
		for _, row := range rows {
			if row.State != catalog.OK {
				fmt.Fprintf(&b, "%s %s unknown (확인 불가)\n", row.CLI, row.State)
				continue
			}
			for _, w := range row.Windows {
				scope := w.Scope
				if scope == "" {
					scope = "all"
				}
				reset := "unknown (확인 불가)"
				if !w.ResetsAt.IsZero() {
					reset = w.ResetsAt.Local().Format("2006-01-02 15:04:05 -07:00")
				}
				fmt.Fprintf(&b, "%s %s scope=%s used=%s reset=%s\n", row.CLI, w.Name, scope, w.Percent(), reset)
			}
		}
	}
	if _, err := io.WriteString(out, b.String()); err != nil {
		return 1
	}
	if slices.ContainsFunc(rows, func(q catalog.Quota) bool { return q.State == catalog.Interrupted }) {
		return 2
	}
	return 0
}
