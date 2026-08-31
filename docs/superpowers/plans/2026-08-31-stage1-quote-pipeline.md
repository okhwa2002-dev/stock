# 1단계: 시세 파이프라인 + 관심종목 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 국내(전일 종가)와 미국(실시간) 주식 시세를 관심종목 화면에서 15초 간격으로 확인할 수 있는 Next.js 웹 앱을 만든다.

**Architecture:** 브라우저(React + TanStack Query)가 Next.js Route Handler를 폴링하고, Route Handler는 QuoteService에 위임한다. QuoteService는 심볼을 시장별로 분류해 Provider로 라우팅하고, TTL 캐시·부분 실패 병합·stale 폴백을 담당한다. Provider는 외부 API 하나씩을 감싸며 `ProviderQuote`만 바깥으로 내보낸다. 관심종목과 종목 마스터는 SQLite에 저장한다.

**Tech Stack:** TypeScript 7 · Next.js 16 (App Router) · React 19 · TanStack Query 5 · better-sqlite3 13 + Drizzle ORM 0.45 · Vitest 4

**Spec:** [docs/superpowers/specs/2026-08-31-stock-app-design.md](../specs/2026-08-31-stock-app-design.md)

---

## Global Constraints

- 런타임: Node.js v22.22.2 / npm 10.9.7. 이미 설치되어 있으므로 별도 설치 단계는 없다.
- 의존성 버전은 아래로 고정한다:
  `next@16.3.3`, `react@19.2.8`, `react-dom@19.2.8`, `@tanstack/react-query@5.102.8`,
  `better-sqlite3@13.0.3`, `drizzle-orm@0.45.2`,
  `typescript@7.0.2`, `vitest@4.1.11`, `@types/node@22`, `@types/react@19`, `@types/react-dom@19`, `@types/better-sqlite3@9.6.0`
- **경로 별칭(`@/`)을 쓰지 않는다.** 모든 내부 import는 상대 경로다. `scripts/`의 스크립트를 Node 타입 스트리핑으로 직접 실행해야 하는데, Node는 tsconfig의 `paths`를 해석하지 못하기 때문이다.
- `tsconfig.json`에 `erasableSyntaxOnly: true`를 켠다. 따라서 **enum, namespace, 생성자 파라미터 프로퍼티(`constructor(private x: T)`), 데코레이터를 쓰지 않는다.** 클래스 대신 **팩토리 함수**(`createXxx(options) => Xxx`)로 객체를 만든다.
- 외부 네트워크를 호출하는 자동화 테스트를 작성하지 않는다. `fetch`는 항상 옵션으로 주입하고, 테스트에서는 가짜 함수를 넣는다. 시각(`Date.now`, `new Date()`)도 주입한다.
- API 키는 서버 모듈에서만 읽는다. `NEXT_PUBLIC_` 접두사를 붙이지 않는다.
- 도메인 규칙:
  - 시장 판정은 심볼 형태로 한다. **6자리 숫자 → `KR`, 그 외 → `US`.**
  - 통화는 `US` → `'USD'`, `KR` → `'KRW'`.
  - 모든 시각 필드(`asOf`)는 **ISO 8601 UTC 문자열**이다.
  - 1단계에서 미국 종목의 `freshness`는 `'realtime'`, 국내 종목은 `'previous-close'`다.
- 캐시 TTL: 미국 15,000ms / 국내 21,600,000ms(6시간).
- 각 Task 끝에서 정확히 1회 커밋한다. Conventional Commits 형식이며, 커밋 메시지 본문 마지막 줄은 항상 다음이다:

  ```
  Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
  ```

- 테스트 파일은 대상 파일 옆에 `*.test.ts`로 둔다. 실행은 `npm test`.

---

## 확인된 외부 API 사양

착수 시점(2026-08-31)에 확인한 내용이다. 스펙의 "열린 항목"을 이 절이 대체한다.

### Finnhub Quote (미국)

- `GET https://finnhub.io/api/v1/quote?symbol=AAPL`
- 인증: `X-Finnhub-Token: <API_KEY>` 헤더
- 무료 티어 한도: **60 req/분**
- **심볼 하나당 1회 호출**이다. 배치 조회가 없으므로 동시성 제한을 두고 병렬 호출한다.
- 응답에 **종목명이 없다.** 이름은 `symbol_master`에서 채운다.
- 응답 필드: `c`(현재가) `d`(전일대비) `dp`(등락률 %) `h`(고가) `l`(저가) `o`(시가) `pc`(전일종가) `t`(Unix 초)
- 알 수 없는 심볼이면 오류가 아니라 **모든 값이 0/null인 본문**이 200으로 온다. `t === 0`으로 판별한다.

### 공공데이터포털 금융위원회_주식시세정보 (국내)

- `GET https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo`
- 인증: `serviceKey` 쿼리 파라미터
- 개발계정 한도: **일 10,000건**
- **중요:** 데이터는 기준일자 기준 **다음 영업일 오후 1시 이후**에 갱신된다. 따라서 "어제 날짜"를 찍어 조회하면 빈 결과가 나오는 날이 많다. **10일 범위(`beginBasDt`~`endBasDt`)로 조회한 뒤 가장 최근 `basDt` 행을 고른다.**
- 주요 요청 파라미터: `serviceKey`, `resultType=json`, `numOfRows`, `pageNo`, `beginBasDt`, `endBasDt`, `likeSrtnCd`
- `likeSrtnCd`는 부분 일치이므로, 응답에서 `srtnCd`가 정확히 일치하는 행만 남긴다.
- 응답 필드(전부 문자열): `basDt`(기준일자 YYYYMMDD) `srtnCd`(단축코드) `isinCd` `itmsNm`(종목명) `mrktCtg`(KOSPI/KOSDAQ) `clpr`(종가) `vs`(대비) `fltRt`(등락률) `mkp` `hipr` `lopr` `trqu`
- `response.header.resultCode`: `'00'` 정상, `'22'` 트래픽 초과, 그 외 오류.
- 결과가 0건이면 `body.items`가 빈 문자열 `""`로 오는 경우가 있다. `body.items.item`이 단일 객체로 오는 경우도 있다. 둘 다 처리한다.

### 사용자가 준비해야 할 것

구현은 키 없이도 Task 10까지 전부 진행·테스트할 수 있다. 실제 시세를 화면에서 보려면 다음 두 키가 필요하다.

1. **Finnhub API 키** — https://finnhub.io 무료 가입 후 발급
2. **공공데이터포털 서비스 키** — https://www.data.go.kr/data/15094808/openapi.do 에서 활용신청. **"일반 인증키(Decoding)"** 값을 쓴다. Encoding 값을 넣으면 `URLSearchParams`가 다시 인코딩해 인증이 실패한다.

---

## File Structure

```
stock/
  package.json  tsconfig.json  next.config.ts  vitest.config.ts
  .gitignore  .env.example
  scripts/
    sync-symbol-master.ts       # 종목 마스터 적재 (주 1회 수동 실행)
  src/
    lib/
      types.ts                  # Market, Freshness, Quote, QuoteResult
      symbols.ts                # 시장 판정, 심볼 정규화, 캐시 키
      cache.ts                  # TTL 캐시 (stale 조회 지원)
      concurrency.ts            # 동시성 제한 map
      env.ts                    # 환경변수 읽기
      format.ts                 # 화면 표시용 포매터
    providers/
      types.ts                  # QuoteProvider, ProviderQuote, ProviderResult
      finnhub/
        normalize.ts  index.ts  __fixtures__/*.json
      krx/
        normalize.ts  index.ts  __fixtures__/*.json
    services/
      quote-service.ts          # 라우팅 + 캐시 + 부분실패 + stale 폴백
    db/
      schema.ts  migrate.ts  client.ts
      watchlist.ts              # 관심종목 리포지토리
      symbol-master.ts          # 종목 마스터 리포지토리 + 검색
    server/
      container.ts              # 서비스 조립 (싱글턴)
    app/
      layout.tsx  page.tsx  providers.tsx
      api/quotes/handler.ts  api/quotes/route.ts
      api/watchlist/handlers.ts  api/watchlist/route.ts
      api/watchlist/[id]/route.ts  api/watchlist/reorder/route.ts
      api/symbols/search/route.ts
    components/
      WatchlistTable.tsx  QuoteRow.tsx  FreshnessBadge.tsx  SymbolSearch.tsx
    hooks/
      useWatchlist.ts  useQuotes.ts
```

책임 경계는 스펙 4절을 그대로 따른다. `providers/`는 바깥 세계를, `services/`는 정책을, `app/api/`는 HTTP를, `db/`는 저장을 담당한다. `services/`는 어떤 외부 API가 쓰이는지 알지 못하고, `components/`는 데이터 출처를 알지 못한다.

---

## Task 1: 프로젝트 부트스트랩과 도메인 타입

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `src/lib/types.ts`, `src/lib/symbols.ts`, `src/app/layout.tsx`, `src/app/page.tsx`
- Test: `src/lib/symbols.test.ts`

**Interfaces:**
- Consumes: 없음 (첫 Task)
- Produces:
  - `Market = 'US' | 'KR'`, `Freshness = 'realtime' | 'delayed' | 'previous-close'`
  - `Quote`, `QuoteFailureReason`, `QuoteResult` 타입 (Step 5 참조)
  - `inferMarket(symbol: string): Market`
  - `normalizeSymbol(raw: string): string`
  - `symbolKey(symbol: string, market: Market): string`

- [ ] **Step 1: git 저장소를 만들고 package.json을 작성한다**

이 디렉터리는 아직 git 저장소가 아니다.

```bash
git init -b main
```

`package.json`:

```json
{
  "name": "stock",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "sync:symbols": "node scripts/sync-symbol-master.ts"
  }
}
```

- [ ] **Step 2: 의존성을 설치한다**

```bash
npm install next@16.3.3 react@19.2.8 react-dom@19.2.8 @tanstack/react-query@5.102.8 better-sqlite3@13.0.3 drizzle-orm@0.45.2
npm install -D typescript@7.0.2 vitest@4.1.11 @types/node@22 @types/react@19 @types/react-dom@19 @types/better-sqlite3@9.6.0
```

`better-sqlite3`는 네이티브 모듈이라 설치에 시간이 걸린다. 설치가 실패하면 Windows 빌드 도구 문제이므로 오류 메시지를 그대로 보고하고 멈춘다.

- [ ] **Step 3: 설정 파일을 작성한다**

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "ES2022"],
    "module": "preserve",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "erasableSyntaxOnly": true,
    "allowImportingTsExtensions": true,
    "jsx": "preserve",
    "incremental": true,
    "skipLibCheck": true,
    "plugins": [{ "name": "next" }]
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

`next.config.ts`:

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // better-sqlite3는 네이티브 모듈이라 번들링하지 않고 런타임에 로드한다.
  serverExternalPackages: ['better-sqlite3'],
}

export default nextConfig
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
```

`.gitignore`:

```
node_modules/
.next/
data/
*.tsbuildinfo
next-env.d.ts
.env
.env.local
```

`.env.example`:

```
# https://finnhub.io 무료 가입 후 발급
FINNHUB_API_KEY=
# https://www.data.go.kr/data/15094808/openapi.do 활용신청 후 "일반 인증키(Decoding)" 값
DATA_GO_KR_SERVICE_KEY=
# SQLite 파일 경로
STOCK_DB_PATH=./data/stock.db
```

- [ ] **Step 4: 최소 Next 앱 껍데기를 만든다**

`src/app/layout.tsx`:

```tsx
import type { ReactNode } from 'react'

export const metadata = {
  title: '관심종목',
  description: '국내·미국 주식 시세 대시보드',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  )
}
```

`src/app/page.tsx`:

```tsx
export default function Home() {
  return <main>관심종목</main>
}
```

- [ ] **Step 5: 도메인 타입을 작성한다**

`src/lib/types.ts`:

```ts
export type Market = 'US' | 'KR'

export type Freshness = 'realtime' | 'delayed' | 'previous-close'

export type Quote = {
  symbol: string
  market: Market
  name: string
  price: number
  /** 전일 대비 금액 */
  change: number
  changePercent: number
  currency: 'USD' | 'KRW'
  /** 시세 기준 시각 (ISO 8601 UTC) */
  asOf: string
  freshness: Freshness
  /** 캐시 TTL이 만료됐으나 Provider 실패로 재사용된 값 */
  stale: boolean
}

export type QuoteFailureReason = 'not-found' | 'rate-limited' | 'upstream-error'

export type QuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; symbol: string; market: Market; reason: QuoteFailureReason }
```

스펙 5절의 `QuoteResult` 실패 분기에 `market`을 추가했다. 실패한 행도 UI에서 시장별로 표시해야 하기 때문이다.

- [ ] **Step 6: 실패하는 테스트를 작성한다**

`src/lib/symbols.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { inferMarket, normalizeSymbol, symbolKey } from './symbols'

describe('inferMarket', () => {
  it('6자리 숫자는 국내 종목으로 판정한다', () => {
    expect(inferMarket('005930')).toBe('KR')
  })

  it('영문 티커는 미국 종목으로 판정한다', () => {
    expect(inferMarket('AAPL')).toBe('US')
  })

  it('점이 포함된 티커도 미국 종목이다', () => {
    expect(inferMarket('BRK.B')).toBe('US')
  })

  it('5자리 숫자는 국내 단축코드 형식이 아니므로 미국으로 판정한다', () => {
    expect(inferMarket('12345')).toBe('US')
  })
})

describe('normalizeSymbol', () => {
  it('앞뒤 공백을 제거하고 대문자로 바꾼다', () => {
    expect(normalizeSymbol('  aapl ')).toBe('AAPL')
  })

  it('국내 단축코드는 그대로 유지한다', () => {
    expect(normalizeSymbol('005930')).toBe('005930')
  })
})

describe('symbolKey', () => {
  it('시장과 심볼을 합쳐 캐시 키를 만든다', () => {
    expect(symbolKey('AAPL', 'US')).toBe('US:AAPL')
    expect(symbolKey('005930', 'KR')).toBe('KR:005930')
  })
})
```

- [ ] **Step 7: 테스트가 실패하는지 확인한다**

Run: `npm test`
Expected: FAIL — `Failed to resolve import "./symbols"`

- [ ] **Step 8: 최소 구현을 작성한다**

`src/lib/symbols.ts`:

```ts
import type { Market } from './types'

/** 국내 단축코드는 6자리 숫자다. */
const KR_SHORT_CODE = /^\d{6}$/

export function inferMarket(symbol: string): Market {
  return KR_SHORT_CODE.test(symbol) ? 'KR' : 'US'
}

export function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase()
}

export function symbolKey(symbol: string, market: Market): string {
  return `${market}:${symbol}`
}
```

- [ ] **Step 9: 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 7 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 10: 커밋한다**

```bash
git add -A
git commit -m "chore: bootstrap Next.js app with domain types and symbol helpers" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: TTL 캐시와 동시성 유틸

**Files:**
- Create: `src/lib/cache.ts`, `src/lib/concurrency.ts`
- Test: `src/lib/cache.test.ts`, `src/lib/concurrency.test.ts`

**Interfaces:**
- Consumes: 없음
- Produces:
  - `TtlCache<V>` 타입: `{ get(key): V | undefined; getStale(key): V | undefined; set(key, value, ttlMs): void }`
  - `createTtlCache<V>(now?: () => number): TtlCache<V>`
  - `mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]>`

`getStale`은 TTL이 지난 값도 돌려준다. Provider 장애 시 마지막으로 알려진 값을 보여주기 위한 창구다.

- [ ] **Step 1: 캐시의 실패하는 테스트를 작성한다**

