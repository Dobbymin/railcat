package main

import "strings"

// One line per command. Agents have no other way to learn the arguments.
var usage = []string{
	`version`,
	`doctor | config | setup [--dry-run]`,
	`policy check < {"action":"edit","target":"src/a.go","risk":"low"}   action: read test edit commit push merge deploy delete-data change-permissions irreversible-migration force-push skip-checks delete-volume; risk: low medium high critical`,
	`run start < {"run_id":"r1","goal":"...","criteria":["..."],"long":false,"limits":{"calls":10},"tasks":[{"id":"a","playbook":"fix","depends_on":[],"role":"worker","difficulty":"medium"}]}   limits names every dimension under budget: in the config; for parallel writers add "worktree" to each task and "integration":{"worktree":"<path>","checks":["test"]}`,
	`run next --run <id>`,
	`run status [--run <id>]`,
	`run resume --run <id>`,
	`run cancel --run <id>`,
	`run supervise --run <id> [--ttl 5m]`,
	`run claim --run <id> --task <id> --owner <name> --amount calls=1 [--cli claude|codex|agy|gemini] [--provider <vendor>] [--available <provider/model,...>] [--model <provider/model>] [--role <role>] [--difficulty <level>] [--pid <worker>] [--ttl 5m]   models.max_usage (1..100 percent) requires --cli for new work; --amount once per limited dimension; prints the lease version`,
	`run heartbeat --run <id> --task <id> --owner <name> --version <lease version> [--ttl 5m]`,
	`run release --run <id> --task <id> --owner <name> --version <lease version>`,
	`run finish --run <id> --task <id> --owner <name> --version <lease version> --status DONE|FAILED|BLOCKED [--result <text>] [--used calls=1]`,
	`run intend --run <id> --task <id> --owner <name> --version <lease version> --op <operation id> --action <policy action> --target <target> [--risk <level>] [--request-id <id>]`,
	`run resolve --run <id> --task <id> --owner <name> --version <lease version> --op <operation id> --state DONE|NOT_EXECUTED|BLOCKED [--external-id <id>]`,
	`automation add --run <id> [--timeout 1h] -- <command> [args]   only when the user asked for it; registers the one command that may continue this run unattended and prints the line for a scheduler`,
	`automation list`,
	`automation remove --run <id>`,
	`automation run --run <id>   for the scheduler: starts the registered command, or refuses and starts nothing`,
	`failures   read only: failed checks, review findings, stopped tasks and failed scheduled commands of this project, grouped by subject, the most frequent first`,
	`quota [--cli claude|codex|agy|gemini]   show CLI usage and reset times`,
	`models [--cli claude|codex|agy|gemini]   list installed CLI models and the newest match per tier`,
	`model --role <role> [--difficulty <level>] [--model <provider/model>] [--provider <vendor>] [--available <provider/model,...>] [--cli claude|codex|agy|gemini]   omit --cli to turn off automatic choice`,
	`verify run --check <name> [--run <id> --task <id>] -- <command> [args]`,
	`verify record --check <name> --result PASS|FAIL|BLOCKED|SKIPPED|NOT_APPLICABLE --reason <text> [--run <id> --task <id>]`,
	`verify status [--require <name,name>] [--run <id> --task <id>]`,
	`review record --author <vendor> --reviewer <vendor> [--run <id> --task <id>] < {"findings":[{"grade":"P1","location":"a.go:3","summary":"...","evidence":"...","violates_contract":false}],"resolutions":[{"id":1,"action":"fixed|dismissed","reason":"..."}]}`,
	`review cross --author <vendor> --provider anthropic|openai|google [--model <name>] [--timeout 10m] [--run <id> --task <id>]   checks models.max_usage when set`,
	`review status [--run <id> --task <id>]`,
	`review gate --author <vendor> [--require <check,check>] [--base <commit>] [--risk <level>] [--run <id> --task <id>]`,
	`mcp   optional MCP server on stdin and stdout: policy check, verify status and review gate with the same answers`,
}

// help returns the usage lines that start with the given words, or all of them.
func help(words []string) string {
	prefix := strings.Join(words, " ")
	var b strings.Builder
	for _, line := range usage {
		if prefix == "" || line == prefix || strings.HasPrefix(line, prefix+" ") {
			b.WriteString("railcat " + line + "\n")
		}
	}
	if b.Len() == 0 {
		return help(nil)
	}
	return b.String() + "--json prints the answer as JSON\n"
}

// correct says how the command that was refused is written.
func correct(words ...string) string {
	prefix := strings.Join(words, " ") + " "
	for _, line := range usage {
		if strings.HasPrefix(line, prefix) {
			return "usage: railcat " + line
		}
	}
	return "railcat help lists every command"
}
