<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 주식 시세 앱 — 에이전트 가이드

국내(전일 종가)·미국(실시간) 주식 시세를 관심종목 화면에서 15초 간격으로 보여주는 1인용 로컬 앱.
설치와 실행은 [README.md](README.md), 설계 근거는 [docs/superpowers/specs/](docs/superpowers/specs/)에 있다.

## 명령

| 명령 | 용도 |
|---|---|
| `npm run dev` | 개발 서버 |
| `npm test` | 전체 테스트 (외부 API를 호출하지 않는다) |
| `npx vitest run src/services/quote-service.test.ts` | 파일 하나만 |
| `npx vitest run src/services/quote-service.test.ts -t "캐시"` | 이름으로 하나만 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | 프로덕션 빌드 |
| `npm run sync:symbols` | 종목 마스터 적재 (수동, 주 1회) |

`npm run build`는 실행할 때마다 `tsconfig.json`을 말없이 다시 쓴다. 그 결과가 이미 커밋돼 있으므로
지금은 diff가 나오지 않아야 한다. diff가 생기면 Next가 새 옵션을 추가한 것이니 내용을 확인하고
함께 커밋한다 — 되돌려봐야 다음 빌드에서 다시 생긴다.

## 아키텍처

```
브라우저 (TanStack Query, 15초 폴링)
      │  GET /api/quotes?symbols=AAPL,005930
      ▼
Route Handler          ← API 키는 이 경계를 넘지 않는다
      │
      ▼
QuoteService  캐시 조회 → 시장별 라우팅 → 정규화 → 부분 실패 병합 → stale 폴백
      ├── FinnhubProvider   (US, realtime)
      └── KrxDailyProvider  (KR, previous-close)
      │
      ▼
SQLite: watchlist, symbol_master
```

**이 설계의 핵심 내기는 "Provider 교체가 다른 계층에 파급되지 않는다"이다.** `QuoteService`는 어떤
외부 API가 존재하는지 알지 못하고, Provider는 `src/server/container.ts`에서 시장별로 주입된다.
한국투자증권 앱키를 확보해 준실시간으로 승격할 때 바뀌는 것은 `container.ts:29` 한 줄이다.
이 경계를 무너뜨리는 변경(서비스가 Provider 이름을 알거나, 컴포넌트가 API 응답 형태를 아는 것)은
설계 위반이다.

### 계층별 책임

- **`src/providers/*`** — 외부 API 하나씩을 감싼다. HTTP·인증·응답 스키마·레이트리밋을 전부 안에
  가둔다. 밖으로는 `ProviderResult`만 내보낸다. 각 Provider는 `normalize.ts`(순수 변환)와
  `index.ts`(전송·재시도·동시성)로 갈라져 있다 — 정규화는 픽스처로 테스트되고 네트워크를 모른다.
- **`src/services/quote-service.ts`** — 정책 계층. 중복 제거, 캐시, 시장별 라우팅, 부분 실패 병합,
  stale 폴백, 이름 해석을 담당한다.
- **`src/app/api/*/handler.ts` / `handlers.ts`** — 순수 핸들러. 의존성(`db`, `service`)을 인자로 받고
  **표준 `Response`** 를 반환한다. `next/server`를 import하지 않는다 — 그래야 Next 런타임 없이
  테스트할 수 있다.
- **`src/app/api/*/route.ts`** — 2줄짜리 배선. `getDb()` / `getQuoteService()`를 순수 핸들러에 넘긴다.
  로직을 두지 않는다.
- **`src/components/*`** — `Quote` 타입만 소비한다. 데이터 출처를 알지 못한다.

### 도메인 규칙

- 시장 판정은 심볼 형태로 한다: **6자리 숫자 → `KR`, 그 외 → `US`** (`src/lib/symbols.ts`).
  클라이언트가 시장을 지정하지 않는다 — 항상 서버가 유도한다.
- `asOf`는 전부 ISO 8601 UTC 문자열. `US`는 `freshness: 'realtime'`, `KR`은 `'previous-close'`.
- `ProviderQuote`는 `name`과 `stale`을 **일부러 갖지 않는다.** Finnhub는 종목명을 주지 않고
  `stale`은 캐시 계층의 개념이라, 둘 다 `QuoteService`가 채운다. Provider에서 채우지 말 것.
- 실패 이유는 `not-found | rate-limited | upstream-error` 셋뿐이다. **`not-found`는 stale 폴백
  대상이 아니다** — 존재하지 않는 심볼에 옛 가격을 보여주면 안 된다.
- `stale: true`는 구조적으로 "Provider 호출이 `not-found` 아닌 이유로 실패했다"를 뜻한다.
  이 불변식에 기대는 코드가 있다(`shouldBackOff`).

## 어기면 조용히 깨지는 제약

여기 있는 것들은 전부 실제로 한 번씩 문제를 일으켰다. 이유까지 같이 적는다.

**경로 별칭(`@/`)을 쓰지 않는다.** `scripts/sync-symbol-master.ts`가 Node의 타입 스트리핑으로 직접
실행되는데, Node는 tsconfig의 `paths`를 읽지 못한다. 모든 내부 import는 상대 경로다.

**스크립트 import 그래프 안의 값 import는 `.ts` 확장자를 붙인다.** 같은 이유다. 번들러(Next, Vitest)는
확장자 없는 지정자를 봐주지만 Node는 `ERR_MODULE_NOT_FOUND`를 낸다. `import type`은 완전히
지워지므로 확장자가 필요 없다. **테스트 111개가 전부 통과하는 상태에서 스크립트가 실행조차 안 된
적이 있다** — 스크립트를 건드렸으면 `node scripts/sync-symbol-master.ts`를 한 번 돌려본다.

