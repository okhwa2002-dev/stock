# Scoped re-review of the final fix wave

**Range:** ffc55c4 → ec6ff09 (2 commits, 23 files, +446/−39)
**Verified in this re-review:** `npm test` → 17 files / **146 tests passed**. `npm run typecheck` → clean, no
output. `git status --short` → only the pre-existing untracked `.omc/`, `AGENTS.md`, `CLAUDE.md`; the
working tree matches HEAD. `npm run build` was **not** run, per instruction. One extra non-destructive
check: `node -e "import('./src/db/sync-sources.ts')"` under Node type stripping, to test the hoist
claim without creating `data/stock.db`.

Scope is the eight listed findings plus regressions introduced by the fix. This is not a whole-branch
re-review.

---

## Findings

**1. Logging at the failure sites — ADDRESSED.**
All seven sites named in the brief have a `console.warn` carrying discrete fields only:
`src/providers/finnhub/index.ts:49` (non-ok: `symbol`, `market`, `status`) and `:59` (catch: `symbol`,
`market`, `describeError(error)`); `src/providers/krx/index.ts:55` and `:65` (same shapes);
`src/providers/krx/normalize.ts:72` — the non-`'00'` branch, and it **does carry `resultMsg`**
(`resultMsg: raw.response?.header?.resultMsg` alongside `resultCode` and the mapped `reason`), which was
the specific point of the finding; `src/services/quote-service.ts:82` (provider-throws catch:
`market`, `symbols`, redacted error); `src/app/api/watchlist/handlers.ts:16` (readJson catch:
`request.method`, redacted error). Two extra warns were added at the numeric guards
(`finnhub/normalize.ts:34`, `krx/normalize.ts:97`), logging only the offending response fields. The
Encoding-key trap now prints `resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR.'`
on first run. No site logs a URL, `params`, `URLSearchParams`, or an options object. See the key-leak
audit below.

**2. Unguarded numeric coercions — ADDRESSED.**
`src/providers/krx/normalize.ts:93-104` parses `clpr`/`vs`/`fltRt` into locals and returns
`{ ok: false, symbol, market: 'KR', reason: 'upstream-error' }` unless all three are `Number.isFinite`.
`src/providers/finnhub/normalize.ts:31-41` does the same for `raw.c`/`raw.t`, and `asOf` is now built
from the validated `timestamp` rather than `raw.t`, which removes the `RangeError`-inside-`try` path
the review described under Risk 1. One test per market plus one extra each:
`krx/normalize.test.ts:108` (`clpr: '71,500'`) and `:113` (`fltRt: '-'`);
`finnhub/normalize.test.ts:34` (`c: '1,261.74'`) and `:40` (`t` absent).

**`t === 0` still means `not-found` — confirmed, and it is structurally safe, not merely ordered
safe.** `finnhub/normalize.ts:24-26` runs the `raw.t === 0` check before the finiteness check. But the
stronger property is that `Number(0)` is finite, so the guard can never intercept the not-found signal
even if the two blocks were transposed. The existing `없는 심볼` test
(`finnhub/normalize.test.ts:23-32`, fixture `quote-unknown.json` = all zeros incl. `t: 0`) still
expects `reason: 'not-found'` and passes; it would fail if the not-found branch were deleted, so
`not-found` remains pinned and remains excluded from stale fallback.

**3. Four duplicated concepts — ADDRESSED (all four).**
- Symbol regex: `ALLOWED_SYMBOL` is defined once at `src/lib/symbols.ts:10`; `grep -rn ALLOWED_SYMBOL src/`
  returns exactly that definition plus the two imports/uses at `api/quotes/handler.ts:1,30` and
  `api/watchlist/handlers.ts:10,37`. Neither handler declares it any more. (No `/g` flag, so no shared
  `lastIndex` hazard from sharing one regex object across two entry points.)
- Envelope: `extractItems<TItem>` is exported once from `src/providers/krx/normalize.ts:57-63` over a
  new generic `KrxEnvelope<TItem>`, with `KrxResponse = KrxEnvelope<KrxItem>` so nothing downstream
  changed. `src/db/sync-sources.ts:29-31` reduces `extractKrxItems` to a two-line typed adapter.
