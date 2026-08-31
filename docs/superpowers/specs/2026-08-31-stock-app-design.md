# 주식정보 앱 — 1단계 설계 (시세 파이프라인 + 관심종목)

작성일: 2026-08-31
프로젝트 경로: `D:\workspace\ok2020\stock`

## 1. 배경과 목표

국내(KOSPI/KOSDAQ)와 미국(나스닥/NYSE) 주식 시세를 한 화면에서 확인하는 웹 앱을 만든다.
최종적으로는 관심종목·포트폴리오·가격 알림·차트 지표 분석까지 다루지만, 이 문서는 그중
**1단계인 시세 파이프라인과 관심종목**만을 범위로 한다.

### 단계 분해

전체 기능은 아래 순서로 의존한다. 각 단계는 별도의 설계 → 계획 → 구현 사이클을 갖는다.

| 단계 | 내용 | 선행 의존 |
|---|---|---|
| **1 (이 문서)** | 종목 검색·등록, 현재가/등락률 조회, 폴링·캐시 | — |
| 2 | 일봉 수집·저장, 이동평균·RSI 등 지표 차트 | 1의 Provider·저장 계층 |
| 3 | 보유수량·평단 입력, 평가손익 계산 | 1의 시세 |
| 4 | 목표가 감시 스케줄러, 텔레그램/이메일 알림 | 1의 시세, 3의 보유 정보 |

1단계에서는 2~4단계를 구현하지 않되, 확장 지점(Provider 인터페이스, 저장 계층)만 열어둔다.

## 2. 확정된 제약과 결정

| 항목 | 결정 | 근거 |
|---|---|---|
| 실행 형태 | 웹 앱 (브라우저) | 사용자 선택 |
| 스택 | TypeScript + Next.js App Router 풀스택 | 프론트·백엔드 단일 프로젝트, API 키를 서버에 격리, 4단계 스케줄러까지 같은 코드베이스에서 확장 |
| 저장소 | SQLite (better-sqlite3 + Drizzle ORM) | 단일 사용자 개인 앱 규모에 충분, 별도 DB 서버 불필요 |
| 시세 신선도 | 준실시간 폴링 (수초~1분) | 사용자 선택. WebSocket 틱은 범위 밖 |
| 국내 시세 | **1단계는 전일 종가** | 한국투자증권 OpenAPI 앱키를 현재 발급받을 수 없음 |
| 인증 | 없음 (단일 사용자 가정) | 3단계에서 필요해질 때 도입 |

### 국내 시세에 대한 판단

국내 준실시간 시세의 정식 경로는 한국투자증권 OpenAPI(계좌 개설 후 앱키 발급, 모의투자 계좌로도 가능)가
사실상 유일하다. 현재 앱키를 확보할 수 없으므로 1단계는 공공데이터포털의 전일 종가로 시작한다.
네이버 금융 등의 크롤링은 약관 위반 소지와 구조 변경에 따른 파손 위험으로 채택하지 않는다.

이 제약을 감추지 않는 것이 설계의 핵심 원칙이다. 국내 종목은 UI에서 "전일 종가" 배지를 달고,
기준 시각을 함께 노출한다. 이후 앱키를 확보하면 `KisProvider`를 추가하는 것만으로 준실시간으로
승격되며, 서비스 계층과 UI 코드는 변경되지 않는다.

## 3. 데이터 소스

| 시장 | Provider | 제공 데이터 | 인증 | 한도 |
|---|---|---|---|---|
| 미국 | Finnhub `/quote` | 실시간 현재가·등락 | 무료 API 키 | 60 req/분 |
| 국내 | 공공데이터포털 금융위원회 주식시세정보 | 전일 종가·등락 | 무료 서비스 키 | 일 10,000건 |
| 국내 (향후) | 한국투자증권 OpenAPI | 준실시간 현재가 | 앱키 + 토큰 | 계정별 상이 |

무료 티어의 구체적 한도와 약관은 변동될 수 있으므로, 구현 착수 시점에 각 서비스의 현재 문서를
확인한 뒤 첫 Provider를 작성한다.

## 4. 아키텍처

```
브라우저 (React + TanStack Query, 15초 폴링)
      │  GET /api/quotes?symbols=AAPL,005930
      ▼
Next.js Route Handler          ← API 키는 이 경계를 넘지 않는다
      │
      ▼
QuoteService (캐시 조회 → Provider 라우팅 → 정규화 → 캐시 저장)
      ├── FinnhubProvider   (market: 'US')
      ├── KrxDailyProvider  (market: 'KR')
      └── [KisProvider]     ← 앱키 확보 시 추가되는 지점
      │
      ▼
SQLite: watchlist, symbol_master
```

### 모듈 경계

- **Provider**: 외부 API 하나를 감싼다. HTTP 호출, 인증, 응답 스키마, 레이트리밋 처리를 전부
  내부에 가둔다. 바깥으로는 `Quote`와 정의된 에러 타입만 내보낸다.
  인터페이스: `getQuotes(symbols: string[]): Promise<QuoteResult[]>`
- **QuoteService**: 심볼을 시장별로 분류해 해당 Provider로 라우팅하고, 캐시를 관리하며,
  부분 실패를 병합한다. 어떤 외부 API가 쓰이는지 알지 못한다.