`src/lib/cache.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { createTtlCache } from './cache'

function fixedClock(start: number) {
  let current = start
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms
    },
  }
}

describe('createTtlCache', () => {
  it('저장한 값을 TTL 안에서 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(4999)
    expect(cache.get('a')).toBe('hello')
  })

  it('TTL이 지나면 get은 undefined를 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(5001)
    expect(cache.get('a')).toBeUndefined()
  })

  it('TTL이 지나도 getStale은 값을 돌려준다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'hello', 5000)
    clock.advance(100_000)
    expect(cache.getStale('a')).toBe('hello')
  })

  it('저장한 적 없는 키는 getStale도 undefined를 돌려준다', () => {
    const cache = createTtlCache<string>()
    expect(cache.getStale('missing')).toBeUndefined()
  })

  it('같은 키를 다시 저장하면 값과 만료 시각이 갱신된다', () => {
    const clock = fixedClock(1000)
    const cache = createTtlCache<string>(clock.now)
    cache.set('a', 'first', 5000)
    clock.advance(4000)
    cache.set('a', 'second', 5000)
    clock.advance(4000)
    expect(cache.get('a')).toBe('second')
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/lib/cache.test.ts`
Expected: FAIL — `Failed to resolve import "./cache"`

- [ ] **Step 3: 캐시를 구현한다**

`src/lib/cache.ts`:

```ts
type Entry<V> = { value: V; expiresAt: number }

export type TtlCache<V> = {
  /** TTL이 유효한 값만 돌려준다. */
  get(key: string): V | undefined
  /** TTL이 지난 값도 돌려준다. Provider 장애 시 폴백용. */
  getStale(key: string): V | undefined
  set(key: string, value: V, ttlMs: number): void
}

export function createTtlCache<V>(now: () => number = Date.now): TtlCache<V> {
  const store = new Map<string, Entry<V>>()

  return {
    get(key) {
      const entry = store.get(key)
      if (entry === undefined) return undefined
      return entry.expiresAt > now() ? entry.value : undefined
    },
    getStale(key) {
      return store.get(key)?.value
    },
    set(key, value, ttlMs) {
      store.set(key, { value, expiresAt: now() + ttlMs })
    },
  }
}
```

- [ ] **Step 4: 캐시 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/lib/cache.test.ts`
Expected: PASS — 5 tests passed

- [ ] **Step 5: 동시성 유틸의 실패하는 테스트를 작성한다**

`src/lib/concurrency.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { mapWithConcurrency } from './concurrency'

describe('mapWithConcurrency', () => {
  it('입력 순서대로 결과를 돌려준다', async () => {
    const results = await mapWithConcurrency([3, 1, 2], 2, async (n) => {
      await new Promise((resolve) => setTimeout(resolve, n * 5))
      return n * 10
    })
    expect(results).toEqual([30, 10, 20])
  })

  it('동시 실행 개수가 limit을 넘지 않는다', async () => {
    let running = 0
    let peak = 0
    await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return null
    })
    expect(peak).toBe(2)
  })

  it('빈 배열이면 빈 결과를 돌려준다', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([])
  })

  it('items가 limit보다 적으면 그만큼만 실행한다', async () => {
    let calls = 0
    await mapWithConcurrency([1], 8, async () => {
      calls += 1
      return null
    })
    expect(calls).toBe(1)
  })
})
```

- [ ] **Step 6: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/lib/concurrency.test.ts`
Expected: FAIL — `Failed to resolve import "./concurrency"`

- [ ] **Step 7: 동시성 유틸을 구현한다**

`src/lib/concurrency.ts`:

```ts
/**
 * items를 최대 limit개씩 동시에 처리하고, 입력 순서대로 결과를 돌려준다.
 * 외부 API의 분당 호출 한도를 넘지 않기 위해 쓴다.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const workerCount = Math.min(limit, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      results[index] = await fn(items[index] as T)
    }
  })

  await Promise.all(workers)
  return results
}
```

- [ ] **Step 8: 전체 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 16 tests passed

- [ ] **Step 9: 커밋한다**

```bash
git add -A
git commit -m "feat: add TTL cache with stale fallback and concurrency limiter" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Provider 인터페이스와 Finnhub Provider (미국)

**Files:**
- Create: `src/providers/types.ts`
- Create: `src/providers/finnhub/normalize.ts`, `src/providers/finnhub/index.ts`
- Create: `src/providers/finnhub/__fixtures__/quote-aapl.json`, `src/providers/finnhub/__fixtures__/quote-unknown.json`
- Test: `src/providers/finnhub/normalize.test.ts`, `src/providers/finnhub/index.test.ts`

**Interfaces:**
- Consumes: `Market`, `Quote`, `QuoteFailureReason` (`src/lib/types.ts`), `mapWithConcurrency` (`src/lib/concurrency.ts`)
- Produces:
  - `ProviderQuote = Omit<Quote, 'name' | 'stale'> & { name?: string }`
  - `ProviderResult = { ok: true; quote: ProviderQuote } | { ok: false; symbol: string; market: Market; reason: QuoteFailureReason }`
  - `QuoteProvider = { readonly market: Market; getQuotes(symbols: string[]): Promise<ProviderResult[]> }`
  - `FinnhubQuoteResponse` 타입
  - `normalizeFinnhubQuote(symbol: string, raw: FinnhubQuoteResponse): ProviderResult`
  - `createFinnhubProvider(options: { apiKey: string; fetchFn?: typeof fetch; sleep?: (ms: number) => Promise<void> }): QuoteProvider`

Provider는 `name`과 `stale`을 채우지 않는다. `name`은 Finnhub 응답에 없고 `stale`은 캐시 계층의 개념이라, 둘 다 QuoteService가 채운다.

- [ ] **Step 1: Provider 인터페이스를 작성한다**

`src/providers/types.ts`:

```ts
import type { Market, Quote, QuoteFailureReason } from '../lib/types'

/** Provider가 내보내는 시세. name과 stale은 QuoteService가 채운다. */
export type ProviderQuote = Omit<Quote, 'name' | 'stale'> & { name?: string }

export type ProviderResult =
  | { ok: true; quote: ProviderQuote }
  | { ok: false; symbol: string; market: Market; reason: QuoteFailureReason }

export type QuoteProvider = {
  readonly market: Market
  getQuotes(symbols: string[]): Promise<ProviderResult[]>
}
```

- [ ] **Step 2: 실제 응답 픽스처를 저장한다**

`src/providers/finnhub/__fixtures__/quote-aapl.json`:

```json
{
  "c": 261.74,
  "d": -0.13,
  "dp": -0.0497,
  "h": 263.31,
  "l": 260.68,
  "o": 261.07,
  "pc": 261.87,
  "t": 1582641000
}
```

`src/providers/finnhub/__fixtures__/quote-unknown.json` — 없는 심볼을 조회했을 때 Finnhub가 200으로 돌려주는 본문이다:

```json
{
  "c": 0,
  "d": null,
  "dp": null,
  "h": 0,
  "l": 0,
  "o": 0,
  "pc": 0,
  "t": 0
}
```

- [ ] **Step 3: 정규화 함수의 실패하는 테스트를 작성한다**

`src/providers/finnhub/normalize.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import aapl from './__fixtures__/quote-aapl.json' with { type: 'json' }
import unknownSymbol from './__fixtures__/quote-unknown.json' with { type: 'json' }
import { normalizeFinnhubQuote } from './normalize'

describe('normalizeFinnhubQuote', () => {
  it('정상 응답을 ProviderQuote로 변환한다', () => {
    const result = normalizeFinnhubQuote('AAPL', aapl)
    expect(result).toEqual({
      ok: true,
      quote: {
        symbol: 'AAPL',
        market: 'US',
        price: 261.74,
        change: -0.13,
        changePercent: -0.0497,
        currency: 'USD',
        asOf: '2020-02-25T14:30:00.000Z',
        freshness: 'realtime',
      },
    })
  })

  it('t가 0인 응답은 알 수 없는 심볼로 처리한다', () => {
    const result = normalizeFinnhubQuote('NOPE', unknownSymbol)
    expect(result).toEqual({
      ok: false,
      symbol: 'NOPE',
      market: 'US',
      reason: 'not-found',
    })
  })

  it('d와 dp가 null이면 0으로 채운다', () => {
    const result = normalizeFinnhubQuote('NEW', { c: 10, d: null, dp: null, h: 10, l: 10, o: 10, pc: 10, t: 1582641000 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.change).toBe(0)
    expect(result.quote.changePercent).toBe(0)
  })
})
```

`import ... with { type: 'json' }`는 Node 22와 Vitest 4가 지원하는 import attributes 문법이다.

- [ ] **Step 4: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/providers/finnhub/normalize.test.ts`
Expected: FAIL — `Failed to resolve import "./normalize"`

- [ ] **Step 5: 정규화 함수를 구현한다**

`src/providers/finnhub/normalize.ts`:

```ts
import type { ProviderResult } from '../types'

export type FinnhubQuoteResponse = {
  /** 현재가 */
  c: number
  /** 전일 대비 */
  d: number | null
  /** 등락률 (%) */
  dp: number | null
  /** 고가 */
  h: number
  /** 저가 */
  l: number
  /** 시가 */
  o: number
  /** 전일 종가 */
  pc: number
  /** Unix 초 */
  t: number
}

export function normalizeFinnhubQuote(symbol: string, raw: FinnhubQuoteResponse): ProviderResult {
  // Finnhub는 없는 심볼에도 200과 전부 0인 본문을 돌려준다.
  if (raw.t === 0) {
    return { ok: false, symbol, market: 'US', reason: 'not-found' }
  }

  return {
    ok: true,
    quote: {
      symbol,
      market: 'US',
      price: raw.c,
      change: raw.d ?? 0,
      changePercent: raw.dp ?? 0,
      currency: 'USD',
      asOf: new Date(raw.t * 1000).toISOString(),
      freshness: 'realtime',
    },
  }
}
```

- [ ] **Step 6: 정규화 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/providers/finnhub/normalize.test.ts`
Expected: PASS — 3 tests passed

- [ ] **Step 7: Provider의 실패하는 테스트를 작성한다**

`src/providers/finnhub/index.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import aapl from './__fixtures__/quote-aapl.json' with { type: 'json' }
import { createFinnhubProvider } from './index'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const noSleep = async () => {}

describe('createFinnhubProvider', () => {
  it('심볼마다 quote 엔드포인트를 호출하고 토큰을 헤더로 보낸다', async () => {
    const calls: Array<{ url: string; token: string | null }> = []
    const provider = createFinnhubProvider({
      apiKey: 'test-key',
      sleep: noSleep,
      fetchFn: async (input, init) => {
        calls.push({
          url: String(input),
          token: new Headers(init?.headers).get('X-Finnhub-Token'),
        })
        return jsonResponse(aapl)
      },
    })

    const results = await provider.getQuotes(['AAPL', 'MSFT'])

    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toBe('https://finnhub.io/api/v1/quote?symbol=AAPL')
    expect(calls[0]?.token).toBe('test-key')
    expect(results).toHaveLength(2)
    expect(results[0]?.ok).toBe(true)
  })

  it('결과 순서가 입력 순서와 같다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async (input) => {
        const symbol = new URL(String(input)).searchParams.get('symbol')
        return jsonResponse({ ...aapl, c: symbol === 'AAPL' ? 100 : 200 })
      },
    })

    const results = await provider.getQuotes(['AAPL', 'MSFT'])

    expect(results[0]?.ok && results[0].quote.price).toBe(100)
    expect(results[1]?.ok && results[1].quote.price).toBe(200)
  })

  it('429가 계속되면 재시도한 뒤 rate-limited를 돌려준다', async () => {
    let attempts = 0
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        attempts += 1
        return jsonResponse({}, 429)
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(attempts).toBe(3)
    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'rate-limited' })
  })

  it('429 뒤에 성공하면 정상 결과를 돌려준다', async () => {
    let attempts = 0
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        attempts += 1
        return attempts === 1 ? jsonResponse({}, 429) : jsonResponse(aapl)
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]?.ok).toBe(true)
  })

  it('5xx는 upstream-error로 매핑한다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => jsonResponse({}, 503),
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('네트워크 예외도 upstream-error로 매핑한다', async () => {
    const provider = createFinnhubProvider({
      apiKey: 'k',
      sleep: noSleep,
      fetchFn: async () => {
        throw new Error('ECONNREFUSED')
      },
    })

    const results = await provider.getQuotes(['AAPL'])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })
})
```

- [ ] **Step 8: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/providers/finnhub/index.test.ts`
Expected: FAIL — `Failed to resolve import "./index"`

- [ ] **Step 9: Provider를 구현한다**

`src/providers/finnhub/index.ts`:

```ts
import { mapWithConcurrency } from '../../lib/concurrency'
import type { ProviderResult, QuoteProvider } from '../types'
import { normalizeFinnhubQuote, type FinnhubQuoteResponse } from './normalize'

const BASE_URL = 'https://finnhub.io/api/v1'
/** 무료 티어가 60 req/분이므로 동시 호출을 5개로 제한한다. */
const CONCURRENCY = 5
const MAX_ATTEMPTS = 3
const BASE_BACKOFF_MS = 300

export type FinnhubProviderOptions = {
  apiKey: string
  fetchFn?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createFinnhubProvider(options: FinnhubProviderOptions): QuoteProvider {
  const fetchFn = options.fetchFn ?? fetch
  const sleep = options.sleep ?? defaultSleep

  async function fetchOne(symbol: string): Promise<ProviderResult> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const url = `${BASE_URL}/quote?${new URLSearchParams({ symbol }).toString()}`
        const response = await fetchFn(url, { headers: { 'X-Finnhub-Token': options.apiKey } })

        if (response.status === 429) {
          if (attempt === MAX_ATTEMPTS) {
            return { ok: false, symbol, market: 'US', reason: 'rate-limited' }
          }
          await sleep(BASE_BACKOFF_MS * 3 ** (attempt - 1))
          continue
        }

        if (!response.ok) {
          return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
        }

        return normalizeFinnhubQuote(symbol, (await response.json()) as FinnhubQuoteResponse)
      } catch {
        return { ok: false, symbol, market: 'US', reason: 'upstream-error' }
      }
    }

    return { ok: false, symbol, market: 'US', reason: 'rate-limited' }
  }

  return {
    market: 'US',
    getQuotes: (symbols) => mapWithConcurrency(symbols, CONCURRENCY, fetchOne),
  }
}
```

- [ ] **Step 10: 전체 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 25 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 11: 커밋한다**

