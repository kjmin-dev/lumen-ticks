---
title: 사이트 호스팅
description: Lumen Ticks 문서 사이트를 로컬에서 빌드하고 Cloudflare Workers 정적 에셋으로 배포하는 방법을 안내합니다.
---

이 문서 사이트는 `apps/docs`에 있는 [Astro Starlight](https://starlight.astro.build) 프로젝트입니다. 저장소 내부용 비공개 패키지이며 npm에는 배포되지 않습니다.

| 사이트    | 주소                                | 소스        | 워크플로                     |
| --------- | ----------------------------------- | ----------- | ---------------------------- |
| 공식 문서 | `https://lumen-ticks.studiocyf.app` | `apps/docs` | `.github/workflows/docs.yml` |

## 로컬 빌드

```sh
pnpm docs:dev      # http://localhost:4321
pnpm docs:build    # apps/docs/dist 생성
pnpm docs:preview  # 빌드된 정적 사이트 미리보기
pnpm docs:test     # 생성기와 빌드 결과 검증
```

`dev`나 `build`를 실행하면 먼저 `apps/docs/scripts/generate.ts`가 저장소의 원본 문서와 코드에서 아래 페이지를 자동 생성합니다.

- `docs/guide/*.md` → `/guides/*` (매핑이 빠진 가이드 파일이 있으면 빌드가 실패합니다)
- `docs/releasing.md` → `/releasing/`
- `packages/core/src/*`, `packages/engine/src/*` → `/reference/*`

빌드 결과에는 `/llms.txt`, `/llms-full.txt`, `/llms-small.txt`와 모든 영문 페이지의 마크다운 사본(`/<slug>.md`)도 함께 포함됩니다.

## Cloudflare Workers 배포

`apps/docs/wrangler.jsonc`는 `apps/docs/dist`를 Cloudflare Workers **정적 에셋(Static Assets)**으로 배포합니다. 별도 Worker 스크립트가 실행되지 않으므로 무료 플랜의 일일 Worker 요청 한도를 쓰지 않습니다.

로컬에서 직접 배포하려면 `DOCS_SITE`를 지정해 빌드한 뒤 `wrangler login` 세션으로 배포하세요.

```sh
DOCS_SITE=https://lumen-ticks.studiocyf.app pnpm docs:build
pnpm deploy:docs
```

GitHub Actions(`.github/workflows/docs.yml`)로 자동 배포하려면 처음 한 번만 아래 설정을 마치면 됩니다.

1. Cloudflare에서 최소 권한 API 토큰을 발급합니다(`Workers Scripts: Edit` + `studiocyf.app` 존에 대한 `Workers Routes: Edit`).
2. GitHub 저장소 설정에서 `cloudflare` Environment를 만들고 배포 브랜치를 `main`으로 제한합니다. 이 Environment의 시크릿으로 `CLOUDFLARE_API_TOKEN`과 `CLOUDFLARE_ACCOUNT_ID`를 등록합니다.
3. 필요하면 저장소 변수 `DOCS_SITE`를 설정합니다(기본값 `https://lumen-ticks.studiocyf.app`).
4. Actions 탭에서 **Docs** 워크플로를 수동 실행(`workflow_dispatch`)해 배포가 정상 완료되는지 확인합니다.
5. `main`에 푸시할 때마다 자동 배포하려면 저장소 변수 `DOCS_DEPLOY`를 `true`로 설정합니다.

보안 설계, API 토큰 세부 권한, 커스텀 도메인, GitHub Pages 대안은 영문 [Hosting this site](/hosting/) 문서를 참고하세요.
