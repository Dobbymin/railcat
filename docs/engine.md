# 실행 엔진

[README로 돌아가기](../README.md)

## 실행 엔진 (선택)

플러그인만으로 기본 흐름을 진행할 수 있습니다. 엔진은 작업 상태, 예산, 검증 증거를 기록할 때 사용합니다. Claude Code, Codex, Antigravity에서 같은 CLI를 사용합니다.

### 설치

엔진은 v0.15.0부터 설치할 수 있습니다. v0.14.0 이하는 서명 파일이 없어 거부합니다. `gh auth login`으로 로그인한 GitHub CLI가 필요하며, `gh attestation verify`로 서명을 확인합니다. 저장소를 clone한 폴더에서 실행합니다.

```bash
git clone https://github.com/Dobbymin/railcat.git
cd railcat
./install.sh --engine
```

버전을 생략하면 그 폴더의 `package.json` 버전을 설치합니다. `./install.sh --engine vX.Y.Z`로 버전을 지정할 수 있습니다. 설치 위치는 `~/.railcat/engine/railcat`이며 PATH에 자동으로 추가하지 않습니다. 아래 예시의 `railcat`은 이 파일을 뜻합니다. 현재 셸에 PATH를 추가하려면 다음을 실행합니다.

```bash
export PATH="$HOME/.railcat/engine:$PATH"
```

활성화 진단에 실패하면 이전 바이너리로 돌아갑니다. 설치 중 강제 종료되어 `~/.railcat/engine/.lock`이 남으면 재설치를 거부합니다. 다른 설치가 실행 중이 아닌지 확인한 뒤 `rmdir ~/.railcat/engine/.lock`으로 지웁니다.

### 설정과 정책 판정

```bash
railcat doctor --json
railcat config --json
railcat setup --dry-run
printf '%s\n' '{"action":"edit","target":"auth/session.go","risk":"medium"}' | railcat policy check --json
```

- `doctor`는 설정을 읽고 PATH에서 찾은 실행 파일만 표시합니다. 로그인, 훅 작동, 모델 지원은 확인하지 않습니다.
- 프로젝트 루트에서 `setup`을 실행하면 `.railcat/config.yaml`을 만들거나 기존 설정에 `schema_version: 2`를 적용합니다. 변경 전 원본은 `~/.railcat/backups/`에 보존합니다. 개인 설정 `.railcat/local.yaml`은 Git 추적에서 제외하세요.
- 기본값은 `execution.mode: auto`, `git.workflow: github`, `review.max_rounds: 3`입니다. 전역 `~/.railcat/config.yaml`, 프로젝트, 개인 순으로 읽습니다. Git 권한은 가장 좁은 범위로 제한하고 `risk.high`, `risk.critical` 경로 목록은 합칩니다. 경로는 저장소 기준으로 입력합니다.
- `policy check`는 요청만 판정합니다. 예시 결과는 `ASK`이며 종료 코드는 2입니다. `ALLOW`만 0입니다. 현재 직접 승인 수단이 없어 `critical`은 항상 차단합니다. 실제 명령 실행과 diff 검증은 하지 않습니다.

### 목표 실행

목표 실행은 `run` 명령으로 기록합니다. `run` 명령은 작업, 모델, 외부 명령을 직접 실행하지 않습니다. 프로젝트 예산과 모델 설정은 `.railcat/config.yaml`에 둡니다.

```yaml
budget: {calls: 100}              # 프로젝트 상한. 여러 설정 중 가장 작은 값
models:
  providers: [anthropic]          # 허용 제공자. 여러 설정의 교집합
  roles: {reviewer: anthropic/claude-opus}   # provider/model
```

```bash
railcat run start <<'JSON'
{"run_id":"g1","goal":"로그인 고치기","criteria":["테스트 통과"],"limits":{"calls":10},
 "tasks":[{"id":"a","playbook":"investigate","role":"researcher"},{"id":"b","playbook":"fix","depends_on":["a"]}]}
JSON
railcat run claim --run g1 --task a --owner claude --amount calls=3 --provider anthropic
railcat run finish --run g1 --task a --owner claude --version 1 --status DONE --used calls=2
railcat run status --run g1
```