```bash
git add -A
git commit -m "feat: add Finnhub quote provider for US market" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: 공공데이터포털 Provider (국내 전일 종가)

**Files:**
- Create: `src/providers/krx/normalize.ts`, `src/providers/krx/index.ts`
- Create: `src/providers/krx/__fixtures__/price-005930.json`, `src/providers/krx/__fixtures__/price-empty.json`, `src/providers/krx/__fixtures__/price-traffic-exceeded.json`
- Test: `src/providers/krx/normalize.test.ts`, `src/providers/krx/index.test.ts`

**Interfaces:**
- Consumes: `ProviderResult`, `QuoteProvider` (`src/providers/types.ts`), `mapWithConcurrency`
- Produces:
  - `KrxItem`, `KrxResponse` 타입
  - `krxCloseIso(basDt: string): string`
  - `normalizeKrxResponse(symbol: string, raw: KrxResponse): ProviderResult`
  - `createKrxDailyProvider(options: { serviceKey: string; fetchFn?: typeof fetch; now?: () => Date }): QuoteProvider`

이 API는 기준일자 다음 영업일 오후 1시 이후에야 갱신되므로, 단일 날짜가 아니라 **10일 범위**로 조회하고 가장 최근 `basDt` 행을 고른다. `likeSrtnCd`는 부분 일치라 `srtnCd`가 정확히 일치하는 행만 남긴다.

- [ ] **Step 1: 응답 픽스처를 저장한다**

`src/providers/krx/__fixtures__/price-005930.json` — 범위 조회라 여러 날짜가 섞여 오고, 부분 일치 때문에 다른 종목도 섞일 수 있다:

```json
{
  "response": {
    "header": { "resultCode": "00", "resultMsg": "NORMAL SERVICE." },
    "body": {
      "numOfRows": 20,
      "pageNo": 1,
      "totalCount": 3,
      "items": {
        "item": [
          {
            "basDt": "20260827",
            "srtnCd": "005930",
            "isinCd": "KR7005930003",
            "itmsNm": "삼성전자",
            "mrktCtg": "KOSPI",
            "clpr": "70700",
            "vs": "-300",
            "fltRt": "-0.42",
            "mkp": "71000",
            "hipr": "71200",
            "lopr": "70500",
            "trqu": "9876543"
          },
          {
            "basDt": "20260828",
            "srtnCd": "005930",
            "isinCd": "KR7005930003",
            "itmsNm": "삼성전자",
            "mrktCtg": "KOSPI",
            "clpr": "71500",
            "vs": "800",
            "fltRt": "1.13",
            "mkp": "70900",
            "hipr": "71800",
            "lopr": "70800",
            "trqu": "12345678"
          },
          {
            "basDt": "20260828",
            "srtnCd": "0059301",
            "isinCd": "KR7005930XXX",
            "itmsNm": "다른종목",
            "mrktCtg": "KOSPI",
            "clpr": "1000",
            "vs": "0",
            "fltRt": "0.00",
            "mkp": "1000",
            "hipr": "1000",
            "lopr": "1000",
            "trqu": "1"
          }
        ]
      }
    }
  }
}
```

`src/providers/krx/__fixtures__/price-empty.json` — 결과가 없으면 `items`가 빈 문자열로 온다:

```json
{
  "response": {
    "header": { "resultCode": "00", "resultMsg": "NORMAL SERVICE." },
    "body": { "numOfRows": 20, "pageNo": 1, "totalCount": 0, "items": "" }
  }
}
```

`src/providers/krx/__fixtures__/price-traffic-exceeded.json`:

```json
{
  "response": {
    "header": {
      "resultCode": "22",
      "resultMsg": "LIMITED NUMBER OF SERVICE REQUESTS EXCEEDS ERROR."
    }
  }
}
```

- [ ] **Step 2: 정규화 함수의 실패하는 테스트를 작성한다**

`src/providers/krx/normalize.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import samsung from './__fixtures__/price-005930.json' with { type: 'json' }
import empty from './__fixtures__/price-empty.json' with { type: 'json' }
import trafficExceeded from './__fixtures__/price-traffic-exceeded.json' with { type: 'json' }
import { krxCloseIso, normalizeKrxResponse, type KrxResponse } from './normalize'

describe('krxCloseIso', () => {
  it('기준일자를 한국 장 마감(15:30 KST) 기준 ISO UTC로 바꾼다', () => {
    expect(krxCloseIso('20260828')).toBe('2026-08-28T06:30:00.000Z')
  })
})

describe('normalizeKrxResponse', () => {
  it('가장 최근 basDt 행을 골라 전일 종가 시세로 변환한다', () => {
    const result = normalizeKrxResponse('005930', samsung as KrxResponse)
    expect(result).toEqual({
      ok: true,
      quote: {
        symbol: '005930',
        market: 'KR',
        name: '삼성전자',
        price: 71500,
        change: 800,
        changePercent: 1.13,
        currency: 'KRW',
        asOf: '2026-08-28T06:30:00.000Z',
        freshness: 'previous-close',
      },
    })
  })

  it('부분 일치로 딸려온 다른 종목 행은 무시한다', () => {
    const result = normalizeKrxResponse('0059301', samsung as KrxResponse)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.name).toBe('다른종목')
  })

  it('items가 빈 문자열이면 not-found를 돌려준다', () => {
    const result = normalizeKrxResponse('999999', empty as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '999999', market: 'KR', reason: 'not-found' })
  })

  it('resultCode 22는 rate-limited로 매핑한다', () => {
    const result = normalizeKrxResponse('005930', trafficExceeded as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'rate-limited' })
  })

  it('그 밖의 resultCode는 upstream-error로 매핑한다', () => {
    const raw = { response: { header: { resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR.' } } }
    const result = normalizeKrxResponse('005930', raw as KrxResponse)
    expect(result).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('item이 배열이 아니라 단일 객체로 와도 처리한다', () => {
    const raw = {
      response: {
        header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
        body: {
          totalCount: 1,
          items: {
            item: {
              basDt: '20260828',
              srtnCd: '005930',
              isinCd: 'KR7005930003',
              itmsNm: '삼성전자',
              mrktCtg: 'KOSPI',
              clpr: '71500',
              vs: '800',
              fltRt: '1.13',
              mkp: '70900',
              hipr: '71800',
              lopr: '70800',
              trqu: '12345678',
            },
          },
        },
      },
    }
    const result = normalizeKrxResponse('005930', raw as KrxResponse)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quote.price).toBe(71500)
  })
})
```

- [ ] **Step 3: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/providers/krx/normalize.test.ts`
Expected: FAIL — `Failed to resolve import "./normalize"`

- [ ] **Step 4: 정규화 함수를 구현한다**

`src/providers/krx/normalize.ts`:

```ts
import type { ProviderResult } from '../types'

export type KrxItem = {
  /** 기준일자 YYYYMMDD */
  basDt: string
  /** 단축코드 */
  srtnCd: string
  isinCd: string
  /** 종목명 */
  itmsNm: string
  /** KOSPI | KOSDAQ | KONEX */
  mrktCtg: string
  /** 종가 */
  clpr: string
  /** 전일 대비 */
  vs: string
  /** 등락률 */
  fltRt: string
  mkp: string
  hipr: string
  lopr: string
  trqu: string
}

export type KrxResponse = {
  response?: {
    header?: { resultCode?: string; resultMsg?: string }
    body?: {
      numOfRows?: number
      pageNo?: number
      totalCount?: number
      // 결과가 0건이면 빈 문자열, 1건이면 단일 객체로 오는 경우가 있다.
      items?: { item?: KrxItem[] | KrxItem } | ''
    }
  }
}

/** 한국 장 마감 시각(15:30 KST)을 기준 시각으로 삼는다. */
export function krxCloseIso(basDt: string): string {
  const year = basDt.slice(0, 4)
  const month = basDt.slice(4, 6)
  const day = basDt.slice(6, 8)
  return new Date(`${year}-${month}-${day}T15:30:00+09:00`).toISOString()
}

function extractItems(raw: KrxResponse): KrxItem[] {
  const items = raw.response?.body?.items
  if (items === undefined || items === '') return []
  const item = items.item
  if (item === undefined) return []
  return Array.isArray(item) ? item : [item]
}

export function normalizeKrxResponse(symbol: string, raw: KrxResponse): ProviderResult {
  const resultCode = raw.response?.header?.resultCode

  if (resultCode !== '00') {
    // 22 = 일일 트래픽 초과
    const reason = resultCode === '22' ? 'rate-limited' : 'upstream-error'
    return { ok: false, symbol, market: 'KR', reason }
  }

  // likeSrtnCd는 부분 일치이므로 정확히 일치하는 행만 남긴다.
  const matched = extractItems(raw).filter((item) => item.srtnCd === symbol)
  if (matched.length === 0) {
    return { ok: false, symbol, market: 'KR', reason: 'not-found' }
  }

  // basDt는 YYYYMMDD라 문자열 비교로 최신 행을 고를 수 있다.
  const latest = matched.reduce((a, b) => (a.basDt >= b.basDt ? a : b))

  return {
    ok: true,
    quote: {
      symbol,
      market: 'KR',
      name: latest.itmsNm,
      price: Number(latest.clpr),
      change: Number(latest.vs),
      changePercent: Number(latest.fltRt),
      currency: 'KRW',
      asOf: krxCloseIso(latest.basDt),
      freshness: 'previous-close',
    },
  }
}
```

- [ ] **Step 5: 정규화 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/providers/krx/normalize.test.ts`
Expected: PASS — 7 tests passed

- [ ] **Step 6: Provider의 실패하는 테스트를 작성한다**

`src/providers/krx/index.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import samsung from './__fixtures__/price-005930.json' with { type: 'json' }
import { createKrxDailyProvider } from './index'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// 2026-09-01 02:00 UTC = 2026-09-01 11:00 KST
const FIXED_NOW = () => new Date('2026-09-01T02:00:00.000Z')

describe('createKrxDailyProvider', () => {
  it('10일 범위와 종목코드를 쿼리 파라미터로 보낸다', async () => {
    let requested = ''
    const provider = createKrxDailyProvider({
      serviceKey: 'test-key',
      now: FIXED_NOW,
      fetchFn: async (input) => {
        requested = String(input)
        return jsonResponse(samsung)
      },
    })

    await provider.getQuotes(['005930'])

    const url = new URL(requested)
    expect(url.origin + url.pathname).toBe(
      'https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo',
    )
    expect(url.searchParams.get('serviceKey')).toBe('test-key')
    expect(url.searchParams.get('resultType')).toBe('json')
    expect(url.searchParams.get('likeSrtnCd')).toBe('005930')
    expect(url.searchParams.get('endBasDt')).toBe('20260901')
    expect(url.searchParams.get('beginBasDt')).toBe('20260822')
  })

  it('KST 기준으로 날짜를 계산한다', async () => {
    let requested = ''
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      // 2026-08-31 22:00 UTC = 2026-09-01 07:00 KST
      now: () => new Date('2026-08-31T22:00:00.000Z'),
      fetchFn: async (input) => {
        requested = String(input)
        return jsonResponse(samsung)
      },
    })

    await provider.getQuotes(['005930'])

    expect(new URL(requested).searchParams.get('endBasDt')).toBe('20260901')
  })

  it('정상 응답을 시세로 변환한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => jsonResponse(samsung),
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]?.ok && results[0].quote.price).toBe(71500)
    expect(results[0]?.ok && results[0].quote.freshness).toBe('previous-close')
  })

  it('HTTP 오류는 upstream-error로 매핑한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => jsonResponse({}, 500),
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('네트워크 예외도 upstream-error로 매핑한다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async () => {
        throw new Error('ETIMEDOUT')
      },
    })

    const results = await provider.getQuotes(['005930'])

    expect(results[0]).toEqual({ ok: false, symbol: '005930', market: 'KR', reason: 'upstream-error' })
  })

  it('결과 순서가 입력 순서와 같다', async () => {
    const provider = createKrxDailyProvider({
      serviceKey: 'k',
      now: FIXED_NOW,
      fetchFn: async (input) => {
        const code = new URL(String(input)).searchParams.get('likeSrtnCd')
        return jsonResponse(code === '005930' ? samsung : { response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } })
      },
    })

    const results = await provider.getQuotes(['000660', '005930'])

    expect(results[0]?.ok).toBe(false)
    expect(results[1]?.ok).toBe(true)
  })
})
```

- [ ] **Step 7: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/providers/krx/index.test.ts`
Expected: FAIL — `Failed to resolve import "./index"`

- [ ] **Step 8: Provider를 구현한다**

`src/providers/krx/index.ts`:

```ts
import { mapWithConcurrency } from '../../lib/concurrency'
import type { ProviderResult, QuoteProvider } from '../types'
import { normalizeKrxResponse, type KrxResponse } from './normalize'

const BASE_URL =
  'https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService/getStockPriceInfo'

/**
 * 이 API는 기준일자 다음 영업일 오후 1시 이후에 갱신된다.
 * 연휴가 끼면 최근 영업일이 며칠 전일 수 있으므로 넉넉히 10일을 조회한다.
 */
const LOOKBACK_DAYS = 10
const CONCURRENCY = 3
const DAY_MS = 24 * 60 * 60 * 1000
const KST_OFFSET_MS = 9 * 60 * 60 * 1000

export type KrxDailyProviderOptions = {
  serviceKey: string
  fetchFn?: typeof fetch
  now?: () => Date
}

/** UTC Date를 KST 기준 YYYYMMDD 문자열로 바꾼다. */
function toKstYyyymmdd(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10).replace(/-/g, '')
}

export function createKrxDailyProvider(options: KrxDailyProviderOptions): QuoteProvider {
  const fetchFn = options.fetchFn ?? fetch
  const now = options.now ?? (() => new Date())

  async function fetchOne(symbol: string): Promise<ProviderResult> {
    const end = now()
    const begin = new Date(end.getTime() - LOOKBACK_DAYS * DAY_MS)

    const params = new URLSearchParams({
      serviceKey: options.serviceKey,
      resultType: 'json',
      numOfRows: '20',
      pageNo: '1',
      beginBasDt: toKstYyyymmdd(begin),
      endBasDt: toKstYyyymmdd(end),
      likeSrtnCd: symbol,
    })

    try {
      const response = await fetchFn(`${BASE_URL}?${params.toString()}`)

      if (response.status === 429) {
        return { ok: false, symbol, market: 'KR', reason: 'rate-limited' }
      }
      if (!response.ok) {
        return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }
      }

      return normalizeKrxResponse(symbol, (await response.json()) as KrxResponse)
    } catch {
      return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }
    }
  }

  return {
    market: 'KR',
    getQuotes: (symbols) => mapWithConcurrency(symbols, CONCURRENCY, fetchOne),
  }
}
```

- [ ] **Step 9: 전체 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 38 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 10: 커밋한다**

```bash
git add -A
git commit -m "feat: add data.go.kr daily close provider for KR market" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: QuoteService

**Files:**
- Create: `src/services/quote-service.ts`
- Test: `src/services/quote-service.test.ts`

**Interfaces:**
- Consumes: `Market`, `Quote`, `QuoteResult` (`src/lib/types.ts`), `TtlCache` (`src/lib/cache.ts`), `QuoteProvider`, `ProviderResult` (`src/providers/types.ts`), `symbolKey` (`src/lib/symbols.ts`)
- Produces:
  - `QuoteRequest = { symbol: string; market: Market }`
  - `NameLookup = (symbol: string, market: Market) => string | undefined`
  - `QuoteServiceOptions = { providers: Record<Market, QuoteProvider>; cache: TtlCache<Quote>; ttlMs: Record<Market, number>; lookupName?: NameLookup }`
  - `QuoteService = { getQuotes(requests: readonly QuoteRequest[]): Promise<QuoteResult[]> }`
  - `createQuoteService(options: QuoteServiceOptions): QuoteService`

동작 순서: 중복 제거 → 캐시 조회 → 미스만 시장별로 묶어 Provider 호출 → 성공은 `name`·`stale` 채워 캐시에 저장 → 실패는 stale 폴백 → 요청 순서대로 반환.

`not-found`는 stale 폴백 대상이 아니다. 존재하지 않는 심볼에 옛 값을 보여주면 안 되기 때문이다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

`src/services/quote-service.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { createTtlCache } from '../lib/cache'
import type { Market, Quote } from '../lib/types'
import type { ProviderResult, QuoteProvider } from '../providers/types'
import { createQuoteService, type QuoteServiceOptions } from './quote-service'

const TTL = { US: 15_000, KR: 21_600_000 }

function fakeProvider(market: Market, handler: (symbols: string[]) => ProviderResult[]): QuoteProvider & { calls: string[][] } {
  const calls: string[][] = []
  return {
    market,
    calls,
    getQuotes: async (symbols) => {
      calls.push([...symbols])
      return handler(symbols)
    },
  }
}

