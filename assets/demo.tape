# railcat README 데모 — 렌더: vhs assets/demo.tape
# 실제 Claude Code 세션 대신 /railcat:init 흐름을 재현한 시뮬레이션이다 (출력이 결정적이도록).

Output assets/demo.gif

Set Shell bash
Set FontSize 18
Set Width 1000
Set Height 520
Set Padding 24
Set Framerate 15
Set TypingSpeed 45ms
Set Theme "Catppuccin Mocha"

Hide
Type `g(){ printf '  \e[32m✓\e[0m %-14s \e[2m%s\e[0m\n' "$1" "$2"; sleep 0.5; }`
Enter
Type `h(){ printf '\n\e[1;38;5;209m●\e[0m \e[1m%s\e[0m\n' "$1"; sleep 0.6; }`
Enter
Type `ok(){ read -rp $'  \e[33m승인할까요? (y/n)\e[0m ' _; }`
Enter
Type `run(){ h 'Stage A — idea'; g docs/idea.md '문제 · 타깃 · 핵심 가설'; ok; h 'Stage B — PRD'; g docs/prd.md '기능 요구사항 · 성공 지표'; ok; h 'Stage C — MVP'; g docs/mvp.md 'MVP 기능 5개 · 제외 범위'; ok; printf '\n\e[32m3개 문서 approved\e[0m — 다음: GitHub 이슈 생성 (/railcat:issues)\n'; }`
Enter
Type `clear; read -rp $'\e[1;38;5;209m>\e[0m ' _; run`
Enter
Sleep 300ms
Show

Sleep 600ms
Type "/railcat:init 동네 중고 책 교환 앱"
Sleep 500ms
Enter
Sleep 2.6s
Type "y"
Enter
Sleep 2.6s
Type "y"
Enter
Sleep 2.6s
Type "y"
Enter
Sleep 4.5s