`next`, `heartbeat`, `release`, `intend`, `resolve`, `resume`, `cancel`, `supervise`와 `railcat model`도 있습니다. 끊긴 실행은 `status`가 알려 줄 뿐이며, 아래처럼 등록하지 않으면 자동으로 재개하지 않습니다. 계획의 `limits`에는 `budget`의 모든 항목을 적습니다. 실행에 적용되는 항목은 시작할 때 정해집니다. 나중에 `budget`에 추가한 항목은 새 실행부터 적용되고, 뺀 항목은 그 항목으로 시작한 실행에 남습니다.

### CLI별 모델 조회와 선택

`railcat models`는 허용된 CLI를 실행해 버전, 로그인 상태, 전체 모델 목록과 등급별 최신 모델을 보여 줍니다. `--cli claude`처럼 지정하면 해당 CLI만 조회합니다. 조회할 때 프로젝트 코드는 보내지 않습니다.

`railcat model --role debater --cli claude`는 모델과 등급, 선택 이유를 출력합니다. 기본 등급은 `researcher`와 `steward`가 `light`, `worker`와 `verifier`가 `standard`, `reviewer`, `debater`, `architect`가 `deep`입니다. `--difficulty low`나 `high`로 한 단계 낮추거나 높일 수 있습니다. `debater`는 파일을 수정하지 않습니다.

`--model`이 가장 우선이고 다음은 `models.roles`입니다. 지정한 모델이 목록에 없어도 그대로 표시합니다. 둘 다 없으면 해당 등급의 최신 모델을 고릅니다. 목록을 읽지 못했거나 해당 계열이 없으면 Claude는 `haiku`, `sonnet`, `opus` 중 해당 등급의 별칭을 쓰고 나머지는 모델명을 비워 CLI 기본값을 씁니다. 자동 선택을 끄려면 `--cli`를 생략하세요.

