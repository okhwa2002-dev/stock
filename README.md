# 주식정보 앱 — 1단계 (시세 파이프라인 + 관심종목)

관심종목을 등록해 미국/국내 시세를 한 화면에서 보는 로컬 앱이다.
설계 문서는 `docs/superpowers/specs/2026-08-31-stock-app-design.md`에 있다.

**1단계에서 국내 시세는 전일 종가만 제공한다.** 실시간이 아니며, 각 행의 "전일 종가" 배지와
기준 시각이 그 사실을 표시한다. 미국 시세만 실시간이다.

## 설치 순서

순서대로 해야 한다. 심볼 목록을 먼저 받지 않으면 검색창에 아무것도 나오지 않는다.

1. **API 키 두 개를 발급받는다.**
   - Finnhub: <https://finnhub.io> 무료 가입 후 API 키를 복사한다.
   - data.go.kr: <https://www.data.go.kr/data/15094808/openapi.do>에서 활용신청 후
     **"일반 인증키(Decoding)"** 값을 복사한다. Encoding 키를 넣으면 모든 국내 시세가
     실패하고 서버 콘솔에 `resultCode 30 / SERVICE KEY IS NOT REGISTERED ERROR.`가 찍힌다.
2. **의존성을 설치한다.**
   ```
   npm install
   ```
3. **환경변수를 채운다.** `.env.example`을 `.env.local`로 복사하고 위 두 키를 넣는다.
   ```
   cp .env.example .env.local
   ```
4. **심볼 마스터를 내려받는다.** 검색 기능이 쓰는 종목 목록을 SQLite에 채운다. 몇 분 걸린다.
   ```
   npm run sync:symbols
   ```
5. **개발 서버를 띄운다.**
   ```
   npm run dev
   ```

## 그 밖의 명령

| 명령 | 설명 |
|---|---|
| `npm test` | 단위 테스트 (외부 API를 호출하지 않는다) |
| `npm run typecheck` | 타입 검사 |
| `npm run build` | 프로덕션 빌드 |

## 알아둘 것

- 시세 요청 예산은 `US 심볼 수 × 4 = 분당 요청 수`이고 Finnhub 무료 티어 한도는 60 req/분이다.
  US 심볼이 15개를 넘으면 한도를 넘기 시작한다. 설계 문서 §6의 "요청 예산" 항목을 참고한다.
- data.go.kr 시세 API는 기준일자 다음 영업일 오후 1시 이후에 갱신된다.
