# 노 땡스 (No Thanks!) · 웹 버전

보드게임 **노 땡스**를 웹에서 즐기는 모바일 친화적 싱글플레이어 버전입니다.
AI 상대(2~6명)와 겨루며, 별도 빌드 과정 없이 바닐라 JS로 동작합니다.

<img src="https://img.shields.io/badge/runtime-Node%2018%2B-informational" alt="node"> <img src="https://img.shields.io/badge/deploy-Render-46E3B7" alt="render">

## 게임 규칙

- **목표** — 최종 점수를 **가장 낮게** 만드는 사람이 승리합니다.
- **카드** — 3~35 중 무작위로 9장을 제외한 **24장**을 사용합니다.
- **칩** — 시작 시 인원별로 칩을 나눠 가집니다. (3~5인 11개 · 6인 9개 · 7인 7개)
- **내 차례** — 공개된 카드를 **받거나**, 칩 1개를 내고 **패스("노 땡스")** 합니다.
- **받기** — 카드 위에 쌓인 칩을 모두 가져오고, 이어서 다음 카드를 진행합니다.
- **칩이 없으면** 무조건 카드를 받아야 합니다.
- **점수 계산** — (카드 값의 합) − (칩 개수). 단, **연속된 카드는 가장 낮은 값만** 계산합니다.
  예를 들어 5·6·7을 모두 가지고 있으면 5점으로만 칩니다.

## 로컬에서 실행

```bash
npm install
npm start
# http://localhost:3000
```

개발 편의 옵션: URL에 `?fast=1` 을 붙이면 AI 행동 딜레이가 짧아져 빠르게 테스트할 수 있습니다.

## 테스트

게임 엔진(덱 구성, 점수 계산, 턴 진행, AI 판단)에 대한 단위 테스트가 있습니다.

```bash
npm test
```

## Render 배포

이 저장소는 [`render.yaml`](./render.yaml) 로 **Blueprint 배포**를 지원합니다.

1. Render 대시보드에서 **New → Blueprint** 를 선택하고 이 저장소를 연결합니다.
2. `render.yaml` 이 자동 인식되어 Web Service 가 생성됩니다.
   - Build: `npm install`
   - Start: `npm start`
   - Health check: `/healthz`

수동으로 설정하는 경우에도 동일하게 **Web Service**로 만들고 위 명령을 지정하면 됩니다.
서버는 `PORT` 환경 변수를 자동으로 사용합니다(Render가 주입).

## 프로젝트 구조

```
web-nothanks/
├─ server.js              # Express 정적 서버 + /healthz
├─ render.yaml            # Render Blueprint 설정
├─ public/
│  ├─ index.html          # 화면(시작/게임/결과) + 규칙 모달
│  ├─ css/styles.css      # 모바일 우선 스타일
│  └─ js/
│     ├─ engine.js        # 순수 게임 로직 (브라우저·테스트 공용)
│     └─ app.js           # UI 렌더링 및 게임 진행 제어
└─ test/engine.test.js    # 엔진 단위 테스트 (node --test)
```

핵심 게임 로직(`public/js/engine.js`)은 UI와 분리된 순수 모듈이라 테스트와 브라우저에서 함께 사용됩니다.