**`erasableSyntaxOnly: true`** — enum, namespace, 생성자 파라미터 프로퍼티, 데코레이터를 쓸 수 없다.
그래서 클래스 대신 **팩토리 함수**(`createXxx(options) => Xxx`)로 객체를 만든다.

**`src/db/*`에서 클라이언트 컴포넌트로 가는 import는 반드시 `import type`.** `verbatimModuleSyntax`가
켜져 있어 타입 전용 import는 완전히 지워진다. 값으로 import하면 SQLite 드라이버가 브라우저 번들에
들어가거나 빌드가 깨진다.

**`noUncheckedIndexedAccess: true`** — 인덱스 접근은 `T | undefined`다. 가드를 지우지 말 것.

**테스트는 외부 API를 호출하지 않는다.** `fetch`와 시계(`now`)는 전부 옵션으로 주입한다.
Provider와 서비스 테스트가 이 패턴을 쓰고 있으니 그대로 따른다.

**`git add -A`를 쓰지 않는다.** 워킹 트리에 `.omc/`(도구 상태)와 `data/`(SQLite 파일)가 있다.
경로를 명시해 스테이징한다.

## 테스트 규약

- Vitest의 `include`는 **`src/**/*.test.ts`** 뿐이다 — `.tsx`는 잡히지 않는다.
- **jsdom과 React Testing Library를 도입하지 않는다.** 스펙의 테스트 전략이 요구하지 않는다.
  대신 컴포넌트에서 순수 함수를 export해 테스트한다 (`placeholderMessage`, `moveEntry`가 그 예다).
- 테스트 파일은 대상 옆에 둔다. Provider 픽스처는 `__fixtures__/`에.

**테스트가 무엇을 증명하는지 확인할 것.** 이 저장소에서 "검증한다던 것과 무관한 이유로 통과하는"
테스트가 다섯 번 나왔다 — 존재하지 않는 id를 넘겨 0행 no-op으로 통과한 정렬 테스트, 정렬 절을 통째로
지워도 통과한 tier 테스트, 대소문자가 같아서 케이스 폴딩을 호출조차 안 한 테스트. 새 테스트를 쓰면
**검증 대상을 일시적으로 망가뜨려 실제로 실패하는지 확인**한다.

## 외부 API의 함정

**공공데이터포털 (국내)**
- 기준일자 데이터는 **다음 영업일 오후 1시 이후**에 갱신된다. "어제"로 조회하면 빈 결과가 자주 나온다.
  그래서 **10일 범위**로 조회하고 가장 최근 `basDt` 행을 고른다.
- `likeSrtnCd`는 **부분 일치**다. `srtnCd`가 정확히 일치하는 행만 남겨야 한다.
- 결과가 0건이면 `body.items`가 **빈 문자열 `""`** 로 온다. 1건이면 `items.item`이 배열이 아니라
  **단일 객체**로 온다. 둘 다 처리해야 한다 (`extractItems`).
- `resultCode`: `'00'` 정상, `'22'` 트래픽 초과, `'30'` 미등록 키. **오류 코드를 빈 페이지로 오인하면
  잘린 종목 목록을 조용히 저장하게 된다.**
- 인증키는 **일반 인증키(Decoding)** 를 쓴다. Encoding 값을 넣으면 `URLSearchParams`가 다시
  인코딩해 `resultCode 30`이 뜬다.

**Finnhub (미국)**
- 없는 심볼에도 **200과 전부 0인 본문**을 돌려준다. `t === 0`이 not-found 신호다.
- `/quote` 응답에 **종목명이 없다.** 이름은 `symbol_master`에서 채운다.
- `/quote`는 **심볼 하나당 1회 호출**이다. 요청 예산은 `US 심볼 수 × 4 = 분당 요청 수`이고
  무료 한도는 60/분 — 약 15개 종목이 실질 상한이다. `CONCURRENCY`는 동시 호출 수를 제한할 뿐
  **요청률을 제한하지 않는다.**

## 로깅

실패 지점에 `console.warn`이 있다. **요청 URL이나 options 객체를 로그에 넣지 말 것** —
공공데이터포털의 `serviceKey`가 쿼리 파라미터라서 URL 한 줄이 키 유출이 된다. 이름 붙인 원시값만
평평한 객체로 넘긴다. 임의의 예외는 `src/lib/log.ts`의 `describeError`를 거치게 한다 —
`name`과 `message`만 읽고 `serviceKey=`를 마스킹한다.

## 알려진 미해결 사항

- **실제 API를 호출해 검증한 적이 없다.** Provider 픽스처는 문서 기반이지 실제 응답 캡처가 아니다.
  첫 실행에서 형태가 다르면 로그가 `resultMsg`와 HTTP 상태를 찍어준다.
- **UI가 브라우저에서 렌더링된 적이 없다.** 드래그 제스처는 미검증이다. 정렬 로직(`moveEntry`)만
  순수 함수로 테스트돼 있다.
- **Finnhub 요청 예산이 `MAX_SYMBOLS`(50)와 맞지 않는다.** 15개를 넘으면 한도를 초과하고
  429 → 백오프 → 60초로 자기 교정되지만 할당량을 태운다. 해결 방향(종목 수 제한 vs 폴링 간격 조절)은
  열려 있다. 설계 문서 §6 참고.
- 이월된 개선 항목과 그 분류는 [docs/superpowers/reviews/](docs/superpowers/reviews/)에 있다.
  2단계를 계획할 때 여기서 시작한다.