function okResult(symbol: string, market: Market, price: number, name?: string): ProviderResult {
  return {
    ok: true,
    quote: {
      symbol,
      market,
      name,
      price,
      change: 1,
      changePercent: 1,
      currency: market === 'US' ? 'USD' : 'KRW',
      asOf: '2026-08-31T00:00:00.000Z',
      freshness: market === 'US' ? 'realtime' : 'previous-close',
    },
  }
}

function buildService(overrides: Partial<QuoteServiceOptions> = {}) {
  const us = fakeProvider('US', (symbols) => symbols.map((s) => okResult(s, 'US', 100)))
  const kr = fakeProvider('KR', (symbols) => symbols.map((s) => okResult(s, 'KR', 70000, '삼성전자')))
  const cache = createTtlCache<Quote>()
  const service = createQuoteService({
    providers: { US: us, KR: kr },
    cache,
    ttlMs: TTL,
    ...overrides,
  })
  return { service, us, kr, cache }
}

describe('createQuoteService', () => {
  it('심볼을 시장별로 나눠 해당 Provider에만 보낸다', async () => {
    const { service, us, kr } = buildService()

    await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: '005930', market: 'KR' },
      { symbol: 'MSFT', market: 'US' },
    ])

    expect(us.calls).toEqual([['AAPL', 'MSFT']])
    expect(kr.calls).toEqual([['005930']])
  })

  it('요청 순서대로 결과를 돌려준다', async () => {
    const { service } = buildService()

    const results = await service.getQuotes([
      { symbol: '005930', market: 'KR' },
      { symbol: 'AAPL', market: 'US' },
    ])

    expect(results[0]?.ok && results[0].quote.symbol).toBe('005930')
    expect(results[1]?.ok && results[1].quote.symbol).toBe('AAPL')
  })

  it('두 번째 호출은 캐시에서 답하고 Provider를 다시 부르지 않는다', async () => {
    const { service, us } = buildService()

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(us.calls).toHaveLength(1)
  })

  it('중복 심볼은 Provider에 한 번만 보내고 결과는 요청 수만큼 돌려준다', async () => {
    const { service, us } = buildService()

    const results = await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: 'AAPL', market: 'US' },
    ])

    expect(us.calls).toEqual([['AAPL']])
    expect(results).toHaveLength(2)
  })

  it('일부 심볼이 실패해도 나머지는 정상 반환한다', async () => {
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        s === 'BAD'
          ? ({ ok: false, symbol: s, market: 'US', reason: 'not-found' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([
      { symbol: 'AAPL', market: 'US' },
      { symbol: 'BAD', market: 'US' },
    ])

    expect(results[0]?.ok).toBe(true)
    expect(results[1]).toEqual({ ok: false, symbol: 'BAD', market: 'US', reason: 'not-found' })
  })

  it('Provider가 장애면 만료된 캐시 값을 stale로 돌려준다', async () => {
    let failing = false
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        failing
          ? ({ ok: false, symbol: s, market: 'US', reason: 'upstream-error' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    let clock = 0
    const cache = createTtlCache<Quote>(() => clock)
    const service = createQuoteService({ providers: { US: us, KR: fakeProvider('KR', () => []) }, cache, ttlMs: TTL })

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    clock += 60_000
    failing = true
    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok).toBe(true)
    expect(results[0]?.ok && results[0].quote.stale).toBe(true)
    expect(results[0]?.ok && results[0].quote.price).toBe(100)
  })

  it('캐시조차 없으면 장애를 그대로 돌려준다', async () => {
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) => ({ ok: false, symbol: s, market: 'US', reason: 'upstream-error' }) as ProviderResult),
    )
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('not-found는 stale 폴백을 하지 않는다', async () => {
    let missing = false
    const us = fakeProvider('US', (symbols) =>
      symbols.map((s) =>
        missing
          ? ({ ok: false, symbol: s, market: 'US', reason: 'not-found' } as ProviderResult)
          : okResult(s, 'US', 100),
      ),
    )
    let clock = 0
    const cache = createTtlCache<Quote>(() => clock)
    const service = createQuoteService({ providers: { US: us, KR: fakeProvider('KR', () => []) }, cache, ttlMs: TTL })

    await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])
    clock += 60_000
    missing = true
    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok).toBe(false)
  })

  it('Provider가 예외를 던져도 전체가 죽지 않고 upstream-error가 된다', async () => {
    const us: QuoteProvider = {
      market: 'US',
      getQuotes: async () => {
        throw new Error('boom')
      },
    }
    const { service } = buildService({ providers: { US: us, KR: fakeProvider('KR', () => []) } })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]).toEqual({ ok: false, symbol: 'AAPL', market: 'US', reason: 'upstream-error' })
  })

  it('Provider가 이름을 주지 않으면 lookupName으로 채운다', async () => {
    const { service } = buildService({ lookupName: (symbol) => (symbol === 'AAPL' ? 'Apple Inc' : undefined) })

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('Apple Inc')
  })

  it('Provider가 준 이름이 lookupName보다 우선한다', async () => {
    const { service } = buildService({ lookupName: () => '조회된이름' })

    const results = await service.getQuotes([{ symbol: '005930', market: 'KR' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('삼성전자')
  })

  it('이름을 어디서도 못 찾으면 심볼을 이름으로 쓴다', async () => {
    const { service } = buildService()

    const results = await service.getQuotes([{ symbol: 'AAPL', market: 'US' }])

    expect(results[0]?.ok && results[0].quote.name).toBe('AAPL')
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/services/quote-service.test.ts`
Expected: FAIL — `Failed to resolve import "./quote-service"`

- [ ] **Step 3: QuoteService를 구현한다**

`src/services/quote-service.ts`:

```ts
import type { TtlCache } from '../lib/cache'
import { symbolKey } from '../lib/symbols'
import type { Market, Quote, QuoteResult } from '../lib/types'
import type { ProviderResult, QuoteProvider } from '../providers/types'

export type QuoteRequest = { symbol: string; market: Market }

export type NameLookup = (symbol: string, market: Market) => string | undefined

export type QuoteServiceOptions = {
  providers: Record<Market, QuoteProvider>
  cache: TtlCache<Quote>
  ttlMs: Record<Market, number>
  lookupName?: NameLookup
}

export type QuoteService = {
  getQuotes(requests: readonly QuoteRequest[]): Promise<QuoteResult[]>
}

/** 존재하지 않는 심볼에 옛 값을 보여주면 안 되므로 not-found는 폴백 대상이 아니다. */
function canFallBackToStale(reason: string): boolean {
  return reason !== 'not-found'
}

export function createQuoteService(options: QuoteServiceOptions): QuoteService {
  function toResult(providerResult: ProviderResult, market: Market): { key: string; result: QuoteResult } {
    const symbol = providerResult.ok ? providerResult.quote.symbol : providerResult.symbol
    const key = symbolKey(symbol, market)

    if (providerResult.ok) {
      const quote: Quote = {
        ...providerResult.quote,
        name: providerResult.quote.name ?? options.lookupName?.(symbol, market) ?? symbol,
        stale: false,
      }
      options.cache.set(key, quote, options.ttlMs[market])
      return { key, result: { ok: true, quote } }
    }

    if (canFallBackToStale(providerResult.reason)) {
      const stale = options.cache.getStale(key)
      if (stale !== undefined) {
        return { key, result: { ok: true, quote: { ...stale, stale: true } } }
      }
    }

    return { key, result: { ok: false, symbol, market, reason: providerResult.reason } }
  }

  return {
    async getQuotes(requests) {
      // 같은 심볼이 여러 번 들어와도 Provider는 한 번만 부른다.
      const unique = new Map<string, QuoteRequest>()
      for (const request of requests) {
        unique.set(symbolKey(request.symbol, request.market), request)
      }

      const resolved = new Map<string, QuoteResult>()
      const misses: QuoteRequest[] = []

      for (const [key, request] of unique) {
        const cached = options.cache.get(key)
        if (cached !== undefined) resolved.set(key, { ok: true, quote: cached })
        else misses.push(request)
      }

      const byMarket = new Map<Market, string[]>()
      for (const miss of misses) {
        const symbols = byMarket.get(miss.market) ?? []
        symbols.push(miss.symbol)
        byMarket.set(miss.market, symbols)
      }

      await Promise.all(
        Array.from(byMarket, async ([market, symbols]) => {
          let providerResults: ProviderResult[]
          try {
            providerResults = await options.providers[market].getQuotes(symbols)
          } catch {
            providerResults = symbols.map((symbol) => ({
              ok: false,
              symbol,
              market,
              reason: 'upstream-error',
            }))
          }

          for (const providerResult of providerResults) {
            const { key, result } = toResult(providerResult, market)
            resolved.set(key, result)
          }
        }),
      )

      return requests.map((request) => {
        const key = symbolKey(request.symbol, request.market)
        return (
          resolved.get(key) ?? {
            ok: false,
            symbol: request.symbol,
            market: request.market,
            reason: 'upstream-error',
          }
        )
      })
    },
  }
}
```

- [ ] **Step 4: 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 50 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 5: 커밋한다**

```bash
git add -A
git commit -m "feat: add QuoteService with cache, routing and stale fallback" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: SQLite 스키마와 관심종목 리포지토리

**Files:**
- Create: `src/db/schema.ts`, `src/db/migrate.ts`, `src/db/client.ts`, `src/db/watchlist.ts`
- Test: `src/db/watchlist.test.ts`

**Interfaces:**
- Consumes: `Market` (`src/lib/types.ts`)
- Produces:
  - `watchlist`, `symbolMaster` 테이블 정의 (`src/db/schema.ts`)
  - `applyMigrations(sqlite: Database.Database): void`
  - `Db` 타입, `createDb(path: string): Db`, `getDb(): Db`
  - `WatchlistRow = { id: number; symbol: string; market: Market; sortOrder: number; createdAt: string }`
  - `WatchlistEntry = WatchlistRow & { name: string }`
  - `listWatchlist(db: Db): WatchlistEntry[]`
  - `addToWatchlist(db: Db, input: { symbol: string; market: Market }): WatchlistRow`
  - `removeFromWatchlist(db: Db, id: number): boolean`
  - `reorderWatchlist(db: Db, orderedIds: readonly number[]): void`

마이그레이션은 `drizzle-kit` 없이 `CREATE TABLE IF NOT EXISTS` DDL을 연결 시점에 실행한다. 테이블이 두 개뿐이라 도구를 도입할 이유가 없고, 인메모리 DB로 테스트하기도 쉽다.

- [ ] **Step 1: 스키마와 마이그레이션, 연결을 작성한다**

`src/db/schema.ts`:

```ts
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const watchlist = sqliteTable(
  'watchlist',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    symbol: text('symbol').notNull(),
    market: text('market', { enum: ['US', 'KR'] }).notNull(),
    sortOrder: integer('sort_order').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('watchlist_symbol_market').on(table.symbol, table.market)],
)

export const symbolMaster = sqliteTable(
  'symbol_master',
  {
    symbol: text('symbol').notNull(),
    market: text('market', { enum: ['US', 'KR'] }).notNull(),
    name: text('name').notNull(),
    nameEn: text('name_en'),
  },
  (table) => [
    primaryKey({ columns: [table.symbol, table.market] }),
    index('symbol_master_name').on(table.name),
  ],
)
```

`src/db/migrate.ts`:

```ts
import type Database from 'better-sqlite3'

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS watchlist (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     symbol TEXT NOT NULL,
     market TEXT NOT NULL,
     sort_order INTEGER NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS watchlist_symbol_market ON watchlist (symbol, market)`,
  `CREATE TABLE IF NOT EXISTS symbol_master (
     symbol TEXT NOT NULL,
     market TEXT NOT NULL,
     name TEXT NOT NULL,
     name_en TEXT,
     PRIMARY KEY (symbol, market)
   )`,
  `CREATE INDEX IF NOT EXISTS symbol_master_name ON symbol_master (name)`,
]

export function applyMigrations(sqlite: Database.Database): void {
  for (const statement of STATEMENTS) sqlite.exec(statement)
}
```

`src/db/client.ts`:

```ts
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { applyMigrations } from './migrate'
import * as schema from './schema'

export type Db = BetterSQLite3Database<typeof schema>

export function createDb(path: string): Db {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const sqlite = new Database(path)
  sqlite.pragma('journal_mode = WAL')
  applyMigrations(sqlite)
  return drizzle(sqlite, { schema })
}

let singleton: Db | undefined

export function getDb(): Db {
  if (singleton === undefined) {
    singleton = createDb(process.env.STOCK_DB_PATH ?? './data/stock.db')
  }
  return singleton
}
```

- [ ] **Step 2: 실패하는 테스트를 작성한다**

`src/db/watchlist.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from './client'
import { symbolMaster } from './schema'
import { addToWatchlist, listWatchlist, removeFromWatchlist, reorderWatchlist } from './watchlist'

let db: Db

beforeEach(() => {
  db = createDb(':memory:')
})

describe('addToWatchlist', () => {
  it('종목을 추가하고 sortOrder를 0부터 매긴다', () => {
    const first = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const second = addToWatchlist(db, { symbol: '005930', market: 'KR' })

    expect(first.sortOrder).toBe(0)
    expect(second.sortOrder).toBe(1)
  })

  it('같은 종목을 다시 추가해도 중복 행을 만들지 않는다', () => {
    const first = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const again = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(again.id).toBe(first.id)
    expect(listWatchlist(db)).toHaveLength(1)
  })

  it('심볼이 같아도 시장이 다르면 별개 행이다', () => {
    addToWatchlist(db, { symbol: '005930', market: 'KR' })
    addToWatchlist(db, { symbol: '005930', market: 'US' })

    expect(listWatchlist(db)).toHaveLength(2)
  })

  it('createdAt을 ISO 문자열로 기록한다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})

describe('listWatchlist', () => {
  it('sortOrder 오름차순으로 돌려준다', () => {
    addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    addToWatchlist(db, { symbol: 'MSFT', market: 'US' })
    reorderWatchlist(db, [2, 1])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['MSFT', 'AAPL'])
  })

  it('symbol_master에 이름이 있으면 채워준다', () => {
    db.insert(symbolMaster).values({ symbol: '005930', market: 'KR', name: '삼성전자', nameEn: 'Samsung Electronics' }).run()
    addToWatchlist(db, { symbol: '005930', market: 'KR' })

    expect(listWatchlist(db)[0]?.name).toBe('삼성전자')
  })

  it('이름을 모르면 심볼을 이름으로 쓴다', () => {
    addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(listWatchlist(db)[0]?.name).toBe('AAPL')
  })

  it('비어 있으면 빈 배열이다', () => {
    expect(listWatchlist(db)).toEqual([])
  })
})

describe('removeFromWatchlist', () => {
  it('존재하는 행을 지우고 true를 돌려준다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(removeFromWatchlist(db, entry.id)).toBe(true)
    expect(listWatchlist(db)).toHaveLength(0)
  })

  it('없는 id면 false를 돌려준다', () => {
    expect(removeFromWatchlist(db, 999)).toBe(false)
  })
})

describe('reorderWatchlist', () => {
  it('주어진 순서대로 sortOrder를 다시 매긴다', () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: 'MSFT', market: 'US' })
    const c = addToWatchlist(db, { symbol: 'NVDA', market: 'US' })

    reorderWatchlist(db, [c.id, a.id, b.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['NVDA', 'AAPL', 'MSFT'])
  })

  it('목록에 없는 id가 섞여 있어도 나머지 순서를 적용한다', () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: 'MSFT', market: 'US' })

    reorderWatchlist(db, [999, b.id, a.id])

    expect(listWatchlist(db).map((e) => e.symbol)).toEqual(['MSFT', 'AAPL'])
  })
})
```

- [ ] **Step 3: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/db/watchlist.test.ts`
Expected: FAIL — `Failed to resolve import "./watchlist"`