- `KR_SHORT_CODE`: exported from `src/lib/symbols.ts:4`, imported by `sync-sources.ts:3`. Defined once.
- The 15-second interval: no shared module (correct), but `src/hooks/useQuotes.ts:7-11` and
  `src/server/container.ts:10-16` now each name the other file, the other constant, and the spec §6
  requirement that they be equal.

*Generic signature did not weaken either call site.* The generic body is identical to the original
(`items === undefined || items === ''` → `[]`; `item === undefined` → `[]`; `Array.isArray` →
as-is else wrap). Both quirks are still pinned from **both** sides: `items: ''` at
`sync-sources.test.ts:43` and `providers/krx/index.test.ts:99`; single-object `item` at
`sync-sources.test.ts:75-84` and in the KR quote fixtures. One behavioural difference, see New
breakage below (`extractKrxItems(null)`), which I judged unreachable.

**4. Narrowed `shouldBackOff` — ADDRESSED.**
`src/app/api/quotes/handler.ts:59-65`:
```ts
results.some((result) =>
  result.ok
    ? result.quote.stale && result.quote.freshness === 'realtime'
    : result.reason === 'rate-limited',
)
```
A stale `previous-close` quote no longer sets the header. Three tests, all discriminating (below).
The helper `quote()` in `handler.test.ts:6-19` returns `freshness: 'realtime', stale: false`, so the
existing tests bind to the right branch.