- **Route Handler**: 요청 파싱, 검증, 직렬화만 담당한다. 비즈니스 로직을 두지 않는다.
- **UI 컴포넌트**: `Quote` 타입만 소비한다. 데이터 출처를 알지 못한다.

이 경계 덕분에 Provider 교체(전일 종가 → 준실시간)가 다른 계층에 파급되지 않으며,
외부 API 없이 서비스 로직 전체를 테스트할 수 있다.

## 5. 도메인 모델

```ts
type Market = 'US' | 'KR'

type Freshness = 'realtime' | 'delayed' | 'previous-close'

type Quote = {
  symbol: string          // 'AAPL' | '005930'
  market: Market
  name: string
  price: number
  change: number          // 전일 대비 금액
  changePercent: number
  currency: 'USD' | 'KRW'
  asOf: string            // 시세 기준 시각 (ISO 8601)
  freshness: Freshness
  stale: boolean          // 캐시 TTL이 만료됐으나 Provider 실패로 재사용된 값
}

type QuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; symbol: string; reason: 'not-found' | 'rate-limited' | 'upstream-error' }
```

`freshness`와 `asOf`는 데이터의 실제 성격을 UI까지 전달하기 위한 필드다.
1단계에서 미국 종목은 `realtime`, 국내 종목은 `previous-close`를 갖는다.
`delayed`는 1단계에서 생성되지 않으며, 지연 시세를 제공하는 Provider가 추가될 때를 위해 정의만 해둔다.

### 저장 스키마

```sql
watchlist(
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  market TEXT NOT NULL,          -- 'US' | 'KR'
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(symbol, market)
)

symbol_master(
  symbol TEXT NOT NULL,
  market TEXT NOT NULL,
  name TEXT NOT NULL,
  name_en TEXT,
  PRIMARY KEY (symbol, market)
)
```

`symbol_master`는 종목 검색용 로컬 인덱스다. 국내 종목 목록은 공공데이터포털 응답에서,
미국 종목 목록은 Finnhub 심볼 목록에서 적재하며, 주 1회 갱신하는 스크립트로 관리한다.
검색은 이 테이블에 대한 `LIKE` 조회로 처리해 외부 API 호출 없이 즉시 응답한다.

## 6. 캐시와 에러 처리

### 캐시

서버 프로세스 내 인메모리 TTL 캐시를 쓴다. 심볼 단위로 저장한다.

| 시장 | TTL | 근거 |
|---|---|---|
| 미국 | 15초 | 폴링 주기와 일치. 동시 사용자가 늘어도 외부 호출은 15초당 1회 |
| 국내 | 6시간 | 전일 종가는 장중에 바뀌지 않음 |

### 에러 처리

- **부분 실패**: 응답은 항상 `QuoteResult[]`다. 일부 심볼이 실패해도 나머지는 정상 반환하며,
  UI는 실패한 행에만 에러 상태를 표시한다.
- **Provider 장애**: TTL이 만료된 캐시 값이 있으면 `stale: true`로 반환한다. 화면을 비우는 대신
  마지막으로 알려진 값과 그 기준 시각을 보여준다. 캐시조차 없으면 `upstream-error`를 반환한다.
- **레이트리밋(429)**: 지수 백오프로 재시도하고, 연속 발생 시 클라이언트 폴링 간격을 늘리도록
  응답 헤더로 알린다.
- **알 수 없는 심볼**: `not-found`를 반환하며 재시도하지 않는다.

## 7. 화면 (1단계)

1. **관심종목 목록** — 등록된 종목의 이름, 현재가, 등락률, 기준 시각, 신선도 배지.
   15초 간격 자동 갱신. 국내 종목은 "전일 종가" 배지와 날짜를 함께 표시.
2. **종목 검색·추가** — 검색어 입력 시 `symbol_master`에서 조회, 선택하면 관심종목에 추가.
3. **관심종목 삭제·정렬** — 행 삭제, 드래그 정렬(`sort_order` 갱신).

차트, 상세 페이지, 포트폴리오는 1단계 범위 밖이다.

## 8. 테스트 전략

- **정규화 함수** — 각 Provider의 실제 API 응답을 픽스처로 저장하고, `Quote` 변환 결과를 검증한다.
  순수 함수이므로 네트워크 없이 테스트한다.
- **QuoteService** — `FakeProvider`를 주입해 캐시 히트/미스, 시장별 라우팅, 부분 실패 병합,
  stale 폴백을 검증한다.
- **Route Handler** — 잘못된 심볼 파라미터 처리와 정상 응답 직렬화에 대한 통합 테스트.
- **저장 계층** — 인메모리 SQLite로 관심종목 추가·삭제·정렬 및 유니크 제약을 검증한다.

실제 외부 API를 호출하는 테스트는 CI에서 실행하지 않는다. Provider 구현 검증은 픽스처 갱신
시점에 수동 스크립트로 수행한다.

## 9. 열린 항목

- Finnhub와 공공데이터포털의 현재 무료 티어 한도·약관은 구현 착수 시 확인한다.
- 미국 장 마감 시간대의 표시 방식(마지막 종가 vs. 시간외)은 Finnhub 응답 필드를 확인한 뒤 정한다.
- 한국투자증권 앱키 확보 시점에 `KisProvider` 추가를 별도 작업으로 다룬다.