- [ ] **Step 4: 리포지토리를 구현한다**

`src/db/watchlist.ts`:

```ts
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Market } from '../lib/types'
import type { Db } from './client'
import { symbolMaster, watchlist } from './schema'

export type WatchlistRow = {
  id: number
  symbol: string
  market: Market
  sortOrder: number
  createdAt: string
}

export type WatchlistEntry = WatchlistRow & { name: string }

export function listWatchlist(db: Db): WatchlistEntry[] {
  const rows = db
    .select({
      id: watchlist.id,
      symbol: watchlist.symbol,
      market: watchlist.market,
      sortOrder: watchlist.sortOrder,
      createdAt: watchlist.createdAt,
      name: symbolMaster.name,
    })
    .from(watchlist)
    .leftJoin(
      symbolMaster,
      and(eq(watchlist.symbol, symbolMaster.symbol), eq(watchlist.market, symbolMaster.market)),
    )
    .orderBy(asc(watchlist.sortOrder), asc(watchlist.id))
    .all()

  return rows.map((row) => ({ ...row, name: row.name ?? row.symbol }))
}

export function addToWatchlist(db: Db, input: { symbol: string; market: Market }): WatchlistRow {
  const existing = db
    .select()
    .from(watchlist)
    .where(and(eq(watchlist.symbol, input.symbol), eq(watchlist.market, input.market)))
    .get()

  if (existing !== undefined) return existing

  const max = db
    .select({ value: sql<number>`coalesce(max(${watchlist.sortOrder}), -1)` })
    .from(watchlist)
    .get()

  const [inserted] = db
    .insert(watchlist)
    .values({
      symbol: input.symbol,
      market: input.market,
      sortOrder: (max?.value ?? -1) + 1,
      createdAt: new Date().toISOString(),
    })
    .returning()
    .all()

  if (inserted === undefined) {
    throw new Error('관심종목을 저장하지 못했습니다.')
  }
  return inserted
}

export function removeFromWatchlist(db: Db, id: number): boolean {
  const deleted = db.delete(watchlist).where(eq(watchlist.id, id)).returning({ id: watchlist.id }).all()
  return deleted.length > 0
}

export function reorderWatchlist(db: Db, orderedIds: readonly number[]): void {
  db.transaction((tx) => {
    orderedIds.forEach((id, index) => {
      tx.update(watchlist).set({ sortOrder: index }).where(eq(watchlist.id, id)).run()
    })
  })
}
```

- [ ] **Step 5: 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 62 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 6: 커밋한다**

```bash
git add -A
git commit -m "feat: add SQLite schema and watchlist repository" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: 종목 마스터 리포지토리와 검색

**Files:**
- Create: `src/db/symbol-master.ts`
- Test: `src/db/symbol-master.test.ts`

**Interfaces:**
- Consumes: `Db` (`src/db/client.ts`), `symbolMaster` (`src/db/schema.ts`), `Market`
- Produces:
  - `SymbolRecord = { symbol: string; market: Market; name: string; nameEn: string | null }`
  - `upsertSymbols(db: Db, records: readonly SymbolRecord[]): void`
  - `searchSymbols(db: Db, query: string, limit?: number): SymbolRecord[]`
  - `lookupName(db: Db, symbol: string, market: Market): string | undefined`

검색은 외부 API를 부르지 않고 이 테이블만 조회한다. 정확히 일치하는 심볼 → 심볼 접두사 일치 → 이름 부분 일치 순으로 정렬한다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

`src/db/symbol-master.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from './client'
import { lookupName, searchSymbols, upsertSymbols } from './symbol-master'

let db: Db

const SEED = [
  { symbol: '005930', market: 'KR' as const, name: '삼성전자', nameEn: 'Samsung Electronics' },
  { symbol: '005935', market: 'KR' as const, name: '삼성전자우', nameEn: 'Samsung Electronics Pref' },
  { symbol: '000660', market: 'KR' as const, name: 'SK하이닉스', nameEn: 'SK hynix' },
  { symbol: 'AAPL', market: 'US' as const, name: 'Apple Inc', nameEn: null },
  { symbol: 'AA', market: 'US' as const, name: 'Alcoa Corp', nameEn: null },
]

beforeEach(() => {
  db = createDb(':memory:')
  upsertSymbols(db, SEED)
})

describe('upsertSymbols', () => {
  it('같은 (symbol, market)을 다시 넣으면 이름을 갱신한다', () => {
    upsertSymbols(db, [{ symbol: 'AAPL', market: 'US', name: 'Apple Incorporated', nameEn: null }])

    expect(lookupName(db, 'AAPL', 'US')).toBe('Apple Incorporated')
  })

  it('빈 배열이면 아무 일도 하지 않는다', () => {
    upsertSymbols(db, [])

    expect(lookupName(db, 'AAPL', 'US')).toBe('Apple Inc')
  })
})

describe('lookupName', () => {
  it('등록된 종목의 이름을 돌려준다', () => {
    expect(lookupName(db, '005930', 'KR')).toBe('삼성전자')
  })

  it('없으면 undefined를 돌려준다', () => {
    expect(lookupName(db, 'NOPE', 'US')).toBeUndefined()
  })

  it('시장이 다르면 찾지 못한다', () => {
    expect(lookupName(db, '005930', 'US')).toBeUndefined()
  })
})

