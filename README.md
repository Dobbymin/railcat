<p align="center">
  <img src="assets/railcat-logo.png" alt="railcat — 기차를 모는 고양이" width="720">
</p>

<p align="center">
  <b>아이디어 한 줄을 PRD·MVP 문서, GitHub 이슈/PR, 스캐폴딩, 배포까지 한 레일로 잇는 다중 AI 에이전트 플러그인</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.15.1-orange" alt="version 0.15.1">
  <img src="https://img.shields.io/badge/Multi_Agent-Claude%20%7C%20Antigravity%20%7C%20Codex%20%7C%20Hermes-D97757" alt="Multi-Agent plugin">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

## Why

| railcat 없이 | railcat과 함께 |
|---|---|
| 아이디어가 채팅에 흩어지고 에이전트가 매번 맥락을 다시 묻는다 | `idea.md` → `prd.md` → `mvp.md`가 승인 단계를 거쳐 레포에 남는다 |
| 이슈, 브랜치, 커밋 규칙이 세션마다 달라진다 | MVP 기준 부모-자식 이슈와 `{type}/{N}-{slug}` 브랜치로 통일한다 |
| 코드를 쓴 에이전트가 자기 코드를 검토한다 | 구현 과정을 모르는 `railcat-reviewer`가 머지 전에 리뷰한다 |
| 테스트만 통과하면 앱을 켜 보지 않고 머지된다 | `verify` 스킬이 앱을 켜서 바뀐 기능을 써 본 뒤 머지한다 |
| 스캐폴딩, lint, 테스트, 배포 설정을 매번 손으로 맞춘다 | 웹, 서버, 데스크톱 앱 템플릿으로 한 번에 생성한다 |
| 에이전트가 main에 push하거나 DB 볼륨을 지울 수 있다 | `PreToolUse` 훅이 위험한 명령을 실행 전에 차단한다 |

## 설치 전 필요한 것

Node.js 22+가 필요합니다. 이슈와 PR을 사용하려면 GitHub CLI를 설치하고 `gh auth login`으로 로그인하세요. 앱 뼈대를 만드는 단계에는 [`bun`](https://bun.sh/docs/installation)도 필요합니다. 기능별 준비물은 [Requirements](docs/installation.md#requirements)를 확인하세요.

## 설치

Claude Code v2.1.275 이상 세션에서 실행합니다.

```text
/plugin install railcat --marketplace Dobbymin/railcat
```

Codex에서는 다음 명령을 실행합니다.

```bash
codex plugin marketplace add https://github.com/Dobbymin/railcat.git
codex plugin add railcat@railcat
```

이전 버전의 Claude Code, Antigravity, Cursor, Gemini CLI, Hermes Agent에 설치하는 방법과 제한은 [설치 안내](docs/installation.md)를 확인하세요.

## 처음 사용하기

설치한 Claude Code 세션에서 첫 명령을 실행합니다. 아이디어는 원하는 내용으로 바꿀 수 있습니다.

```text
/railcat:init 동네 중고 책 교환 앱
```

슬래시 커맨드가 없는 환경에서는 "railcat 시작해줘"라고 말하면 됩니다. 주요 단계에서 승인을 받습니다.

## 주요 명령

| 명령 | 하는 일 |
|---|---|
| `/railcat:init` | 아이디어부터 구현까지 진행 |
| `/railcat:prd` | 요구사항 문서 작성 |
| `/railcat:issues` | MVP 기준 GitHub 이슈 생성 |
| `/railcat:work #N` | 이슈 구현과 커밋 |
| `/railcat:work all` | 열린 이슈 병렬 구현과 머지 |
| `/railcat:pr` | 리뷰와 실행 검증 후 PR 생성과 머지 |
| `/railcat:deploy` | 배포 설정과 실행, 상태와 로그 확인 |

전체 명령과 기획 수준은 [워크플로와 명령](docs/workflow.md#commands)을 확인하세요.

## 안전장치

`PreToolUse` 훅은 위험한 Git 명령과 Docker 볼륨 삭제 명령을 차단합니다. Codex에서는 `/hooks`에서 railcat 훅을 신뢰해야 합니다. Cursor, Gemini CLI, Hermes Agent에서는 훅을 신뢰할 수 없으므로 [제한과 대안](docs/installation.md#cursor-gemini-cli-hermes-agent의-제한)을 확인하세요.

운영 로그는 허용한 경우에만 읽으며, 로그 내용은 사용하는 AI 모델로 전달됩니다. 자세한 내용은 [안전장치](docs/safety.md)를 확인하세요.

## 상세 문서

- [설치와 업데이트](docs/installation.md)
- [워크플로와 명령](docs/workflow.md)
- [실행 엔진](docs/engine.md)
- [설정](docs/configuration.md)
- [지원 스택과 배포](docs/stacks-and-deploy.md)
- [안전장치](docs/safety.md)
- [개발](docs/development.md)

## License

MIT
