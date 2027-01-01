package review

import (
	"encoding/json"
	"os"
	"testing"
)

// The cases are shared with on-merge.mjs, so that both answer the same.
func TestDeploysOnMerge(t *testing.T) {
	b, err := os.ReadFile("../../scripts/tests/fixtures/on-merge.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, File, Text string
		Changed          []string
		Deploys          bool
	}
	if err := json.Unmarshal(b, &cases); err != nil || len(cases) == 0 {
		t.Fatal(err, len(cases))
	}
	for _, c := range cases {
		if c.File == "" {
			c.File = ".github/workflows/x.yml"
		}
		if c.Changed == nil {
			c.Changed = []string{"src/a.ts"}
		}
		if got := deploysOnMerge(c.File, c.Text, "main", c.Changed); got != c.Deploys {
			t.Errorf("%s: got %v", c.Name, got)
		}
	}
}