describe('searchSymbols', () => {
  it('한글 이름 부분 일치로 찾는다', () => {
    const results = searchSymbols(db, '삼성')

    expect(results.map((r) => r.symbol).sort()).toEqual(['005930', '005935'])
  })

  it('영문 이름 부분 일치로 찾는다', () => {
    const results = searchSymbols(db, 'hynix')

    expect(results[0]?.symbol).toBe('000660')
  })

  it('심볼 정확 일치를 가장 먼저 돌려준다', () => {
    const results = searchSymbols(db, 'AA')

    expect(results[0]?.symbol).toBe('AA')
    expect(results.map((r) => r.symbol)).toContain('AAPL')
  })

  it('소문자로 입력해도 심볼을 찾는다', () => {
    const results = searchSymbols(db, 'aapl')

    expect(results[0]?.symbol).toBe('AAPL')
  })

  it('빈 문자열이면 빈 배열을 돌려준다', () => {
    expect(searchSymbols(db, '   ')).toEqual([])
  })

  it('limit만큼만 돌려준다', () => {
    expect(searchSymbols(db, '삼성', 1)).toHaveLength(1)
  })

  it('일치하는 게 없으면 빈 배열이다', () => {
    expect(searchSymbols(db, 'zzzzz')).toEqual([])
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/db/symbol-master.test.ts`
Expected: FAIL — `Failed to resolve import "./symbol-master"`

- [ ] **Step 3: 리포지토리를 구현한다**

`src/db/symbol-master.ts`:

```ts
import { and, asc, eq, like, or, sql } from 'drizzle-orm'
import type { Market } from '../lib/types'
import type { Db } from './client'
import { symbolMaster } from './schema'

export type SymbolRecord = {
  symbol: string
  market: Market
  name: string
  nameEn: string | null
}

const DEFAULT_LIMIT = 20

export function upsertSymbols(db: Db, records: readonly SymbolRecord[]): void {
  if (records.length === 0) return

  db.transaction((tx) => {
    for (const record of records) {
      tx.insert(symbolMaster)
        .values(record)
        .onConflictDoUpdate({
          target: [symbolMaster.symbol, symbolMaster.market],
          set: { name: record.name, nameEn: record.nameEn },
        })
        .run()
    }
  })
}

export function lookupName(db: Db, symbol: string, market: Market): string | undefined {
  const row = db
    .select({ name: symbolMaster.name })
    .from(symbolMaster)
    .where(and(eq(symbolMaster.symbol, symbol), eq(symbolMaster.market, market)))
    .get()

  return row?.name
}

export function searchSymbols(db: Db, query: string, limit: number = DEFAULT_LIMIT): SymbolRecord[] {
  const trimmed = query.trim()
  if (trimmed === '') return []

  const upper = trimmed.toUpperCase()
  const prefix = `${upper}%`
  const contains = `%${trimmed}%`

  return db
    .select()
    .from(symbolMaster)
    .where(
      or(
        eq(symbolMaster.symbol, upper),
        like(symbolMaster.symbol, prefix),
        like(symbolMaster.name, contains),
        like(symbolMaster.nameEn, contains),
      ),
    )
    .orderBy(
      sql`case
            when ${symbolMaster.symbol} = ${upper} then 0
            when ${symbolMaster.symbol} like ${prefix} then 1
            else 2
          end`,
      asc(symbolMaster.name),
    )
    .limit(limit)
    .all()
}
```

SQLite의 `LIKE`는 ASCII 문자에 대해 기본적으로 대소문자를 구분하지 않으므로 `hynix`로도 `SK hynix`를 찾는다.

- [ ] **Step 4: 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 74 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 5: 커밋한다**

```bash
git add -A
git commit -m "feat: add symbol master repository with local search" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: 서비스 조립과 시세 API

**Files:**
- Create: `src/lib/env.ts`, `src/server/container.ts`
- Create: `src/app/api/quotes/handler.ts`, `src/app/api/quotes/route.ts`
- Test: `src/app/api/quotes/handler.test.ts`

**Interfaces:**
- Consumes: `createQuoteService`, `QuoteService`, `QuoteRequest` (`src/services/quote-service.ts`), `createTtlCache`, `createFinnhubProvider`, `createKrxDailyProvider`, `getDb`, `lookupName`, `inferMarket`, `normalizeSymbol`, `symbolKey`
- Produces:
  - `requireEnv(name: string): string`
  - `getQuoteService(): QuoteService`
  - `parseSymbolsParam(raw: string | null): { ok: true; requests: QuoteRequest[] } | { ok: false; error: string }`
  - `handleQuotesRequest(request: Request, service: QuoteService): Promise<Response>`
  - `GET` route handler at `/api/quotes`

응답 형태는 `{ "results": QuoteResult[] }`다. 하나라도 `rate-limited`가 있으면 `X-Poll-Interval-Ms: 60000` 헤더를 붙여 클라이언트가 폴링 간격을 늘리도록 알린다.

Route Handler는 표준 `Response`를 돌려준다. `next/server`를 쓰지 않으므로 테스트에서 Next 런타임 없이 핸들러를 직접 호출할 수 있다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

`src/app/api/quotes/handler.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { Quote, QuoteResult } from '../../../lib/types'
import type { QuoteService } from '../../../services/quote-service'
import { handleQuotesRequest, parseSymbolsParam } from './handler'

function quote(symbol: string): Quote {
  return {
    symbol,
    market: 'US',
    name: symbol,
    price: 1,
    change: 0,
    changePercent: 0,
    currency: 'USD',
    asOf: '2026-08-31T00:00:00.000Z',
    freshness: 'realtime',
    stale: false,
  }
}

function serviceReturning(results: QuoteResult[]): QuoteService {
  return { getQuotes: async () => results }
}

describe('parseSymbolsParam', () => {
  it('쉼표로 나누고 시장을 판정한다', () => {
    const parsed = parseSymbolsParam('AAPL,005930')

    expect(parsed).toEqual({
      ok: true,
      requests: [
        { symbol: 'AAPL', market: 'US' },
        { symbol: '005930', market: 'KR' },
      ],
    })
  })

  it('소문자와 공백을 정규화한다', () => {
    const parsed = parseSymbolsParam(' aapl , msft ')

    expect(parsed.ok && parsed.requests.map((r) => r.symbol)).toEqual(['AAPL', 'MSFT'])
  })

  it('중복 심볼을 제거한다', () => {
    const parsed = parseSymbolsParam('AAPL,AAPL')

    expect(parsed.ok && parsed.requests).toHaveLength(1)
  })

  it('빈 항목은 건너뛴다', () => {
    const parsed = parseSymbolsParam('AAPL,,MSFT')

    expect(parsed.ok && parsed.requests).toHaveLength(2)
  })

  it('파라미터가 없으면 오류다', () => {
    expect(parseSymbolsParam(null)).toEqual({ ok: false, error: 'symbols 파라미터가 필요합니다.' })
  })

  it('허용되지 않는 문자가 있으면 오류다', () => {
    const parsed = parseSymbolsParam('AAPL,<script>')

    expect(parsed.ok).toBe(false)
  })

  it('심볼이 50개를 넘으면 오류다', () => {
    const many = Array.from({ length: 51 }, (_, i) => `SYM${i}`).join(',')

    expect(parseSymbolsParam(many).ok).toBe(false)
  })
})

describe('handleQuotesRequest', () => {
  it('정상 요청에 200과 results를 돌려준다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [{ ok: true, quote: quote('AAPL') }] })
  })

  it('잘못된 파라미터에 400을 돌려준다', async () => {
    const service = serviceReturning([])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes'), service)

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('symbols 파라미터가 필요합니다.')
  })

  it('빈 symbols는 200과 빈 결과다', async () => {
    const service = serviceReturning([])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols='), service)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ results: [] })
  })

  it('캐시하지 않도록 헤더를 붙인다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('rate-limited 결과가 있으면 폴링 간격을 늘리라고 알린다', async () => {
    const service = serviceReturning([{ ok: false, symbol: 'AAPL', market: 'US', reason: 'rate-limited' }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBe('60000')
  })

  it('rate-limited가 없으면 폴링 헤더를 붙이지 않는다', async () => {
    const service = serviceReturning([{ ok: true, quote: quote('AAPL') }])
    const response = await handleQuotesRequest(new Request('http://localhost/api/quotes?symbols=AAPL'), service)

    expect(response.headers.get('X-Poll-Interval-Ms')).toBeNull()
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/app/api/quotes/handler.test.ts`
Expected: FAIL — `Failed to resolve import "./handler"`

- [ ] **Step 3: 핸들러를 구현한다**

`src/app/api/quotes/handler.ts`:

```ts
import { inferMarket, normalizeSymbol, symbolKey } from '../../../lib/symbols'
import type { QuoteRequest, QuoteService } from '../../../services/quote-service'

const MAX_SYMBOLS = 50
const ALLOWED_SYMBOL = /^[A-Z0-9.-]{1,12}$/
/** rate-limited가 섞이면 클라이언트에 이 간격으로 폴링을 늦추라고 알린다. */
const BACKOFF_POLL_INTERVAL_MS = 60_000

export type ParseSymbolsResult =
  | { ok: true; requests: QuoteRequest[] }
  | { ok: false; error: string }

export function parseSymbolsParam(raw: string | null): ParseSymbolsResult {
  if (raw === null) {
    return { ok: false, error: 'symbols 파라미터가 필요합니다.' }
  }

  const symbols = raw
    .split(',')
    .map(normalizeSymbol)
    .filter((symbol) => symbol !== '')

  if (symbols.length > MAX_SYMBOLS) {
    return { ok: false, error: `심볼은 최대 ${MAX_SYMBOLS}개까지 조회할 수 있습니다.` }
  }

  const invalid = symbols.find((symbol) => !ALLOWED_SYMBOL.test(symbol))
  if (invalid !== undefined) {
    return { ok: false, error: `허용되지 않는 심볼 형식입니다: ${invalid}` }
  }

  const seen = new Set<string>()
  const requests: QuoteRequest[] = []
  for (const symbol of symbols) {
    const market = inferMarket(symbol)
    const key = symbolKey(symbol, market)
    if (seen.has(key)) continue
    seen.add(key)
    requests.push({ symbol, market })
  }

  return { ok: true, requests }
}

export async function handleQuotesRequest(request: Request, service: QuoteService): Promise<Response> {
  const parsed = parseSymbolsParam(new URL(request.url).searchParams.get('symbols'))

  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 })
  }

  const results = await service.getQuotes(parsed.requests)

  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (results.some((result) => !result.ok && result.reason === 'rate-limited')) {
    headers.set('X-Poll-Interval-Ms', String(BACKOFF_POLL_INTERVAL_MS))
  }

  return Response.json({ results }, { headers })
}
```

- [ ] **Step 4: 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/app/api/quotes/handler.test.ts`
Expected: PASS — 13 tests passed

- [ ] **Step 5: 환경변수 헬퍼와 컨테이너를 작성한다**

`src/lib/env.ts`:

```ts
export function requireEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`환경변수 ${name}가 설정되지 않았습니다. .env.example을 참고해 .env.local을 채우세요.`)
  }
  return value
}
```

`src/server/container.ts`:

```ts
import { getDb } from '../db/client'
import { lookupName } from '../db/symbol-master'
import { createTtlCache } from '../lib/cache'
import { requireEnv } from '../lib/env'
import type { Quote } from '../lib/types'
import { createFinnhubProvider } from '../providers/finnhub/index'
import { createKrxDailyProvider } from '../providers/krx/index'
import { createQuoteService, type QuoteService } from '../services/quote-service'

/** 클라이언트 폴링 주기와 맞춘다. 동시 사용자가 늘어도 외부 호출은 15초당 1회다. */
const US_TTL_MS = 15_000
/** 전일 종가는 장중에 바뀌지 않는다. */
const KR_TTL_MS = 6 * 60 * 60 * 1000

let service: QuoteService | undefined

export function getQuoteService(): QuoteService {
  if (service === undefined) {
    const db = getDb()
    service = createQuoteService({
      providers: {
        US: createFinnhubProvider({ apiKey: requireEnv('FINNHUB_API_KEY') }),
        KR: createKrxDailyProvider({ serviceKey: requireEnv('DATA_GO_KR_SERVICE_KEY') }),
      },
      cache: createTtlCache<Quote>(),
      ttlMs: { US: US_TTL_MS, KR: KR_TTL_MS },
      lookupName: (symbol, market) => lookupName(db, symbol, market),
    })
  }
  return service
}
```

`src/app/api/quotes/route.ts`:

```ts
import { getQuoteService } from '../../../server/container'
import { handleQuotesRequest } from './handler'

export const dynamic = 'force-dynamic'

export function GET(request: Request): Promise<Response> {
  return handleQuotesRequest(request, getQuoteService())
}
```

- [ ] **Step 6: 전체 테스트와 빌드를 확인한다**

Run: `npm test`
Expected: PASS — 87 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

Run: `npm run build`
Expected: 빌드 성공. `/api/quotes`가 라우트 목록에 나타난다.

- [ ] **Step 7: 커밋한다**

```bash
git add -A
git commit -m "feat: add /api/quotes route handler and service container" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 9: 관심종목·검색 API

**Files:**
- Create: `src/app/api/watchlist/handlers.ts`
- Create: `src/app/api/watchlist/route.ts`, `src/app/api/watchlist/[id]/route.ts`, `src/app/api/watchlist/reorder/route.ts`
- Create: `src/app/api/symbols/search/route.ts`
- Test: `src/app/api/watchlist/handlers.test.ts`

**Interfaces:**
- Consumes: `Db`, `listWatchlist`, `addToWatchlist`, `removeFromWatchlist`, `reorderWatchlist`, `searchSymbols`, `inferMarket`, `normalizeSymbol`
- Produces:
  - `handleListWatchlist(db: Db): Response`
  - `handleAddWatchlist(request: Request, db: Db): Promise<Response>`
  - `handleRemoveWatchlist(id: string, db: Db): Response`
  - `handleReorderWatchlist(request: Request, db: Db): Promise<Response>`
  - `handleSearchSymbols(request: Request, db: Db): Response`
  - REST 엔드포인트: `GET/POST /api/watchlist`, `DELETE /api/watchlist/:id`, `PATCH /api/watchlist/reorder`, `GET /api/symbols/search?q=`

Next 16에서는 동적 세그먼트의 `params`가 Promise다. `route.ts`에서 `await context.params`로 풀어 순수 핸들러에 문자열로 넘긴다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

`src/app/api/watchlist/handlers.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '../../../db/client'
import { upsertSymbols } from '../../../db/symbol-master'
import { addToWatchlist } from '../../../db/watchlist'
import {
  handleAddWatchlist,
  handleListWatchlist,
  handleRemoveWatchlist,
  handleReorderWatchlist,
  handleSearchSymbols,
} from './handlers'

let db: Db

beforeEach(() => {
  db = createDb(':memory:')
  upsertSymbols(db, [
    { symbol: '005930', market: 'KR', name: '삼성전자', nameEn: 'Samsung Electronics' },
    { symbol: 'AAPL', market: 'US', name: 'Apple Inc', nameEn: null },
  ])
})

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('handleListWatchlist', () => {
  it('빈 목록을 돌려준다', async () => {
    const response = handleListWatchlist(db)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ entries: [] })
  })

  it('등록된 종목을 이름과 함께 돌려준다', async () => {
    addToWatchlist(db, { symbol: '005930', market: 'KR' })

    const body = await handleListWatchlist(db).json()

    expect(body.entries[0]).toMatchObject({ symbol: '005930', market: 'KR', name: '삼성전자' })
  })
})

describe('handleAddWatchlist', () => {
  it('심볼로 시장을 판정해 추가한다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: '005930' }), db)

    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ entry: { symbol: '005930', market: 'KR' } })
  })

  it('소문자 심볼을 정규화한다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'aapl' }), db)

    expect(await response.json()).toMatchObject({ entry: { symbol: 'AAPL', market: 'US' } })
  })

  it('symbol이 없으면 400이다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', {}), db)

    expect(response.status).toBe(400)
  })

  it('허용되지 않는 심볼 형식이면 400이다', async () => {
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'a b c' }), db)

    expect(response.status).toBe(400)
  })

  it('JSON이 아니면 400이다', async () => {
    const request = new Request('http://localhost/api/watchlist', { method: 'POST', body: 'not json' })
    const response = await handleAddWatchlist(request, db)

    expect(response.status).toBe(400)
  })

  it('이미 있는 종목이면 200으로 기존 항목을 돌려준다', async () => {
    await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'AAPL' }), db)
    const response = await handleAddWatchlist(jsonRequest('http://localhost/api/watchlist', 'POST', { symbol: 'AAPL' }), db)

    expect(response.status).toBe(200)
  })
})

describe('handleRemoveWatchlist', () => {
  it('존재하는 항목을 지우면 204다', () => {
    const entry = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })

    expect(handleRemoveWatchlist(String(entry.id), db).status).toBe(204)
  })

  it('없는 id면 404다', () => {
    expect(handleRemoveWatchlist('999', db).status).toBe(404)
  })

  it('숫자가 아닌 id면 400이다', () => {
    expect(handleRemoveWatchlist('abc', db).status).toBe(400)
  })
})

describe('handleReorderWatchlist', () => {
  it('순서를 바꾸고 204를 돌려준다', async () => {
    const a = addToWatchlist(db, { symbol: 'AAPL', market: 'US' })
    const b = addToWatchlist(db, { symbol: '005930', market: 'KR' })

    const response = await handleReorderWatchlist(
      jsonRequest('http://localhost/api/watchlist/reorder', 'PATCH', { ids: [b.id, a.id] }),
      db,
    )

    expect(response.status).toBe(204)
    const body = await handleListWatchlist(db).json()
    expect(body.entries.map((e: { symbol: string }) => e.symbol)).toEqual(['005930', 'AAPL'])
  })

  it('ids가 숫자 배열이 아니면 400이다', async () => {
    const response = await handleReorderWatchlist(
      jsonRequest('http://localhost/api/watchlist/reorder', 'PATCH', { ids: ['a'] }),
      db,
    )

    expect(response.status).toBe(400)
  })
})

describe('handleSearchSymbols', () => {
  it('q로 종목을 검색한다', async () => {
    const response = handleSearchSymbols(new Request('http://localhost/api/symbols/search?q=삼성'), db)

    expect(response.status).toBe(200)
    expect((await response.json()).results[0]).toMatchObject({ symbol: '005930', name: '삼성전자' })
  })

  it('q가 없으면 빈 결과다', async () => {
    const response = handleSearchSymbols(new Request('http://localhost/api/symbols/search'), db)

    expect(await response.json()).toEqual({ results: [] })
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/app/api/watchlist/handlers.test.ts`
Expected: FAIL — `Failed to resolve import "./handlers"`

- [ ] **Step 3: 핸들러를 구현한다**

`src/app/api/watchlist/handlers.ts`:

```ts
import type { Db } from '../../../db/client'
import { searchSymbols } from '../../../db/symbol-master'
import {
  addToWatchlist,
  listWatchlist,
  removeFromWatchlist,
  reorderWatchlist,
} from '../../../db/watchlist'
import { inferMarket, normalizeSymbol } from '../../../lib/symbols'

const ALLOWED_SYMBOL = /^[A-Z0-9.-]{1,12}$/

async function readJson(request: Request): Promise<unknown | undefined> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

export function handleListWatchlist(db: Db): Response {
  return Response.json({ entries: listWatchlist(db) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function handleAddWatchlist(request: Request, db: Db): Promise<Response> {
  const body = await readJson(request)
  const raw = (body as { symbol?: unknown } | undefined)?.symbol

  if (typeof raw !== 'string') {
    return Response.json({ error: 'symbol 필드가 필요합니다.' }, { status: 400 })
  }

  const symbol = normalizeSymbol(raw)
  if (!ALLOWED_SYMBOL.test(symbol)) {
    return Response.json({ error: `허용되지 않는 심볼 형식입니다: ${raw}` }, { status: 400 })
  }

  const market = inferMarket(symbol)
  const before = listWatchlist(db).length
  const entry = addToWatchlist(db, { symbol, market })
  const created = listWatchlist(db).length > before

  return Response.json({ entry }, { status: created ? 201 : 200 })
}

export function handleRemoveWatchlist(rawId: string, db: Db): Response {
  const id = Number(rawId)
  if (!Number.isInteger(id)) {
    return Response.json({ error: 'id는 정수여야 합니다.' }, { status: 400 })
  }

  if (!removeFromWatchlist(db, id)) {
    return Response.json({ error: '해당 항목이 없습니다.' }, { status: 404 })
  }

  return new Response(null, { status: 204 })
}

export async function handleReorderWatchlist(request: Request, db: Db): Promise<Response> {
  const body = await readJson(request)
  const ids = (body as { ids?: unknown } | undefined)?.ids

  if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) {
    return Response.json({ error: 'ids는 정수 배열이어야 합니다.' }, { status: 400 })
  }

  reorderWatchlist(db, ids as number[])
  return new Response(null, { status: 204 })
}

export function handleSearchSymbols(request: Request, db: Db): Response {
  const query = new URL(request.url).searchParams.get('q') ?? ''
  return Response.json({ results: searchSymbols(db, query) })
}
```

- [ ] **Step 4: 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/app/api/watchlist/handlers.test.ts`
Expected: PASS — 15 tests passed

- [ ] **Step 5: Route 파일을 연결한다**

`src/app/api/watchlist/route.ts`:

```ts
import { getDb } from '../../../db/client'
import { handleAddWatchlist, handleListWatchlist } from './handlers'

export const dynamic = 'force-dynamic'

export function GET(): Response {
  return handleListWatchlist(getDb())
}

export function POST(request: Request): Promise<Response> {
  return handleAddWatchlist(request, getDb())
}
```

`src/app/api/watchlist/[id]/route.ts`:

```ts
import { getDb } from '../../../../db/client'
import { handleRemoveWatchlist } from '../handlers'

export const dynamic = 'force-dynamic'

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params
  return handleRemoveWatchlist(id, getDb())
}
```

`src/app/api/watchlist/reorder/route.ts`:

```ts
import { getDb } from '../../../../db/client'
import { handleReorderWatchlist } from '../handlers'

export const dynamic = 'force-dynamic'

export function PATCH(request: Request): Promise<Response> {
  return handleReorderWatchlist(request, getDb())
}
```

`src/app/api/symbols/search/route.ts`:

```ts
import { getDb } from '../../../../db/client'
import { handleSearchSymbols } from '../../watchlist/handlers'

export const dynamic = 'force-dynamic'

export function GET(request: Request): Response {
  return handleSearchSymbols(request, getDb())
}
```

- [ ] **Step 6: 전체 테스트와 빌드를 확인한다**

Run: `npm test`
Expected: PASS — 102 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

Run: `npm run build`
Expected: 빌드 성공. 라우트 목록에 `/api/watchlist`, `/api/watchlist/[id]`, `/api/watchlist/reorder`, `/api/symbols/search`가 보인다.

- [ ] **Step 7: 커밋한다**

```bash
git add -A
git commit -m "feat: add watchlist CRUD and symbol search API routes" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 10: 종목 마스터 적재 스크립트

**Files:**
- Create: `scripts/sync-symbol-master.ts`
- Create: `src/db/sync-sources.ts`
- Test: `src/db/sync-sources.test.ts`

**Interfaces:**
- Consumes: `SymbolRecord`, `upsertSymbols` (`src/db/symbol-master.ts`), `createDb`
- Produces:
  - `KrxListedItem`, `FinnhubSymbol` 타입
  - `normalizeKrxListedItems(raw: unknown): SymbolRecord[]`
  - `normalizeFinnhubSymbols(raw: unknown): SymbolRecord[]`
  - `fetchKrxSymbols(options: { serviceKey: string; fetchFn?: typeof fetch }): Promise<SymbolRecord[]>`
  - `fetchUsSymbols(options: { apiKey: string; fetchFn?: typeof fetch }): Promise<SymbolRecord[]>`
  - 실행 스크립트 `npm run sync:symbols`

국내는 공공데이터포털 **금융위원회_KRX상장종목정보**(`getItemInfo`), 미국은 **Finnhub `/stock/symbol?exchange=US`**를 쓴다. 주 1회 수동 실행이므로 스케줄러를 두지 않는다.

순수 정규화 함수만 테스트하고, 네트워크를 타는 `fetch*` 함수는 수동 실행으로 검증한다.

- [ ] **Step 1: 실패하는 테스트를 작성한다**