*Caveat, not a failure:* a KR `rate-limited` failure **with no cached value** still sets the global
header, so the exhausted-10,000/day half of the review's scenario can still throttle US polling. That
is exactly the predicate the brief prescribed ("only for a `rate-limited` failure or a stale
`realtime` quote"), and the window is narrow because a rate-limited KR symbol with any cached value
becomes a stale `previous-close` success and is now correctly ignored. Recorded, not counted against.

**5. Search empty/error state + README — ADDRESSED.**
`src/components/SymbolSearch.tsx:38` renders `search.error.message`; `:40-42` renders
`검색 결과가 없습니다. …npm run sync:symbols…` gated on `search.isSuccess && results.length === 0`.
The gate is correct: with an empty box the query is `enabled: false`, so status is pending and
`isSuccess` is false — no empty state flashes on an untouched search box. `README.md` (new, 47 lines)
records the ordered setup (keys → `npm install` → `.env.local` → `npm run sync:symbols` → `npm run dev`),
states that the order matters, and calls out the **Decoding** key explicitly with the `resultCode 30 /
SERVICE KEY IS NOT REGISTERED ERROR.` symptom of getting it wrong.

**6. The untested pure functions — ADDRESSED.**
`moveEntry` exported at `src/components/WatchlistTable.tsx:14` with a comment recording the
same-reference contract; `src/components/WatchlistTable.test.ts` covers move down, move up, same index,
unknown id in either position, and non-mutation (5 tests). Cross-market partial failure at
`quote-service.test.ts:87-105`. `stale === false` added to both existing cache tests
(`:75` and `:85`). `fetchUsSymbols` gets two tests at `sync-sources.test.ts:160-186`. Discrimination
assessed below.

**7. Contradictory `BACKOFF_POLL_INTERVAL_MS` comment — ADDRESSED.**
`handler.ts:5-8` no longer says "rate-limited가 섞이면"; it now says the header goes out when
freshness is actually the point and points at `shouldBackOff`, whose own comment (`:47-58`) was
rewritten to match the narrowed predicate and to record *why* `previous-close` is excluded. The two
comments agree.

**8. `CONCURRENCY` comment + spec §6 — ADDRESSED, and behaviour correctly left alone.**
`src/providers/finnhub/index.ts:7-14` now states that `CONCURRENCY` limits in-flight requests and not
the rate, records `usSymbols × 4 = req/분` against the 60 req/min limit, gives ~15 symbols as the
practical threshold, and explains why the 15s TTL does not absorb it. Spec §6 gained a
"요청 예산 (미해결)" subsection with the same arithmetic, the 50-symbols-is-200-req/min figure, the
429 → backoff self-correction, and the resolution left as an open decision. **`MAX_SYMBOLS` is still 50
(`handler.ts:4`), `DEFAULT_POLL_MS` and `US_TTL_MS` are still 15_000.** No polling behaviour changed, as
instructed.

---

## Key-leak audit

Every `console.*` in the branch (`grep -rn "console\." src scripts`), and what each emits:

| Site | Emits | Can it carry a key? |
|---|---|---|
| `src/app/api/watchlist/handlers.ts:16` | `request.method`, `describeError(error)` | No |
| `src/providers/finnhub/index.ts:49` | `symbol`, `market`, `response.status` | No |
| `src/providers/finnhub/index.ts:59` | `symbol`, `market`, `describeError(error)` | No |
| `src/providers/finnhub/normalize.ts:34` | `symbol`, `market`, `raw.c`, `raw.t` | No — response fields |
| `src/providers/krx/index.ts:55` | `symbol`, `market`, `response.status` | No |
| `src/providers/krx/index.ts:65` | `symbol`, `market`, `describeError(error)` | No |
| `src/providers/krx/normalize.ts:72` | `symbol`, `market`, `resultCode`, `resultMsg`, `reason` | No — envelope header fields |
| `src/providers/krx/normalize.ts:97` | `symbol`, `market`, `clpr`, `vs`, `fltRt` | No — response fields |
| `src/services/quote-service.ts:82` | `market`, `symbols` (string[]), `describeError(error)` | No |
| `scripts/sync-symbol-master.ts:9,12,14,17` | fixed strings + counts | No |
| `scripts/sync-symbol-master.ts:21` | `console.error(error)` — pre-existing, unchanged by this wave | See note |

**No call site logs a URL, a `params`/`URLSearchParams` value, an options object, or a raw caught
error.** Every one passes a flat object literal of named primitives. `describeError`
(`src/lib/log.ts:6-9`) is the only path an arbitrary throwable takes, and it does **not** spread:
```ts
const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
return message.replace(/serviceKey=[^&\s]*/gi, 'serviceKey=***')
```
It reduces to a single string, reads only `name`/`message` (never `stack`, never `cause`, never own
properties), and redacts `serviceKey=…`. Pinned by `src/lib/log.test.ts:5-12`, which asserts the
message does **not** contain `SECRET` while still containing `pageNo=1` — a real redaction test, not a
smoke test.

The two keys are handled asymmetrically and both are covered: data.go.kr's `serviceKey` is a query
parameter (`krx/index.ts:37`, `sync-sources.ts:66`) and is what the regex targets; Finnhub's key never
enters a URL at all — it is a `X-Finnhub-Token` header in both `finnhub/index.ts:36` and
`sync-sources.ts:103`, and `sync-sources.test.ts:172` asserts the request URL does not contain
`token`. So there is no URL shape in this branch that carries the Finnhub key for `describeError` to
miss.

**Verdict: no `console.*` call in this branch can emit either key.** The one thing I would not claim
is *absolute*: `scripts/sync-symbol-master.ts:21` (pre-existing, untouched) prints a whole `Error`
including its stack and, under `util.inspect`, its `cause`. I checked every `throw` in its closure —
`sync-sources.ts:64, 74, 82, 105` — and none interpolates a URL or a key; the only foreign errors it
can print are undici's `TypeError: fetch failed` whose message and cause are connection-level, not
URL-bearing. Low residual, operator-local, and outside this fix wave's scope.

---

## Test discrimination check

| Test | Would it fail if the claim were broken? |
|---|---|
| `handler.test.ts:127` stale **realtime** sets the header | **Yes.** Drop the stale arm from the predicate and it gets `null` instead of `60000`. |
| `handler.test.ts:134` stale **previous-close** does **not** | **Yes — this is the regression test.** Under the old global predicate it returns `60000` and fails. It also carries a fresh US quote in the same response, so it pins the exact mixed-market shape from the finding. |
| `handler.test.ts:157` KR `rate-limited` still does | **Yes.** Drop the `rate-limited` arm and it gets `null`. |
| `handler.test.ts:167` fresh only → no header | Yes (pre-existing, still binds). |
| `krx/normalize.test.ts:108/113` numeric guards | **Yes.** Without the guard, `'71,500'` yields `price: NaN` with `ok: true`; the tests assert the full `{ok:false,…upstream-error}` object, so a `NaN` success fails on both shape and reason. Two different fields (`clpr`, `fltRt`) are exercised, so a guard covering only price would still fail one. |
| `finnhub/normalize.test.ts:34` non-numeric `c` | **Yes.** Without the guard: `ok: true, price: NaN`. |
| `finnhub/normalize.test.ts:40` missing `t` | **Yes.** Without the guard this throws `RangeError` from `toISOString()`, which is also a failure — the test distinguishes "errors honestly" from "throws". |
| `finnhub/normalize.test.ts:23` unknown symbol → `not-found` | **Yes**, and it is the pin the brief asked for: deleting the `t === 0` branch makes it `ok: true` with a 1970 timestamp. |
| `log.test.ts:5` redaction | **Yes.** Remove the `.replace` and `SECRET` appears. |
| `WatchlistTable.test.ts:22/26` move down/up | **Yes**, and they are not restatements. `moveEntry(entries,1,3)` → `[2,3,1]` distinguishes the shipped "splice at the *original* toIndex after removal" semantics from the common "adjust the index by one" variant, which yields `[2,1,3]`. |
| `WatchlistTable.test.ts:30` same index → identical reference | **Yes**, `toBe` not `toEqual`. This pins the exact contract `WatchlistTable.tsx:75` relies on (`if (reordered !== entries)`), so a refactor to `return [...entries]` — which `toEqual` would pass — fails here. |
| `WatchlistTable.test.ts:35` unknown id | **Yes**, both argument positions, both `toBe`. |
| `WatchlistTable.test.ts:39` non-mutation | **Yes.** An in-place `entries.splice` implementation fails it. |
| `quote-service.test.ts:87` cross-market partial failure | **Yes, and it genuinely exercises the `Promise.all` path.** Two distinct markets reach `byMarket` (`AAPL`/US and `005930`/KR, neither cached), the US provider `throw`s, and the test asserts the US entry is `upstream-error` **and** the KR quote survives with `price: 70000` and `stale: false`. Move the `try/catch` outside the `Promise.all` callback and `getQuotes` rejects, failing the test. It does not reduce to the single-market case: the surviving KR assertion is what a single-market test cannot make, and it is written non-vacuously (`results[1]?.ok && results[1].quote.price` → `toBe(70000)` fails if `ok` is false). |
| `sync-sources.test.ts:161` `fetchUsSymbols` header | **Yes.** Asserts the header name is exactly `X-Finnhub-Token`, that the URL does **not** contain `token`, that `exchange=US` is sent, and that the ETP row is filtered out — four independent ways to fail. |
| `sync-sources.test.ts:181` 401 → error with status | **Yes.** `rejects.toThrow(/401/)` fails if the status is dropped from the message. |

**One weaker spot, called out honestly.** The two `stale === false` assertions use the file's
short-circuit idiom `expect(results[0]?.ok && results[0].quote.stale).toBe(false)`. This **does** pin
what it claims — if `stale` were wrongly `true`, the expression is `true` and the test fails — but it
also passes *vacuously* if `ok` were ever `false`, because `false && …` is `false`. In the ordering
test that hole is closed by the preceding line, which asserts `results[0].quote.symbol` is `'005930'`.
In the cache-hit test (`:85`) it is closed only indirectly, by `expect(us.calls).toHaveLength(1)`
proving the cache answered. So: added in the right places, genuinely able to fail on the fresh path,
but written in a form that could not catch a hypothetical `ok:false` regression on its own. Not worth
a change now; worth knowing.

I found **no test in this wave that passes for a reason unrelated to its claim.** The three
`shouldBackOff` tests in particular each fail under a different single mutation of the predicate,
which is the property the brief asked me to check.

---

## New breakage in the fix diff

**Critical: none. Important: none.**

Minor / worth recording:

1. **`extractKrxItems(null)` now throws where it used to return `[]`.** The old body began
   `(raw as {…})?.response?.body` — optional-chained on `raw` itself. The shared
   `extractItems` (`krx/normalize.ts:58`) begins `raw.response?.body?.items`, so a `null`/`undefined`
   envelope is a `TypeError` rather than an empty array. I traced both call sites and judged it
   **unreachable**: in `fetchKrxSymbols` the `resultCode !== '00'` check at `sync-sources.ts:80-84`
   runs first and *is* optional-chained on `raw`, so a `null` body throws the descriptive
   `resultCode undefined` error before `extractKrxItems` is ever called; in `normalizeKrxResponse` the
   identical pre-check at `:66` has always been non-optional on `raw`, so nothing changed there and the
   provider's `try` maps it to `upstream-error` regardless. The exported-function contract narrowed;
   the reachable behaviour did not.
2. **Test-run console noise.** The new warns fire during `krx/normalize.test.ts` and the guard tests.
   Cosmetic; the suite is quiet enough that I did not see it as a problem.
3. **No test pins that `resultMsg` is actually in the log line.** The finding's whole point was
   carrying `resultMsg`; the code does it (`krx/normalize.ts:76`) but a future edit could drop it
   silently. Only the code comment defends it.

Explicitly checked and **not** broken:
- `hasError={error !== null}` is still passed to `QuoteRow` (`WatchlistTable.tsx:87`), unchanged.
- Exporting `moveEntry` changed nothing else: the function body is byte-identical apart from the
  `export` keyword and the added doc comment, and its sole caller `WatchlistTable.tsx:74-78` still
  compares by reference before mutating.
- **The hoists did not break the script closure.** `src/db/sync-sources.ts` carries `.ts` on both new
  value imports (`../lib/symbols.ts`, `../providers/krx/normalize.ts`) with a comment saying why, and
  every module they pull in imports only types (`lib/symbols.ts` → `import type … './types'`;
  `providers/krx/normalize.ts` → `import type … '../types'`; `providers/types.ts` → `import type …
  '../lib/types'`), all erased by `verbatimModuleSyntax: true`. I confirmed this at runtime without
  touching the tree: `node -e "import('./src/db/sync-sources.ts')"` resolved and printed all five
  exports. `sync-sources.ts` is imported *only* by the script and its test (`grep -rn sync-sources`),
  so the `.ts` specifiers never enter the Next bundle graph.
- `npm test` 146/146 and `npm run typecheck` clean, both reproduced here — the fix report's numbers
  are accurate.

---

## Residual risk

- **`raw.d` / `raw.dp` on the Finnhub side are still unguarded** (`finnhub/normalize.ts:48-49`:
  `raw.d ?? 0`, `raw.dp ?? 0`). The review's Important #3 named only `raw.c` / `raw.t`, so the fix is
  literally compliant, but the silent-wrong-data class is not fully closed for US: if Finnhub ever
  returns `dp` as a string, `formatChangePercent` (`lib/format.ts:26`) calls `percent.toFixed(2)` on a
  non-number and throws during render — a client-side crash rather than the `₩NaN` the finding
  described, but still a shape surprise reaching the UI. KR is fully guarded (all three fields).
- **Nothing has still been run against the real APIs.** Every assumption in the review's Risk 1 table
  is unchanged. The logging added here is what makes the first live run diagnose itself, which was the
  point, but the fixtures remain documentation-derived and `t: 0` remains unverified.
- **The UI has still never been rendered.** The new empty state and error state are correct by
  construction and unseen; the drag gesture is unverified, though `moveEntry` — its entire logic — is
  now tested.
- **`npm run build` was not re-run in this re-review** (instructed not to). The fix report claims it
  succeeded with `git diff tsconfig.json` empty afterwards; I could not independently confirm that, so
  the RSC boundary and `serverExternalPackages` remain verified only by that report.
- **The Finnhub request budget is recorded, not resolved** — deliberately, per the brief. With
  `MAX_SYMBOLS` at 50 the app can still exceed the free tier and self-corrects via 429 → backoff.
- **A KR `rate-limited` with no cached value still throttles US polling** (see item 4's caveat). Within
  the prescribed predicate, but the review's "exhausted 10,000/day quota" scenario is only partly
  retired.
- Log volume is unbounded: one `console.warn` per failing symbol per poll. During a sustained outage
  with 50 symbols that is ~200 lines/minute. Acceptable for a local single-user app; not for a server.

---

## Verdict

**All findings addressed:** yes
**Safe to merge:** yes
