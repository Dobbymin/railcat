# 개발

[README로 돌아가기](../README.md)

## Development

엔진 개발에는 Go 1.26.0 이상이 필요합니다(`go.mod` 기준).

```bash
go test ./...                           # 엔진 테스트
go build -o /tmp/railcat-dev ./cmd/railcat  # 엔진 개발 빌드
npm run check                           # 매니페스트 검사와 테스트
npm run test:local -- --list            # 스캐폴드 조합 목록 (NestJS, axum, Tauri, GPUI)
npm run test:local -- --only axum,gpui  # 생략하면 전체 실행
```

스캐폴드를 바꿨다면 `test:local`로 프로젝트를 실제로 만들고 빌드하고 실행해 봅니다. GitHub 저장소와 배포 서버는 쓰지 않지만 패키지와 Playwright 브라우저는 내려받습니다. 서버가 있는 조합은 비어 있는 임시 PostgreSQL 주소를 `E2E_DATABASE_URL`로 넘겨야 합니다. 데스크톱 창은 자동으로 확인하지 않으므로 출력된 실행 파일을 직접 열어 봅니다.