`src/db/sync-sources.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { normalizeFinnhubSymbols, normalizeKrxListedItems } from './sync-sources'

describe('normalizeKrxListedItems', () => {
  it('상장종목 응답을 SymbolRecord로 바꾼다', () => {
    const raw = {
      response: {
        header: { resultCode: '00' },
        body: {
          totalCount: 2,
          items: {
            item: [
              { srtnCd: '005930', isinCd: 'KR7005930003', itmsNm: '삼성전자', corpNm: '삼성전자주식회사', mrktCtg: 'KOSPI' },
              { srtnCd: '000660', isinCd: 'KR7000660001', itmsNm: 'SK하이닉스', corpNm: '에스케이하이닉스', mrktCtg: 'KOSPI' },
            ],
          },
        },
      },
    }

    expect(normalizeKrxListedItems(raw)).toEqual([
      { symbol: '005930', market: 'KR', name: '삼성전자', nameEn: null },
      { symbol: '000660', market: 'KR', name: 'SK하이닉스', nameEn: null },
    ])
  })

  it('6자리 단축코드가 아닌 항목은 버린다', () => {
    const raw = {
      response: {
        header: { resultCode: '00' },
        body: { totalCount: 1, items: { item: [{ srtnCd: 'K12345678', itmsNm: '이상한종목', mrktCtg: 'KOSPI' }] } },
      },
    }

    expect(normalizeKrxListedItems(raw)).toEqual([])
  })

  it('결과가 없으면 빈 배열이다', () => {
    const raw = { response: { header: { resultCode: '00' }, body: { totalCount: 0, items: '' } } }

    expect(normalizeKrxListedItems(raw)).toEqual([])
  })
})

describe('normalizeFinnhubSymbols', () => {
  it('보통주만 남기고 SymbolRecord로 바꾼다', () => {
    const raw = [
      { symbol: 'AAPL', displaySymbol: 'AAPL', description: 'APPLE INC', type: 'Common Stock' },
      { symbol: 'SPY', displaySymbol: 'SPY', description: 'SPDR S&P 500 ETF', type: 'ETP' },
      { symbol: 'MSFT', displaySymbol: 'MSFT', description: 'MICROSOFT CORP', type: 'Common Stock' },
    ]

    expect(normalizeFinnhubSymbols(raw)).toEqual([
      { symbol: 'AAPL', market: 'US', name: 'APPLE INC', nameEn: 'APPLE INC' },
      { symbol: 'MSFT', market: 'US', name: 'MICROSOFT CORP', nameEn: 'MICROSOFT CORP' },
    ])
  })

  it('설명이 비어 있으면 심볼을 이름으로 쓴다', () => {
    const raw = [{ symbol: 'ZZZZ', displaySymbol: 'ZZZZ', description: '', type: 'Common Stock' }]

    expect(normalizeFinnhubSymbols(raw)[0]?.name).toBe('ZZZZ')
  })

  it('배열이 아니면 빈 배열이다', () => {
    expect(normalizeFinnhubSymbols({ error: 'nope' })).toEqual([])
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/db/sync-sources.test.ts`
Expected: FAIL — `Failed to resolve import "./sync-sources"`

- [ ] **Step 3: 소스 모듈을 구현한다**

`src/db/sync-sources.ts`:

```ts
import type { SymbolRecord } from './symbol-master'

const KRX_LISTED_URL =
  'https://apis.data.go.kr/1160100/service/GetKrxListedInfoService/getItemInfo'
const FINNHUB_SYMBOL_URL = 'https://finnhub.io/api/v1/stock/symbol'
const KRX_PAGE_SIZE = 1000
const KR_SHORT_CODE = /^\d{6}$/

export type KrxListedItem = {
  srtnCd?: string
  isinCd?: string
  itmsNm?: string
  corpNm?: string
  mrktCtg?: string
}

export type FinnhubSymbol = {
  symbol?: string
  displaySymbol?: string
  description?: string
  type?: string
}

function extractKrxItems(raw: unknown): KrxListedItem[] {
  const body = (raw as { response?: { body?: { items?: { item?: unknown } | '' } } })?.response?.body
  const items = body?.items
  if (items === undefined || items === '') return []
  const item = (items as { item?: unknown }).item
  if (item === undefined) return []
  return Array.isArray(item) ? (item as KrxListedItem[]) : [item as KrxListedItem]
}

export function normalizeKrxListedItems(raw: unknown): SymbolRecord[] {
  return extractKrxItems(raw)
    .filter((item) => typeof item.srtnCd === 'string' && KR_SHORT_CODE.test(item.srtnCd))
    .map((item) => ({
      symbol: item.srtnCd as string,
      market: 'KR' as const,
      name: item.itmsNm ?? (item.srtnCd as string),
      nameEn: null,
    }))
}

export function normalizeFinnhubSymbols(raw: unknown): SymbolRecord[] {
  if (!Array.isArray(raw)) return []

  return (raw as FinnhubSymbol[])
    .filter((entry) => entry.type === 'Common Stock' && typeof entry.symbol === 'string')
    .map((entry) => {
      const symbol = entry.symbol as string
      const description = entry.description !== undefined && entry.description !== '' ? entry.description : symbol
      return { symbol, market: 'US' as const, name: description, nameEn: description }
    })
}

export async function fetchKrxSymbols(options: {
  serviceKey: string
  fetchFn?: typeof fetch
}): Promise<SymbolRecord[]> {
  const fetchFn = options.fetchFn ?? fetch
  const collected: SymbolRecord[] = []

  for (let pageNo = 1; ; pageNo += 1) {
    const params = new URLSearchParams({
      serviceKey: options.serviceKey,
      resultType: 'json',
      numOfRows: String(KRX_PAGE_SIZE),
      pageNo: String(pageNo),
    })

    const response = await fetchFn(`${KRX_LISTED_URL}?${params.toString()}`)
    if (!response.ok) {
      throw new Error(`KRX 상장종목 조회 실패: HTTP ${response.status}`)
    }

    const raw = await response.json()
    const page = normalizeKrxListedItems(raw)
    collected.push(...page)

    const totalCount =
      (raw as { response?: { body?: { totalCount?: number } } })?.response?.body?.totalCount ?? 0
    if (pageNo * KRX_PAGE_SIZE >= totalCount || page.length === 0) break
  }

  // 같은 종목이 여러 기준일자로 중복될 수 있으므로 심볼 기준으로 마지막 값만 남긴다.
  const unique = new Map(collected.map((record) => [record.symbol, record]))
  return [...unique.values()]
}

export async function fetchUsSymbols(options: {
  apiKey: string
  fetchFn?: typeof fetch
}): Promise<SymbolRecord[]> {
  const fetchFn = options.fetchFn ?? fetch
  const response = await fetchFn(`${FINNHUB_SYMBOL_URL}?${new URLSearchParams({ exchange: 'US' }).toString()}`, {
    headers: { 'X-Finnhub-Token': options.apiKey },
  })

  if (!response.ok) {
    throw new Error(`Finnhub 심볼 목록 조회 실패: HTTP ${response.status}`)
  }

  return normalizeFinnhubSymbols(await response.json())
}
```

- [ ] **Step 4: 실행 스크립트를 작성한다**

`scripts/sync-symbol-master.ts` — Node의 타입 스트리핑으로 직접 실행하므로 상대 경로만 쓴다:

```ts
import { createDb } from '../src/db/client.ts'
import { upsertSymbols } from '../src/db/symbol-master.ts'
import { fetchKrxSymbols, fetchUsSymbols } from '../src/db/sync-sources.ts'
import { requireEnv } from '../src/lib/env.ts'

async function main(): Promise<void> {
  const db = createDb(process.env.STOCK_DB_PATH ?? './data/stock.db')

  console.log('국내 상장종목을 내려받는 중...')
  const kr = await fetchKrxSymbols({ serviceKey: requireEnv('DATA_GO_KR_SERVICE_KEY') })
  upsertSymbols(db, kr)
  console.log(`국내 ${kr.length}건 저장`)

  console.log('미국 상장종목을 내려받는 중...')
  const us = await fetchUsSymbols({ apiKey: requireEnv('FINNHUB_API_KEY') })
  upsertSymbols(db, us)
  console.log(`미국 ${us.length}건 저장`)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
```

Node 22의 타입 스트리핑은 확장자를 해석하지 않으므로 import 경로에 `.ts`를 명시한다.

- [ ] **Step 5: 테스트가 통과하는지 확인한다**

Run: `npm test`
Expected: PASS — 108 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

- [ ] **Step 6: 스크립트를 실제로 실행해 본다**

이 단계는 **API 키가 있어야 한다.** `.env.local`에 두 키를 채운 뒤:

```bash
node --env-file=.env.local scripts/sync-symbol-master.ts
```

Expected: `국내 2000건 이상 저장`, `미국 5000건 이상 저장` 같은 로그. `data/stock.db`가 생성된다.

키가 없으면 이 단계를 건너뛰고, **키가 없어 검증하지 못했다고 보고한다.** 성공했다고 쓰지 않는다.

- [ ] **Step 7: 커밋한다**

```bash
git add -A
git commit -m "feat: add symbol master sync script for KRX and Finnhub" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 11: 관심종목 화면과 15초 폴링

**Files:**
- Create: `src/lib/format.ts`, `src/app/globals.css`, `src/app/providers.tsx`
- Create: `src/hooks/useWatchlist.ts`, `src/hooks/useQuotes.ts`
- Create: `src/components/FreshnessBadge.tsx`, `src/components/QuoteRow.tsx`, `src/components/WatchlistTable.tsx`
- Modify: `src/app/layout.tsx`, `src/app/page.tsx`
- Test: `src/lib/format.test.ts`

**Interfaces:**
- Consumes: `Quote`, `QuoteResult`, `Freshness` (`src/lib/types.ts`), `WatchlistEntry` (`src/db/watchlist.ts`), `/api/watchlist`, `/api/quotes`
- Produces:
  - `formatPrice(price: number, currency: 'USD' | 'KRW'): string`
  - `formatChange(change: number, currency: 'USD' | 'KRW'): string`
  - `formatChangePercent(percent: number): string`
  - `formatAsOf(iso: string): string`
  - `useWatchlist(): UseQueryResult<WatchlistEntry[]>`
  - `useQuotes(symbols: string[]): { results: QuoteResult[]; isPending: boolean; error: Error | null }`
  - `<FreshnessBadge freshness stale />`, `<QuoteRow entry result />`, `<WatchlistTable />`

- [ ] **Step 1: 포매터의 실패하는 테스트를 작성한다**

`src/lib/format.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { formatAsOf, formatChange, formatChangePercent, formatPrice } from './format'

describe('formatPrice', () => {
  it('원화는 소수점 없이 천 단위로 끊는다', () => {
    expect(formatPrice(71500, 'KRW')).toContain('71,500')
    expect(formatPrice(71500, 'KRW')).not.toContain('.')
  })

  it('달러는 소수점 두 자리까지 보여준다', () => {
    expect(formatPrice(261.74, 'USD')).toContain('261.74')
  })
})

describe('formatChange', () => {
  it('상승은 + 부호를 붙인다', () => {
    expect(formatChange(800, 'KRW').startsWith('+')).toBe(true)
  })

  it('하락은 - 부호를 붙인다', () => {
    expect(formatChange(-0.13, 'USD').startsWith('-')).toBe(true)
  })

  it('보합은 부호를 붙이지 않는다', () => {
    expect(formatChange(0, 'KRW').startsWith('+')).toBe(false)
  })
})

describe('formatChangePercent', () => {
  it('소수점 두 자리와 부호를 붙인다', () => {
    expect(formatChangePercent(1.13)).toBe('+1.13%')
    expect(formatChangePercent(-0.0497)).toBe('-0.05%')
    expect(formatChangePercent(0)).toBe('0.00%')
  })
})

describe('formatAsOf', () => {
  it('한국 시간대로 변환해 보여준다', () => {
    // 2026-08-28T06:30:00Z = 2026-08-28 15:30 KST
    const formatted = formatAsOf('2026-08-28T06:30:00.000Z')
    expect(formatted).toContain('15:30')
    expect(formatted).toContain('08')
    expect(formatted).toContain('28')
  })
})
```

- [ ] **Step 2: 테스트가 실패하는지 확인한다**

Run: `npx vitest run src/lib/format.test.ts`
Expected: FAIL — `Failed to resolve import "./format"`

- [ ] **Step 3: 포매터를 구현한다**

`src/lib/format.ts`:

```ts
type Currency = 'USD' | 'KRW'

const LOCALE: Record<Currency, string> = { KRW: 'ko-KR', USD: 'en-US' }
const FRACTION_DIGITS: Record<Currency, number> = { KRW: 0, USD: 2 }

export function formatPrice(price: number, currency: Currency): string {
  return new Intl.NumberFormat(LOCALE[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: FRACTION_DIGITS[currency],
    maximumFractionDigits: FRACTION_DIGITS[currency],
  }).format(price)
}

export function formatChange(change: number, currency: Currency): string {
  const sign = change > 0 ? '+' : ''
  const amount = new Intl.NumberFormat(LOCALE[currency], {
    minimumFractionDigits: FRACTION_DIGITS[currency],
    maximumFractionDigits: FRACTION_DIGITS[currency],
  }).format(change)
  return `${sign}${amount}`
}

export function formatChangePercent(percent: number): string {
  const sign = percent > 0 ? '+' : ''
  return `${sign}${percent.toFixed(2)}%`
}

export function formatAsOf(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}
```

- [ ] **Step 4: 포매터 테스트가 통과하는지 확인한다**

Run: `npx vitest run src/lib/format.test.ts`
Expected: PASS — 7 tests passed

- [ ] **Step 5: React Query Provider를 붙인다**

`src/app/providers.tsx`:

```tsx
'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  )

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
```

`src/app/globals.css`:

```css
:root {
  color-scheme: light dark;
  --border: #d8dce3;
  --muted: #6b7280;
  --up: #d92d20;
  --down: #1570ef;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  font-family: system-ui, -apple-system, 'Segoe UI', 'Malgun Gothic', sans-serif;
  font-size: 14px;
}

.page { max-width: 880px; margin: 0 auto; padding: 24px 16px 64px; }
.page h1 { font-size: 20px; margin: 0 0 16px; }

table { width: 100%; border-collapse: collapse; }
th, td { padding: 10px 8px; border-bottom: 1px solid var(--border); text-align: right; }
th:first-child, td:first-child, th:nth-child(2), td:nth-child(2) { text-align: left; }
th { font-weight: 600; color: var(--muted); font-size: 12px; }

.up { color: var(--up); }
.down { color: var(--down); }
.muted { color: var(--muted); font-size: 12px; }

.badge {
  display: inline-block;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
}

.row-dragging { opacity: 0.4; }
.drag-handle { cursor: grab; color: var(--muted); user-select: none; }

.search { position: relative; margin-bottom: 16px; }
.search input { width: 100%; padding: 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 14px; }
.search ul { position: absolute; z-index: 1; inset-inline: 0; margin: 4px 0 0; padding: 0; list-style: none; background: Canvas; border: 1px solid var(--border); border-radius: 6px; max-height: 280px; overflow-y: auto; }
.search li button { display: flex; justify-content: space-between; gap: 12px; width: 100%; padding: 8px 10px; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; }
.search li button:hover { background: rgba(127, 127, 127, 0.12); }

.icon-button { border: 0; background: none; cursor: pointer; color: var(--muted); font-size: 14px; }
```

`src/app/layout.tsx` (수정):

```tsx
import type { ReactNode } from 'react'
import './globals.css'
import { Providers } from './providers'