Claude Code가 2.1.354보다 오래됐고 Opus 5.6이나 Sonnet 5.6이 목록에 없으면 빠진 모델과 `claude update` 명령을 안내합니다. 업데이트는 사용자가 직접 실행합니다. [Claude Code 모델 설정](https://code.claude.com/docs/en/model-config)

### 남은 사용량 확인

`railcat quota`로 CLI별 사용률과 초기화 시각을 확인하세요. 하나만 보려면 `railcat quota --cli codex`처럼 지정하세요. Claude Code 2.1.273 이상은 `/usage` 보고서, Codex는 `app-server`, Antigravity는 `agy usage`에서 읽습니다. Gemini CLI는 사용량 조회를 지원하지 않습니다.

`.railcat/config.yaml`에 `models: {max_usage: 80}`처럼 1~100 사이의 정수로 한도를 정하세요. 여러 설정에 값이 있으면 가장 낮은 값을 씁니다. `railcat run claim`에는 작업에 쓸 CLI를 `--cli codex`처럼 지정하세요. 사용률이 한도에 도달하면 새 작업과 `review cross`를 시작하지 않습니다. 이미 시작한 작업은 끝내고 결과를 저장할 수 있습니다. 다른 CLI로 자동 전환하지 않습니다.

사용량을 확인할 수 없으면 실행에 `budget.calls`나 `budget.seconds` 한도가 있을 때만 새 작업을 시작합니다. `review cross`는 `--timeout`으로 시간을 제한합니다. 사용량 확인을 끄려면 모든 설정에서 `models.max_usage`를 삭제하세요.

### 예약으로 이어 가기

끊긴 실행을 예약으로 이어 가려면 두 가지를 직접 정합니다. `.railcat/config.yaml`에 `automation: {enabled: true}`를 적고, 이어 갈 실행과 명령을 등록합니다. 둘 중 하나라도 없으면 아무것도 시작하지 않습니다.

```bash
railcat automation add --run g1 --timeout 1h -- claude -p "Continue railcat run g1" --allowedTools "Read,Edit,Skill,Bash(~/.railcat/engine/railcat help *),Bash(~/.railcat/engine/railcat run *)"
railcat automation list
railcat automation remove --run g1
```

`add`는 스케줄러에 넣을 한 줄(`cd ... && ... railcat automation run --run g1`)을 출력합니다. cron, launchd, 에이전트의 예약 기능에는 이 줄만 넣으세요. 엔진은 예약을 직접 등록하지 않습니다. crontab에서는 `%`를 `\%`로 적어야 합니다. `--allowedTools`에 `railcat *` 전체를 허용하면 `verify run`으로 아무 명령이나 실행할 수 있으니, 검사가 필요하면 그 명령까지 적어 허용하세요.

- 진행 중(`ACTIVE`)이고 지금 할 수 있는 작업이 있으며, 예산이 남고, 살아 있는 작업자가 없을 때만 명령을 시작합니다. 맡은 작업의 lease가 끝났어도 `claim`에 `--pid`가 없었다면 작업자가 떠났는지 알 수 없어 `WORKER_UNKNOWN`으로 거부합니다. 확인한 뒤 `run resume`을 실행하면 이어 갈 수 있습니다. 끝난 작업과 사용한 예산은 유지됩니다.
- 막히거나 실패하거나 예산이 소진된 실행은 다시 열지 않습니다. 원인을 확인한 뒤 `run resume`으로 직접 여세요.
- 작업을 하나도 끝내지 못하고 세 번 시작하면 `NO_PROGRESS`로 멈춥니다. `automation add`를 다시 실행하면 풀립니다.
- 같은 실행은 동시에 하나만 시작합니다. 엔진이 강제 종료돼도 시작한 명령과 그 명령이 남긴 백그라운드 프로세스가 끝날 때까지 `ALREADY_RUNNING`입니다. 그동안 다른 세션의 `run claim`과 `run resume`은 `AUTOMATION_RUNNING`으로 거부합니다.
- 시작한 명령에서는 등록한 실행만 진행할 수 있고, 새 실행이나 등록, `resume`, `cancel`은 거부합니다. 환경 변수(`RAILCAT_AUTOMATION`)로 구분하므로 명령이 일부러 지우면 막지 못합니다.
- 등록은 한 실행에 묶입니다. 실행 없이 주기적으로 반복하는 작업은 아직 지원하지 않습니다. 운영 로그 허용(`observability:`)은 별도 설정입니다.

### 병렬 작업(swarm)

독립된 작업은 동시에 진행할 수 있습니다(swarm). 엔진이 없거나 서브에이전트를 쓸 수 없으면 하나씩 진행합니다. "병렬로 나눠서 해줘"처럼 요청하면 메인 세션이 작업마다 worktree를 만들고, 결과를 통합 worktree에 하나씩 합친 뒤 다시 검사합니다. 계획에는 작업별 `worktree`와 통합 위치를 적습니다.

```json
"integration": {"worktree": "../app-integration", "checks": ["test"]}
```

- 동시에 맡을 수 있는 작업 수는 프로젝트 전체에서 `github.parallel`(기본 4)까지입니다. 여러 설정 중 가장 작은 값을 씁니다. 이 제한은 swarm이 아닌 `run`에도 적용됩니다.
- 파일을 고치는 두 작업은 같은 worktree를 동시에 쓸 수 없습니다(`WORKTREE_BUSY`). swarm이 아닌 `run`도 같습니다.
- `integration`이 있는 계획에서는 커밋을 통합 worktree에 합치고, 합친 내용으로 `verify run` 검사를 통과해야 `DONE`이 됩니다.
- 병합이 충돌하면 그 작업과 그 작업을 기다리는 작업만 멈춥니다. 나머지는 계속합니다.
- 엔진은 worktree 생성, 작업 실행, 병합을 하지 않습니다. 에이전트가 한 일을 Git 상태로 확인해 거부하거나 기록합니다.

### 여러 안 비교(arena)

같은 문제의 여러 해법을 비교할 수도 있습니다(arena). 엔진 없이도 쓸 수 있습니다. "여러 안을 비교해줘"처럼 요청하면 설계안을 먼저 비교하고, 설계만으로 판단할 수 없을 때 구현안을 비교합니다.

- 필수 조건, 가중치, 후보 수는 시작 전에 정합니다. 후보 수는 평가와 재측정 몫을 뺀 예산 안에서 정하고, 둘 이상을 감당할 수 없으면 비교하지 않습니다.
- 모든 후보를 같은 시나리오로 측정합니다. 필수 조건을 어긴 후보는 평가 전에 제외합니다.
- 평가자는 작성자, 모델, 브랜치를 모르는 상태에서 익명 후보만 비교합니다.
- 선정안에 다른 후보의 장점을 더하면 다시 측정합니다. 나빠지면 더하기 전 커밋으로 돌아갑니다.
- 최종 선택은 `guided`에서는 사용자가, `auto`에서는 중대한 설계를 제외하고 에이전트가, `autopilot`에서는 허용 범위 안에서 에이전트가 합니다.
- 익명 처리와 측정은 에이전트가 지침에 따라 합니다. 엔진은 예산, 작업 순서, 검사 기록만 강제합니다.

### 검증 증거

검증 증거는 `verify` 명령으로 남깁니다. `run`은 명령을 현재 worktree에서 호출자 권한으로 직접 실행해 종료 코드를 기록하고, `record`는 화면 확인처럼 명령이 없는 검사를 "보고됨"으로 기록합니다.

```bash
railcat verify run --check unit -- go test ./...
railcat verify record --check screen --result SKIPPED --reason "display 없음"
railcat verify status --require unit,screen   # 모두 충족할 때만 종료 코드 0
```

증거는 당시 커밋과 미커밋 내용에 묶여 있어 이후 수정하면 무효가 됩니다. `run finish`의 결과 문구는 검사 통과로 세지 않습니다. 로그는 `~/.railcat/state/<uuid>/evidence/`에 비밀값을 가려 저장하며(완전하지 않습니다) 자동 삭제하거나 업로드하지 않습니다.

### 리뷰와 머지 판정

리뷰와 머지 판정은 `review` 명령으로 남깁니다. `record`는 별도 에이전트가 낸 결과를 "보고됨"으로, `cross`는 엔진이 다른 벤더의 CLI를 읽기 전용으로 직접 실행한 결과를 "관측됨"으로 기록합니다. `cross`는 `models.providers`에 적힌 제공자에게만 코드를 보냅니다. 적혀 있지 않으면 거부합니다. `models.roles.reviewer`가 다른 제공자의 모델이면 바꿔 쓰지 않고 거부하니 `--model`로 지정하세요. `gate`는 판정만 하고 아무것도 머지하지 않습니다.

```bash
railcat review cross --author anthropic --provider openai
railcat review status                                         # 열린 지적과 id
railcat review gate --require unit,screen --author anthropic  # 자동 머지 조건을 모두 충족할 때만 종료 코드 0
```

`gate`는 커밋한 현재 내용에 필수 검사, 별도 리뷰, 열린 P0/P1/계약 위반 P2 없음을 모두 요구합니다. 위험도가 high면 다른 벤더의 관측된 리뷰도 필요하고 critical은 항상 거부합니다. `execution.mode: autopilot`이 아니면 사용자 승인이 필요하다고 답합니다. 머지가 배포를 시작하는 workflow나 설정이 있으면 `DEPLOY_APPROVAL_REQUIRED`로 거부합니다. 검사 이름과 `--author`는 넘긴 값을 믿으며, `record`로만 남긴 PASS는 받지 않습니다. 지적은 같은 파일을 바꾸는 다른 브랜치에도 적용됩니다. 닫은 리뷰의 브랜치에서만 닫히므로, 머지 뒤에도 그 파일을 바꾸는 브랜치는 자기 리뷰에서 한 번 더 닫아야 합니다.

### 반복 실패 모아 보기

`railcat failures`는 이 프로젝트에 기록된 실패한 검사, 리뷰 지적, 멈춘 작업, 실패한 예약 명령을 대상별로 묶어 많은 순서로 보여 줍니다. 기록만 읽습니다. 같은 내용에서 다시 실행한 검사는 커밋이 달라도 한 번으로 세고, 기각한 리뷰 지적은 뺍니다. 커밋하지 않은 변경(버전에 `+`가 붙음)은 나중에 만든 커밋과 따로 셉니다. 원인이 같은지는 `/railcat:retro`가 로그를 대조해 판단합니다. 회고는 제안에서 멈추고, 전역 규칙과 스킬은 바뀔 내용을 본 사용자가 승인해야 바꿉니다. 이 제한은 지침으로 적용되며 엔진이나 훅이 파일 수정을 막지는 않습니다.

### MCP로 판정 받기

`railcat mcp`는 판정 명령 세 개를 MCP 도구로 제공합니다. CLI와 같은 코드를 호출하므로 같은 입력에는 같은 JSON을 돌려줍니다. 플러그인은 이 서버를 자동으로 등록하지 않습니다. 필요할 때 직접 등록하세요.

```bash
claude mcp add railcat -- ~/.railcat/engine/railcat mcp
```

```bash
codex mcp add railcat -- ~/.railcat/engine/railcat mcp
```

| 도구 | CLI | 인자 |
|---|---|---|
| `policy_check` | `policy check` | `dir`, `request` (CLI의 표준 입력과 같은 JSON) |
| `verify_status` | `verify status` | `dir`, `require`, `run`, `task` |
| `review_gate` | `review gate` | `dir`, `author`, `require`, `base`, `risk`, `run`, `task` |

- `dir`은 판정할 worktree의 절대 경로입니다. 서버는 시작한 폴더에 머물기 때문에 매번 적어야 하며, 없거나 잘못되면 판정하지 않고 거부합니다.
- CLI의 종료 코드가 0이 아닌 답은 `isError: true`입니다.
- 명령 실행(`verify run`), 다른 벤더에 코드 전송(`review cross`), 기록과 머지는 MCP로 제공하지 않습니다. CLI를 쓰세요.
- `review gate`는 CLI든 MCP든 저장소의 workflow와 설정만 봅니다. Vercel처럼 workflow 없이 배포하는 서비스는 알지 못하고, 환경 승인자가 있어도 배포 workflow가 있으면 거부합니다. 그래서 `ELIGIBLE`은 머지 허가가 아니며, 머지할 때는 `pr.sh merge`가 배포 승인을 다시 확인합니다.
- `initialize`로 연결하는 MCP 버전(2025-11-25, 2025-06-18, 2024-11-05)을 지원합니다. 2026-07-28 이후 버전만 지원하는 클라이언트는 연결할 수 없습니다.

명령별 인자는 `railcat help [명령]`으로 확인합니다. 잘못된 명령에는 올바른 사용법을 함께 답합니다.

### 확인한 환경과 제한

서명된 엔진의 설치, 업데이트, 이전 버전 복원은 Apple Silicon Mac에서만 확인했습니다. Linux arm64, amd64와 Intel Mac용 파일도 제공합니다. Linux는 빌드와 테스트까지만, Intel Mac은 빌드까지만 확인했습니다. Windows는 지원하지 않습니다.

DB 스키마가 더 오래된 엔진으로 되돌리면 새 DB를 열지 못하며, DB를 이전 스키마로 되돌리는 기능은 없습니다. 새 버전을 다시 설치하면 이어 쓸 수 있습니다. v0.15.0과 v0.15.1은 스키마가 같습니다.

Codex의 `workspace-write` 샌드박스는 홈 폴더 쓰기를 막아 엔진이 상태를 저장하지 못합니다. `~/.codex/config.toml`에 상태 폴더를 추가하세요.

```toml
[sandbox_workspace_write]
writable_roots = ["/Users/<이름>/.railcat"]
```

