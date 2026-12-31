package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestInvalid(t *testing.T) {
	project(t)
	for _, body := range []string{"", "null", "{}", "{", `{"action":"read","target":"x"}{}`, `{"action":"edit","action":"read","target":"x"}`, `{"action":"read","Target":"x"}`, `{"action":"read","target":"x","risk":null}`, `{"action":"deploy","approved":true,"target":"prod"}`, `{"action":"other","target":"x"}`, `{"action":"edit","target":"../x"}`, strings.Repeat(" ", 16384) + `{"action":"read","target":"x"}`} {
		var buf bytes.Buffer
		if run([]string{"policy", "check", "--json"}, strings.NewReader(body), &buf) != 2 || !strings.Contains(buf.String(), `"status":"BLOCKED"`) {
			t.Fatal(buf.String())
		}
	}
}