export const metadata = {
  title: '관심종목',
  description: '국내·미국 주식 시세 대시보드',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
```

- [ ] **Step 6: 데이터 훅을 작성한다**

`src/hooks/useWatchlist.ts`:

```ts
'use client'

import { useQuery } from '@tanstack/react-query'
import type { WatchlistEntry } from '../db/watchlist'

export const WATCHLIST_QUERY_KEY = ['watchlist'] as const

export function useWatchlist() {
  return useQuery<WatchlistEntry[]>({
    queryKey: WATCHLIST_QUERY_KEY,
    queryFn: async () => {
      const response = await fetch('/api/watchlist')
      if (!response.ok) throw new Error('관심종목을 불러오지 못했습니다.')
      const body = (await response.json()) as { entries: WatchlistEntry[] }
      return body.entries
    },
  })
}
```

`src/hooks/useQuotes.ts`:

```ts
'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { QuoteResult } from '../lib/types'

const DEFAULT_POLL_MS = 15_000

export function useQuotes(symbols: readonly string[]) {
  const [pollIntervalMs, setPollIntervalMs] = useState(DEFAULT_POLL_MS)

  const query = useQuery<QuoteResult[]>({
    queryKey: ['quotes', [...symbols].sort()],
    enabled: symbols.length > 0,
    refetchInterval: pollIntervalMs,
    queryFn: async () => {
      const params = new URLSearchParams({ symbols: symbols.join(',') })
      const response = await fetch(`/api/quotes?${params.toString()}`)

      // 서버가 레이트리밋을 만나면 폴링을 늦추라고 알려준다.
      const suggested = response.headers.get('X-Poll-Interval-Ms')
      setPollIntervalMs(suggested === null ? DEFAULT_POLL_MS : Number(suggested))

      if (!response.ok) throw new Error('시세를 불러오지 못했습니다.')
      const body = (await response.json()) as { results: QuoteResult[] }
      return body.results
    },
  })

  return {
    results: query.data ?? [],
    isPending: query.isPending,
    error: query.error,
  }
}
```

- [ ] **Step 7: 표시 컴포넌트를 작성한다**

`src/components/FreshnessBadge.tsx`:

```tsx
import type { Freshness } from '../lib/types'

const LABEL: Record<Freshness, string> = {
  realtime: '실시간',
  delayed: '지연',
  'previous-close': '전일 종가',
}

export function FreshnessBadge({ freshness, stale }: { freshness: Freshness; stale: boolean }) {
  return <span className="badge">{stale ? `${LABEL[freshness]} · 갱신 실패` : LABEL[freshness]}</span>
}
```

`src/components/QuoteRow.tsx`:

```tsx
import type { ReactNode } from 'react'
import { formatAsOf, formatChange, formatChangePercent, formatPrice } from '../lib/format'
import type { QuoteResult } from '../lib/types'
import { FreshnessBadge } from './FreshnessBadge'

const FAILURE_MESSAGE = {
  'not-found': '종목을 찾을 수 없습니다',
  'rate-limited': '호출 한도 초과',
  'upstream-error': '시세 조회 실패',
} as const

export function QuoteRow({
  symbol,
  fallbackName,
  result,
  actions,
}: {
  symbol: string
  fallbackName: string
  result: QuoteResult | undefined
  actions?: ReactNode
}) {
  if (result === undefined) {
    return (
      <>
        <td>{fallbackName}</td>
        <td className="muted">{symbol}</td>
        <td colSpan={3} className="muted">불러오는 중…</td>
        <td>{actions}</td>
      </>
    )
  }

  if (!result.ok) {
    return (
      <>
        <td>{fallbackName}</td>
        <td className="muted">{symbol}</td>
        <td colSpan={3} className="muted">{FAILURE_MESSAGE[result.reason]}</td>
        <td>{actions}</td>
      </>
    )
  }

  const { quote } = result
  const direction = quote.change > 0 ? 'up' : quote.change < 0 ? 'down' : ''

  return (
    <>
      <td>{quote.name}</td>
      <td className="muted">{quote.symbol}</td>
      <td>{formatPrice(quote.price, quote.currency)}</td>
      <td className={direction}>
        {formatChange(quote.change, quote.currency)} ({formatChangePercent(quote.changePercent)})
      </td>
      <td>
        <FreshnessBadge freshness={quote.freshness} stale={quote.stale} />
        <div className="muted">{formatAsOf(quote.asOf)}</div>
      </td>
      <td>{actions}</td>
    </>
  )
}
```

`src/components/WatchlistTable.tsx`:

```tsx
'use client'

import { useQuotes } from '../hooks/useQuotes'
import { useWatchlist } from '../hooks/useWatchlist'
import { QuoteRow } from './QuoteRow'

export function WatchlistTable() {
  const watchlist = useWatchlist()
  const entries = watchlist.data ?? []
  const { results, error } = useQuotes(entries.map((entry) => entry.symbol))

  const bySymbol = new Map(
    results.map((result) => [result.ok ? result.quote.symbol : result.symbol, result]),
  )

  if (watchlist.isPending) return <p className="muted">관심종목을 불러오는 중…</p>
  if (watchlist.error) return <p className="muted">관심종목을 불러오지 못했습니다.</p>
  if (entries.length === 0) return <p className="muted">위에서 종목을 검색해 추가하세요.</p>

  return (
    <>
      {error !== null && <p className="muted">시세 갱신에 실패했습니다. 마지막 값을 표시합니다.</p>}
      <table>
        <thead>
          <tr>
            <th>종목</th>
            <th>코드</th>
            <th>현재가</th>
            <th>전일 대비</th>
            <th>기준</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <QuoteRow symbol={entry.symbol} fallbackName={entry.name} result={bySymbol.get(entry.symbol)} />
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
```

`src/app/page.tsx` (수정):

```tsx
import { WatchlistTable } from '../components/WatchlistTable'

export default function Home() {
  return (
    <main className="page">
      <h1>관심종목</h1>
      <WatchlistTable />
    </main>
  )
}
```

- [ ] **Step 8: 테스트와 빌드를 확인한다**

Run: `npm test`
Expected: PASS — 115 tests passed

Run: `npm run typecheck`
Expected: 오류 없음

Run: `npm run build`
Expected: 빌드 성공

- [ ] **Step 9: 화면을 눈으로 확인한다**

이 단계는 **API 키와 Task 10의 종목 마스터 적재가 끝나야 한다.**

```bash
npm run dev
```

브라우저에서 `http://localhost:3000`을 연다.

기대 결과:
- 관심종목이 비어 있으므로 "위에서 종목을 검색해 추가하세요."가 보인다.
- 임시로 한 건 넣어 확인하려면 다음을 실행한 뒤 새로고침한다.
  ```bash
  curl -X POST http://localhost:3000/api/watchlist -H "content-type: application/json" -d "{\"symbol\":\"AAPL\"}"
  ```
- AAPL 행에 현재가·등락·"실시간" 배지가 뜨고, 15초마다 값이 갱신된다.
- 국내 종목(`005930`)을 넣으면 "전일 종가" 배지와 해당 영업일 날짜가 뜬다.

키가 없어 확인하지 못했다면 그렇게 보고한다. 확인한 척 쓰지 않는다.

- [ ] **Step 10: 커밋한다**

```bash
git add -A
git commit -m "feat: add watchlist table with 15s polling and freshness badges" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 12: 종목 검색·추가·삭제·정렬

**Files:**
- Create: `src/components/SymbolSearch.tsx`
- Create: `src/hooks/useWatchlistMutations.ts`
- Modify: `src/components/WatchlistTable.tsx`, `src/app/page.tsx`
- Test: 없음 (아래 Step 5의 수동 확인으로 검증한다)

**Interfaces:**
- Consumes: `WATCHLIST_QUERY_KEY`, `useWatchlist` (`src/hooks/useWatchlist.ts`), `SymbolRecord` (`src/db/symbol-master.ts`), `/api/symbols/search`, `/api/watchlist`
- Produces:
  - `useAddSymbol()`, `useRemoveEntry()`, `useReorderEntries()` — 각각 성공 시 `WATCHLIST_QUERY_KEY`를 무효화한다
  - `<SymbolSearch />`
  - `WatchlistTable`에 삭제 버튼과 드래그 정렬 추가

정렬은 외부 라이브러리 없이 HTML5 drag & drop으로 구현한다. 드롭 시 새 순서의 id 배열을 `PATCH /api/watchlist/reorder`로 보낸다.

- [ ] **Step 1: 뮤테이션 훅을 작성한다**

`src/hooks/useWatchlistMutations.ts`:

```ts
'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { WATCHLIST_QUERY_KEY } from './useWatchlist'

async function expectOk(response: Response, message: string): Promise<void> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? message)
  }
}

export function useAddSymbol() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (symbol: string) => {
      const response = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol }),
      })
      await expectOk(response, '종목을 추가하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}

export function useRemoveEntry() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: number) => {
      const response = await fetch(`/api/watchlist/${id}`, { method: 'DELETE' })
      await expectOk(response, '종목을 삭제하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}

export function useReorderEntries() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (ids: number[]) => {
      const response = await fetch('/api/watchlist/reorder', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      await expectOk(response, '순서를 저장하지 못했습니다.')
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
  })
}
```

- [ ] **Step 2: 검색 컴포넌트를 작성한다**

`src/components/SymbolSearch.tsx`:

```tsx
'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { SymbolRecord } from '../db/symbol-master'
import { useAddSymbol } from '../hooks/useWatchlistMutations'

const MIN_QUERY_LENGTH = 1

export function SymbolSearch() {
  const [query, setQuery] = useState('')
  const addSymbol = useAddSymbol()

  const search = useQuery<SymbolRecord[]>({
    queryKey: ['symbol-search', query],
    enabled: query.trim().length >= MIN_QUERY_LENGTH,
    queryFn: async () => {
      const params = new URLSearchParams({ q: query.trim() })
      const response = await fetch(`/api/symbols/search?${params.toString()}`)
      if (!response.ok) throw new Error('검색에 실패했습니다.')
      const body = (await response.json()) as { results: SymbolRecord[] }
      return body.results
    },
  })

  const results = search.data ?? []

  return (
    <div className="search">
      <input
        type="search"
        value={query}
        placeholder="종목명 또는 코드로 검색 (예: 삼성전자, AAPL)"
        onChange={(event) => setQuery(event.target.value)}
        aria-label="종목 검색"
      />

      {results.length > 0 && (
        <ul>
          {results.map((record) => (
            <li key={`${record.market}:${record.symbol}`}>
              <button
                type="button"
                onClick={() => {
                  addSymbol.mutate(record.symbol)
                  setQuery('')
                }}
              >
                <span>{record.name}</span>
                <span className="muted">
                  {record.symbol} · {record.market === 'KR' ? '국내' : '미국'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {addSymbol.error !== null && <p className="muted">{addSymbol.error.message}</p>}
    </div>
  )
}
```

- [ ] **Step 3: 표에 삭제와 드래그 정렬을 추가한다**

`src/components/WatchlistTable.tsx` (전체 교체):

```tsx
'use client'

import { useState } from 'react'
import type { WatchlistEntry } from '../db/watchlist'
import { useQuotes } from '../hooks/useQuotes'
import { useWatchlist } from '../hooks/useWatchlist'
import { useRemoveEntry, useReorderEntries } from '../hooks/useWatchlistMutations'
import { QuoteRow } from './QuoteRow'

function moveEntry(entries: WatchlistEntry[], fromId: number, toId: number): WatchlistEntry[] {
  const fromIndex = entries.findIndex((entry) => entry.id === fromId)
  const toIndex = entries.findIndex((entry) => entry.id === toId)
  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return entries

  const next = [...entries]
  const [moved] = next.splice(fromIndex, 1)
  if (moved === undefined) return entries
  next.splice(toIndex, 0, moved)
  return next
}

export function WatchlistTable() {
  const watchlist = useWatchlist()
  const removeEntry = useRemoveEntry()
  const reorderEntries = useReorderEntries()
  const [draggingId, setDraggingId] = useState<number | null>(null)

  const entries = watchlist.data ?? []
  const { results, error } = useQuotes(entries.map((entry) => entry.symbol))

  const bySymbol = new Map(
    results.map((result) => [result.ok ? result.quote.symbol : result.symbol, result]),
  )

  if (watchlist.isPending) return <p className="muted">관심종목을 불러오는 중…</p>
  if (watchlist.error) return <p className="muted">관심종목을 불러오지 못했습니다.</p>
  if (entries.length === 0) return <p className="muted">위에서 종목을 검색해 추가하세요.</p>

  return (
    <>
      {error !== null && <p className="muted">시세 갱신에 실패했습니다. 마지막 값을 표시합니다.</p>}
      <table>
        <thead>
          <tr>
            <th />
            <th>종목</th>
            <th>코드</th>
            <th>현재가</th>
            <th>전일 대비</th>
            <th>기준</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.id}
              className={draggingId === entry.id ? 'row-dragging' : undefined}
              draggable
              onDragStart={() => setDraggingId(entry.id)}
              onDragEnd={() => setDraggingId(null)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (draggingId === null) return
                const reordered = moveEntry(entries, draggingId, entry.id)
                setDraggingId(null)
                if (reordered !== entries) {
                  reorderEntries.mutate(reordered.map((item) => item.id))
                }
              }}
            >
              <td className="drag-handle" aria-hidden="true">⠿</td>
              <QuoteRow
                symbol={entry.symbol}
                fallbackName={entry.name}
                result={bySymbol.get(entry.symbol)}
                actions={
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`${entry.name} 삭제`}
                    onClick={() => removeEntry.mutate(entry.id)}
                  >
                    ✕
                  </button>
                }
              />
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
```

`src/app/page.tsx` (수정):

```tsx
import { SymbolSearch } from '../components/SymbolSearch'
import { WatchlistTable } from '../components/WatchlistTable'

export default function Home() {
  return (
    <main className="page">
      <h1>관심종목</h1>
      <SymbolSearch />
      <WatchlistTable />
    </main>
  )
}
```

- [ ] **Step 4: 테스트와 빌드를 확인한다**

Run: `npm test`
Expected: PASS — 115 tests passed (이 Task는 새 자동화 테스트를 추가하지 않는다)

Run: `npm run typecheck`
Expected: 오류 없음

Run: `npm run build`
Expected: 빌드 성공

- [ ] **Step 5: 화면에서 수동으로 확인한다**

**API 키와 Task 10의 종목 마스터 적재가 끝나야 한다.**

```bash
npm run dev
```

`http://localhost:3000`에서 순서대로 확인한다.

1. 검색창에 `삼성`을 입력한다 → 드롭다운에 "삼성전자 / 005930 · 국내"가 뜬다.
2. 클릭한다 → 표에 행이 추가되고 검색창이 비워진다. "전일 종가" 배지와 기준일이 보인다.
3. 검색창에 `AAPL`을 입력하고 추가한다 → "실시간" 배지와 현재가가 보이고, 15초 뒤 값이 갱신된다.
4. AAPL 행을 삼성전자 행 위로 드래그한다 → 순서가 바뀌고, 새로고침해도 유지된다.
5. ✕ 버튼을 누른다 → 행이 사라지고, 새로고침해도 유지된다.

각 항목의 실제 결과를 그대로 보고한다. 키가 없어 확인하지 못한 항목은 확인하지 못했다고 쓴다.

- [ ] **Step 6: 커밋한다**

```bash
git add -A
git commit -m "feat: add symbol search, delete and drag reordering" -m "Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## 1단계 완료 기준

- [ ] `npm test` 전부 통과 (115개)
- [ ] `npm run typecheck` 오류 없음
- [ ] `npm run build` 성공
- [ ] 관심종목 등록·삭제·정렬이 새로고침 후에도 유지된다
- [ ] 미국 종목이 15초마다 갱신되고 "실시간" 배지가 붙는다
- [ ] 국내 종목이 "전일 종가" 배지와 실제 기준일을 함께 보여준다
- [ ] Provider를 하나 강제로 실패시켜도 화면이 비지 않고 마지막 값이 남는다

## 1단계 범위 밖 (스펙 9절의 남은 항목)

- 미국 장 마감 시간대 표시 방식(마지막 종가 vs. 시간외) — Finnhub `/quote`에는 시간외 필드가 없다. 별도 엔드포인트가 필요하므로 2단계에서 다룬다.
- 한국투자증권 앱키 확보 시 `KisProvider` 추가 — `QuoteProvider` 인터페이스만 구현하고 `container.ts`의 `KR` 항목을 교체하면 된다. 서비스와 UI는 바뀌지 않는다.
- 차트·지표(2단계), 포트폴리오(3단계), 알림봇(4단계).
