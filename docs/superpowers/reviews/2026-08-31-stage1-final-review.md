# Final whole-branch review — feat/stage1-quote-pipeline

**Range:** 5a7ce3a..ffc55c4 · 64 files, +3173 · 19 commits
**Verified in this review:** `npm test` → 15 files / 130 tests passed. `npm run typecheck` → clean.
`git status` shows the working tree matches HEAD for all tracked files, so reading whole files from
the tree was equivalent to reading the diff; I did that for every source file rather than only the
hunks, and read the diff header for the commit list and stat. No build was run.

---

## Strengths

These are not courtesies. Each one is something that is usually wrong at this stage and isn't here.

**The layering the spec promises actually holds.** `src/services/quote-service.ts` imports exactly
four things: `lib/cache`, `lib/symbols`, `lib/types`, `providers/types`. It contains no URL, no API
key, no vendor name, no response-shape knowledge. The spec's claim that `QuoteService` "어떤 외부
API가 쓰이는지 알지 못한다" is literally true of the shipped code, which is rarer than it sounds.

**The "swap the KR provider" claim survives a real trace.** I walked the KIS substitution end to
end. A new `createKisProvider` implementing `QuoteProvider` with `market: 'KR'` and
`freshness: 'realtime'` requires: the new provider module, and two lines in
`src/server/container.ts` (the factory and `KR_TTL_MS`). `QuoteService`, the handler, `QuoteRow`,
`FreshnessBadge` (which already carries a `realtime` label) and the DB are untouched. The TTL
living in `container.ts` next to the provider choice — rather than inside the provider or the
service — is what makes this work. That was a good call.

**`ProviderQuote` is a better type than the spec asked for.** The spec's Provider interface returns
`QuoteResult`. The implementation splits it: `ProviderQuote = Omit<Quote, 'name'|'stale'> & {name?}`.
`stale` is a cache concept and `name` is a symbol-master concept; neither is knowable by a provider.
This is a deviation from the spec that is strictly correct, and it is why the name-resolution
precedence (provider → `lookupName` → symbol) could be tested in isolation at all.

**`reorderWatchlist` is total.** It reads the current order, drops unknown ids, dedupes, and appends
every row the client didn't mention in its existing relative order. A reorder request can therefore
never orphan a row at an undefined `sortOrder`, no matter what the client sends. The commit that
made it total (7e7c3f8) fixed a real hole.

**Error taxonomy is coherent across all four layers.** `not-found | rate-limited | upstream-error`
is defined once in `lib/types.ts:21`, produced by both providers, passed through the service
unchanged except for the stale-fallback promotion, and consumed exhaustively by
`QuoteRow.tsx:6-10` — a `Record` indexed by `result.reason`, so adding a fourth reason is a compile
error at the render site. The one deliberate refinement — `not-found` is excluded from stale
fallback (`quote-service.ts:21-24`) so a delisted symbol never shows an old price — is the right
call and is the kind of thing that normally gets missed.

**Injection discipline is complete and the no-external-API constraint holds.** Every network call
and every clock is injected: `fetchFn`, `sleep`, `now` on the providers, `now` on the cache,
`fetchFn` on both sync sources. I checked all 15 test files: not one can reach the network, and the
two DB test suites use `:memory:`. The constraint was honored without a single mock library.

**Two tests that earn their keep.** `krx/normalize.test.ts:32-37` asks for symbol `'0059301'` and
expects `'다른종목'` — the fixture is arranged so this test fails if the exact-match filter is
removed, while the "pick the latest basDt" test would still pass. And `symbol-master.test.ts:87-92`
seeds `'AAA Holdings'` under symbol `ZZZ` specifically so that name-alphabetical ordering and
tier ordering disagree. Both were clearly built to fail for the right reason.

**Quota-conscious client defaults.** `refetchOnWindowFocus: false, retry: 1` in `providers.tsx:11`,
and `enabled: symbols.length > 0` in `useQuotes.ts:14`. Small, deliberate, easy to forget.

**No hydration hazard in the formatters.** `formatAsOf` pins `timeZone: 'Asia/Seoul'` and
`formatPrice`/`formatChange` pin the locale per currency, so server and client render identical
strings. Unpinned `Intl` in an SSR app is one of the most common bugs in this stack, and it was
avoided.

---

## Triage of deferred minors

I read all 40 lines of `deferred-minors.md`. The file's lines are themselves truncated at ~88
characters, so a few items I had to reconstruct from the code; where I did, I say so.

### Fix before merge (7)

| # | Item | Why it can't wait |
|---|---|---|
| 5 | `Number()` coercions can yield NaN — `krx/normalize.ts:78-80` | This is the only deferred item that produces **silently wrong data on screen**. If `clpr` ever arrives as `"71,500"` the row renders `₩NaN` and the freshness badge still says "전일 종가", so it looks authoritative. A finite-check that returns `upstream-error` is ~4 lines. See Important #3. |
| 4 | blind `as FinnhubQuoteResponse` — `finnhub/index.ts:43` | Same failure class as #5, other market. Fix them together; the cast itself is fine, the missing guard is not. |
| 19 | `BACKOFF_POLL_INTERVAL_MS` doc comment describes only rate-limiting — `handler.ts:7-8` | The comment is now *contradicted* by the 5-line comment at `handler.ts:46-50` explaining that stale also triggers backoff. A one-line comment fix; leaving two comments that disagree in the same 60-line file is worse than having neither. |
| 22 | `ALLOWED_SYMBOL` duplicated — `quotes/handler.ts:6` and `watchlist/handlers.ts:11` | This is the **input-validation** regex, on both HTTP entry points that accept a symbol. Duplicated validation is the canonical way a validation gap opens: someone relaxes one copy for a ticker like `BRK.B` and never learns the other exists. Move it to `lib/symbols.ts`. See Important #4. |
| 27 | `extractKrxItems` duplicates `extractItems` — `sync-sources.ts:25-32` vs `krx/normalize.ts:46-52` | Two independent encodings of the same undocumented data.go.kr quirk (`items` is `''` when empty and a bare object when there is one row). This quirk is the single most likely thing to be discovered wrong on first contact with the live API — and it will be fixed in exactly one of the two places. See Important #4. |
| 8 | no test asserts `stale === false` on a fresh service result *(flagged for final review)* | **Agreed with the flag.** The handler side is covered (`handler.test.ts:134-139`) but the service side is not. The failure mode if `stale` were ever wrongly `true` is severe and quiet: every row shows "· 갱신 실패" and `shouldBackOff` pins the client at 60s polling permanently. Two `expect` lines added to the two existing cache tests. |
| 11 | no test covers two markets in one call where one throws and the other succeeds | The spec's headline behavior is "부분 실패를 병합". Same-market partial failure is tested; the cross-market path — the `Promise.all(Array.from(byMarket, …))` at `quote-service.ts:75-94`, which is where a rejected market could plausibly take down the whole call — is not. This is the single most valuable missing test on the branch. See Important #7. |

### Fine to carry (30)

**1** cache never evicts — keys are only created for requested symbols and a single-user watchlist
is capped at 50; unbounded growth is not reachable. **2** `mapWithConcurrency` with `limit <= 0`
yields holes — both call sites pass literals `5` and `3`; add `Math.max(1, limit)` next time the
file is opened. **3** unreachable `rate-limited` fall-through at `finnhub/index.ts:49` — I confirmed
it is unreachable, and TypeScript requires it. **6** KRX HTTP 429 branch untested — 3 lines, and the
`resultCode: '22'` path (the one that actually happens) is tested. **7** basDt ties resolve
first-encountered — the rows are identical when the date is. **9** cache and response share a
`Quote` reference — nothing in the codebase mutates a `Quote`, and the handler serializes it; latent
only. **10** `name: ''` survives `??` — no provider emits an empty name today. **12** test 8 asserts
only `ok === false` — strengthen alongside #8. **13** the fewer/extra-results fallback
(`quote-service.ts:99-105`) untested — it is defense against a provider contract violation that
would be a bug elsewhere. **15** `reorderWatchlist` full-table SELECT — inherent to making it total,
and the table has ≤50 rows. **16/17** cap-before-regex ordering and no combined test — the ordering
is deliberate and either error is a 400. **18** unguarded `getQuoteService()` — a missing key throws
at first request and the stack *does* reach the server console, so this is the one failure that is
already observable. **20** `X-Poll-Interval-Ms` doesn't distinguish cause — carry the header design,
but the *behavior* it produces is a real problem; see Important #5. **21** double `listWatchlist()`
to infer created — two full scans of a ≤50-row table; the clean fix is to have `addToWatchlist`
return `{entry, created}`. **23** no malformed-JSON test on `/reorder` — it shares `readJson`, which
is covered on the add path. **24** no test that a client-supplied `market` is ignored — the code
destructures only `symbol` so it cannot read one; a 3-line regression guard is still worth having.
**25** `Number('')===0` passes `Number.isInteger` — id 0 does not exist, so it 404s. **26**
extensionless import at `watchlist.ts:4` *(flagged for final review)* — **fine to carry, and here is
the rule I verified:** only modules reachable from `scripts/` under Node type-stripping need `.ts`
on *value* imports. That set is `client.ts`, `symbol-master.ts`, `sync-sources.ts`, `env.ts`, and
all four have it. `watchlist.ts` is not script-reachable, and its `./client` import is
`import type`, which `verbatimModuleSyntax: true` guarantees is erased. Not a latent break — but
the rule is written down nowhere in the branch. **28** null element in an items array throws — in
the provider it is inside the `try` and becomes `upstream-error`; in the sync script it exits 1 with
a stack, which is correct for a manual script. **29** `normalizeFinnhubSymbols` doesn't guard a null
description — `name` is `NOT NULL`, so SQLite rejects it and the script fails loudly. **30**
description-fallback test doesn't assert `.nameEn`. **31** `extractKrxItems` computed then
re-extracted — cosmetic, and disappears if #27 is fixed. **32** `formatChangePercent(-0.001)` →
`"-0.00%"` — standard rounding artifact; `Intl` does the same. **33** `setPollIntervalMs` inside
`queryFn` — impure but React-safe, and TanStack v5 has no cleaner place for a response-header side
effect without a `meta` dance. **34** `bySymbol` rebuilt each render — ≤50 entries. **35** `useQuotes`
sorted key vs unsorted request — the response is matched by symbol, so order is irrelevant, and
sharing one cache entry across orderings is what you want. **37** no optimistic reorder — one
round-trip of visible lag; acceptable for stage 1. **38** `SymbolSearch` queryKey uses the untrimmed
query — produces a duplicate cache entry for `"삼성"` vs `"삼성 "` that fetches the same thing;
one-line fix. **39** rapid drags racing off a stale base order — `reorderWatchlist` is total and
transactional, so the worst case is a settled order the user didn't intend, correctable with
another drag. **40** drag gesture unverified — carried to the residual-risk section below; belongs
on the first-run checklist, not on the merge gate.

### Disagree (1)

**#14 — "the duplicate-ids test is NOT discriminating."** The observation is correct but the
implied fix is impossible. I traced it: without the dedupe, `finalOrder` becomes `[b, b, a]`, and
because `forEach` assigns each id its *last* index, duplicates only inflate the index values while
preserving relative order. The dedupe is **observationally a no-op** — no test can discriminate it,
because the property it protects does not exist. The honest resolutions are to delete the dedupe
(and keep the test as a characterization that duplicates are harmless), or keep both and add a
comment saying it is belt-and-braces. Do not spend effort trying to make the test discriminating.

---

## Residual-risk assessment

### Risk 1 — nothing has ever run against the real APIs

**Confidence this leaves: high for two thirds of the branch, and precisely bounded for the rest.**

The reason this is defensible is that the untested-against-reality surface is genuinely small and I
could enumerate it. Everything downstream of `ProviderResult` — the cache, the service, the merge,
the stale fallback, the handler, the repositories, the formatters — is tested against injected
fakes and its correctness *does not depend on API fidelity at all*. If Finnhub's response shape is
different than assumed, none of those tests become wrong; only the two normalizers do. That is a
direct payoff of the Provider boundary, and it is the strongest argument for merging despite the
gap.

The exposed assumptions, and what happens if each is wrong:

| Assumption | If wrong | Fails |
|---|---|---|
| Finnhub returns `t: 0` for an unknown symbol (`finnhub/normalize.ts:24`) | see below | **silently** |
| KRX `clpr`/`vs`/`fltRt` are plain unpunctuated numeric strings | `₩NaN` rendered under a "전일 종가" badge | **silently** |
| Finnhub auth is `X-Finnhub-Token` header, not `?token=` | 401 → every US symbol `upstream-error` | loudly |
| data.go.kr envelope is `response.header.resultCode === '00'` / `response.body.items.item` | every KR symbol not-found or upstream-error | loudly |
| The service key is the *Decoding* key (`URLSearchParams` re-encodes it) | `resultCode 30` for everything | loudly, but the `resultMsg` is discarded — see Important #1 |
| 10-day lookback + `numOfRows=20` always reaches the last trading day | KR symbols report `not-found` after a long holiday | visibly |

**The highest-risk untested assumption is `finnhub/normalize.ts:24` — that an unknown symbol comes
back as HTTP 200 with `t: 0`.** I nominate it over the numeric-parsing one for three reasons.
First, it is the *sole* detector of `not-found` for the entire US market; there is no second signal.
Second, if Finnhub instead returns an error object with no `t`, the code takes the success branch,
`new Date(undefined * 1000).toISOString()` throws a `RangeError` inside `fetchOne`'s `try`, and the
symbol is reported as `upstream-error` — which, unlike `not-found`, **is eligible for stale
fallback** (`quote-service.ts:21-24`). A symbol that has been delisted since you last got a quote
would then keep showing its last known price with a plausible timestamp, forever. That inverts the
exact design decision the branch got right on purpose. Third, it is the one assumption where the
mistake is invisible during manual smoke-testing: you would test with `AAPL`, see a correct price,
and never type a garbage ticker.

The mitigation is cheap and I would take it: after the first real key is available, run one manual
call with a nonsense symbol and one with a real one for each provider, and save both bodies as
fixtures. Spec §8 already designates fixture refresh as a manual step, so this is a *planned* gap,
not an oversight — but the plan has not been executed and the branch should not be treated as
production-ready until it has.

### Risk 2 — no UI has been rendered in a browser

**The UI layer's correctness rests on less than it appears to, with one exception that is not the
drag.**

What is genuinely unverified: all CSS layout, the drag gesture, and the App Router
server/client boundary at runtime. But I want to push back on where the worry belongs.

The drag is the *least* fragile of the three, because it fails **visibly on first use and harms
nothing**. If `dataTransfer.setData` turns out not to arm Firefox, the row does not move and no
request is sent; `onDrop` early-returns when `draggingId` is null, and `moveEntry` returns the
identical array reference when the indices match, which the caller checks (`WatchlistTable.tsx:73`)
before mutating. There is no path where a failed drag corrupts `sort_order`. The reasoning behind
ffc55c4 is sound and the cost of it being wrong is one manual test away from discovery.

Two things that look fine and are load-bearing turned out to be *correct*, and I checked them
rather than assuming: the formatters are locale- and timezone-pinned, so there is no hydration
mismatch; and `WatchlistTable` renders only "관심종목을 불러오는 중…" on the server pass because
`useQuery` is pending there, so the quote rows never hydrate against different markup. Neither of
those is luck-proof in general, and both are right here.

What is actually fragile:

1. **The reorder *logic* is testable and untested.** `moveEntry` (`WatchlistTable.tsx:10-20`) is a
   pure function over an array — no DOM, no jsdom, no React Testing Library needed. It is the entire
   semantic content of the drag feature, and it is neither exported nor tested. The absence of
   component tests is per spec; the absence of *this* test is not justified by that. See
   Important #7.
2. **`bySymbol` is keyed by `symbol` alone** (`WatchlistTable.tsx:31-33`) while the domain key is
   `(symbol, market)` everywhere else — DB unique index, cache key, `QuoteResult.market`. It cannot
   collide today only because `inferMarket` is a total function of the string. It is invisible now
   and breaks the moment market becomes explicit.
3. **`SymbolSearch` has no empty state and no error state** (`SymbolSearch.tsx:38`) — see
   Important #6. This is the one UI defect I would expect a browser session to catch immediately
   and a code review to miss.
4. **`npm run build` has never been run** (I was correctly instructed not to). `serverExternalPackages:
   ['better-sqlite3']` and the RSC boundary are exactly the kind of config that only proves out at
   build time. One production build, accepting and then reverting the tsconfig rewrite, should
   happen before this is called done.

---

## Issues

### Critical (Must Fix)

None. Nothing on this branch loses data, leaks a key, or breaks a primary flow.

The key boundary in particular is sound, and I checked it rather than assuming: `process.env` is
read in exactly two modules, `lib/env.ts` and `db/client.ts`, both server-only in practice;
`container.ts` is imported only by `api/quotes/route.ts`; no key appears in any response body or
error message. The three client components that import from `src/db/*` do so with `import type`
only, and `verbatimModuleSyntax: true` makes that erasure a guarantee rather than a hope — a value
import there would fail the Next build loudly. Input validation on the two symbol-bearing endpoints
is real (a 50-item cap plus `^[A-Z0-9.-]{1,12}$`), `market` is always derived server-side and never
read from the client, and every query is parameterized through Drizzle.

### Important (Should Fix)

**1. There is no logging anywhere in the server runtime. Every failure is swallowed by a bare
`catch {}`.**
`src/providers/finnhub/index.ts:44`, `src/providers/krx/index.ts:57`,
`src/services/quote-service.ts:80`, `src/app/api/watchlist/handlers.ts:16`. I grepped: the only
`console.*` calls in the entire branch are in `scripts/sync-symbol-master.ts`.

*Why it matters:* consider the single most likely first-run failure — the operator pastes
data.go.kr's *Encoding* key instead of the Decoding key. `URLSearchParams` re-encodes it, the API
returns `resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED ERROR.'`,
`normalizeKrxResponse:57-61` maps it to `upstream-error` and **discards the message**, and the user
sees "시세 조회 실패" on every Korean row with no way to learn why. The branch already anticipated
this trap in `.env.example:3` — and then throws away the one string that would confirm it. The same
applies to a 401 from Finnhub. Under any sustained outage the operator is blind.

*Fix:* one `console.warn` at each of the four catch sites and at
`krx/normalize.ts:57-61`, carrying symbol, market, HTTP status and `resultMsg`. **Never log the
request URL** — the data.go.kr `serviceKey` is a query parameter, so `console.error(url, err)` is
the one shape of this fix that would turn a blind spot into a key leak. Log the fields, not the URL.

**2. Poll interval × symbol count blows through Finnhub's free tier, and the comment that claims to
prevent it does not.**
`src/providers/finnhub/index.ts:6-7` — `/** 무료 티어가 60 req/분이므로 동시 호출을 5개로 제한한다. */
const CONCURRENCY = 5`.

*Why it matters:* concurrency is not a rate. `mapWithConcurrency` limits how many requests are in
flight, not how many are made per minute. Finnhub's `/quote` is one symbol per call, so a poll of N
US symbols is N requests, and the client polls 4×/minute — 4N req/min. The 15-second server cache
does not absorb this: `US_TTL_MS` is 15s and `refetchInterval` is 15s measured from response
receipt, so the next request always arrives *after* expiry and every poll is a full miss. The cache
only dedupes concurrent *users*, and this is a single-user app. The practical threshold is **about
15 US symbols**; `MAX_SYMBOLS` is 50, which is 200 req/min against a 60 req/min limit.

*This is primarily a spec defect, not an implementation one.* Spec §6 justifies the 15s TTL with
"동시 사용자가 늘어도 외부 호출은 15초당 1회" — a concurrent-user argument that is simply the wrong
axis for a single-user app, and §3 records the 60 req/min limit without ever reconciling the two.
The implementation faithfully built what the spec described.

*Mitigating credit:* the system degrades gracefully rather than breaking. Finnhub returns 429, the
provider retries 3× with 300ms/900ms backoff, reports `rate-limited`, and the backoff header pushes
the client to 60s — where 50 symbols is 50 req/min, under the limit. It self-corrects; it just burns
quota getting there and the user sees stale data.

*Fix (pick one):* scale the poll interval with US symbol count so `usSymbols × 60/intervalSec ≤ 60`;
or lower `MAX_SYMBOLS` to something the budget supports and say so; or at minimum correct the
comment to state what `CONCURRENCY` actually does and record the real budget arithmetic next to it.
Whichever you choose, amend the spec — this constraint will be re-derived incorrectly in stage 2.

**3. Unguarded numeric coercion turns a shape surprise into confident wrong numbers.**
`src/providers/krx/normalize.ts:78-80` (`Number(latest.clpr)`, `Number(latest.vs)`,
`Number(latest.fltRt)`), and the parallel blind cast at `src/providers/finnhub/index.ts:43`.
(Deferred #5 and #4.)

*Why it matters:* every other failure mode in this branch surfaces as an honest error row. This one
produces `₩NaN` — or `NaN%` — rendered next to a "전일 종가" badge and a plausible timestamp, which
reads as data. Given that these normalizers are the *only* code validated against
documentation-derived fixtures rather than captured live responses (Risk 1), this is the layer that
least deserves an unguarded coercion.

*Fix:* parse into locals, `if (!Number.isFinite(price) || !Number.isFinite(change) ||
!Number.isFinite(changePercent)) return { ok: false, symbol, market: 'KR', reason: 'upstream-error' }`.
Roughly four lines and one test. Do the same for `raw.c` / `raw.t` on the Finnhub side, which also
removes the `RangeError`-inside-`try` path described under Risk 1.

**4. Four concepts are defined in two places each, with nothing keeping them in sync.**

| Concept | Copy A | Copy B | Drift consequence |
|---|---|---|---|
| Symbol validation regex | `api/quotes/handler.ts:6` | `api/watchlist/handlers.ts:11` | An input-validation gap on one endpoint but not the other |
| data.go.kr envelope unwrapping | `providers/krx/normalize.ts:46-52` | `db/sync-sources.ts:25-32` | The quirk most likely to be wrong on first live contact gets fixed in one place |
| KR 6-digit short code | `lib/symbols.ts:4` | `db/sync-sources.ts:7` | Market inference and symbol-master filtering disagree about what a KR code is |
| The 15-second interval | `hooks/useQuotes.ts:7` (`DEFAULT_POLL_MS`) | `server/container.ts:11` (`US_TTL_MS`) | Spec §6 *requires* these to be equal ("폴링 주기와 일치"); nothing enforces or even documents it |

*Why it matters:* the first two are the ones that bite. The regex pair is duplicated validation on
both symbol-accepting HTTP entry points. The envelope pair encodes the same undocumented API
behavior twice, and Risk 1 says that behavior is the most likely thing to be discovered wrong.

*Fix:* hoist the regex and `KR_SHORT_CODE` into `lib/symbols.ts` (which already owns symbol-shape
knowledge); export `extractItems` from `providers/krx/normalize.ts` and have `sync-sources.ts`
import it. For the fourth, at minimum add cross-referencing comments — the client and server
genuinely cannot share a module here, so a comment on each naming the other is the honest fix.

**5. One degraded market throttles polling for both, for as long as the outage lasts.**
`src/app/api/quotes/handler.ts:51-55` (`shouldBackOff`) and `:68-70`.

*Why it matters:* `shouldBackOff` returns true if *any* result is stale or rate-limited, and the
header is a single global number. Trace a data.go.kr outage or an exhausted 10,000/day quota: each
KR symbol's 6-hour TTL expires, the provider fails, `toResult` serves the stale value **without
re-caching it** (`quote-service.ts:41-46`), so the TTL never refreshes and *every* subsequent poll
re-attempts, re-fails, and re-sets the header. The client sits at 60s for the entire outage — and
US quotes, which are working perfectly and are the app's only realtime data, refresh 4× less often
than designed for the whole duration. Stage 1's central premise is that KR is the degraded market;
letting it drag realtime US data down with it inverts that.

*Fix:* only signal backoff for markets where freshness is the point — for instance, set the header
only when a `realtime` quote is stale or rate-limited — or return a per-market hint and let
`useQuotes` take the minimum over markets it actually cares about. Deferred #20 flagged the header
design; this is the behavior that design produces.

**6. The search box has no empty state and no error state, and nothing says the sync script must
run first.**
`src/components/SymbolSearch.tsx:38` renders the results list only when `results.length > 0`;
`search.error` is never rendered (only `addSymbol.error` is, at line 59).

*Why it matters:* this is the first-run experience. `symbol_master` is empty until someone runs
`npm run sync:symbols`, and there is no README, no onboarding text, and no message anywhere in the
branch stating that. A new user opens the app, sees "위에서 종목을 검색해 추가하세요", types
"삼성전자", and gets **absolutely nothing** — no results, no "결과 없음", no error, visually
identical to a request still in flight. The app looks broken and gives no thread to pull. The same
blank appears if `/api/symbols/search` returns a 500. Given that the branch ships a working sync
script and a correct search implementation, losing the app to a missing empty-state would be a
shame.

*Fix:* render "검색 결과가 없습니다" when `search.isSuccess && results.length === 0`, and
`search.error` when present. Separately, add a README (or a line in `.env.example`) recording the
setup order: fill `.env.local` → `npm run sync:symbols` → `npm run dev`.

**7. The two pure functions most worth testing are the two that aren't tested.**

*`moveEntry`* (`src/components/WatchlistTable.tsx:10-20`) is not exported and has no test. It is a
pure array function requiring no DOM, and it is the entire logic of the reorder feature whose
gesture is unverifiable by any means available here. Testing it would not close the gesture gap, but
it would mean that when someone manually confirms the drag fires, everything downstream is already
known-correct — which is the most leverage available against Risk 2.

*Cross-market partial failure* (deferred #11) has no test in `quote-service.test.ts`. Same-market
partial failure is covered at line 98, and a single provider throwing is covered at line 172, but
never two markets where one throws and the other succeeds — the `Promise.all(Array.from(byMarket, …))`
path at `quote-service.ts:75-94`. That is the spec's named "부분 실패를 병합" behavior at its
riskiest point.

I also note `fetchUsSymbols` (`db/sync-sources.ts:102-116`) has no test at all, while its KRX
counterpart has three. Its header name and error mapping are unverified in both directions —
against fixtures and against the live API.

*Fix:* export `moveEntry` and give it four cases (move down, move up, same index, unknown id); add
one two-market service test; add one `fetchUsSymbols` test with an injected `fetchFn`.

### Minor (Nice to Have)

**8. `LIKE` wildcards in the search query are not escaped.** `src/db/symbol-master.ts:46-47`.
I verified empirically against better-sqlite3: a pattern of only wildcards matches every row, and
`_` matches any single character. So `q=%` returns the first 20 rows of the whole table and
`q=A_ple` matches "Apple". Not SQL injection — Drizzle parameterizes, and the table is public
reference data — but it is wrong search behavior and an unindexed scan. Fix: escape `\`, `%`, `_`
in `trimmed` and add `ESCAPE '\'`.

**9. No length cap on the search query or on the reorder `ids` array.**
`src/app/api/watchlist/handlers.ts:72` reads `q` with no bound; `:63-67` validates that `ids` is an
integer array but not how long it is. App Router route handlers have no default body-size limit. On
localhost with one user this is theoretical, but `symbols` got a 50-item cap and these two did not,
so the validation posture is inconsistent. Fix: cap `q` at ~64 characters and `ids` at
`MAX_SYMBOLS`.

**10. `/api/symbols/search` is the only handler without `Cache-Control: no-store`.**
`src/app/api/watchlist/handlers.ts:71-74`. The other three all set it. `dynamic = 'force-dynamic'`
stops Next from caching, but not the browser.

**11. The DB row type is the client-facing wire contract.**
`src/hooks/useWatchlist.ts:4`, `src/components/WatchlistTable.tsx:4`, `src/components/SymbolSearch.tsx:5`
import `WatchlistEntry` / `SymbolRecord` from `src/db/*`. These are `import type` and provably
erased, so there is **no runtime leak** — this is a design point, not a bug. But it means a schema
change silently changes the client's contract, and it is the one place where the spec's "UI
컴포넌트는 `Quote` 타입만 소비한다" is not literally true. Fix: declare the two response shapes in
`src/lib/types.ts` and have both sides import from there.

**12. `bySymbol` is keyed by symbol where the domain key is `(symbol, market)`.**
`src/components/WatchlistTable.tsx:31-33`, and `:29` sends only symbols, discarding the `market` the
DB authoritatively stores so the server can re-infer it. Consistent with the spec's
`?symbols=AAPL,005930` endpoint, and safe today because `inferMarket` is total. Worth a comment now
and a fix when a third market appears.

**13. Reordering is unreachable by keyboard and the handle is hidden from assistive tech.**
`src/components/WatchlistTable.tsx:78` marks the `⠿` handle `aria-hidden="true"` while drag is the
only reorder affordance. Also, the whole `<tr>` is `draggable`, which makes the handle decorative
and misleading and suppresses text selection across the row. Fix: move up/down buttons, or
`aria-grabbed` plus keyboard handlers.

**14. `handleSearchSymbols` lives in `api/watchlist/handlers.ts`.**
Imported by `api/symbols/search/route.ts:2`, so the symbol-search endpoint's logic sits in the
watchlist module. Cohesion nit; move it to its own file when search grows.

**15. `handleAddWatchlist` calls `listWatchlist()` twice to infer 201 vs 200.**
`src/app/api/watchlist/handlers.ts:39-41` (deferred #21). Two full scans per add. Fix:
`addToWatchlist` returns `{ entry, created }`.

**16. `Number(suggested)` on the backoff header is unvalidated.**
`src/hooks/useQuotes.ts:23`. A non-numeric header yields `NaN` for `refetchInterval`. The server is
the only source today. Fix: `Number.isFinite` guard falling back to `DEFAULT_POLL_MS`.

---

## Recommendations

1. **Do the seven "fix before merge" items as one commit.** They total roughly 40 lines: two
   numeric guards, one comment, two hoists to shared modules, three test additions. That commit
   closes the two silent-failure paths and both of the duplications most likely to drift.

2. **Add logging before anything else on the follow-up list.** Important #1 is the finding that
   converts every *other* residual risk from "we'll never know" into "we'll see it in the console".
   It is also the prerequisite for validating Risk 1 cheaply: with `resultMsg` and HTTP status
   logged, the first run against real keys diagnoses itself. Log fields, not URLs.

3. **Run the live smoke test before this app is used for anything real.** Two calls per provider —
   one valid symbol, one nonsense symbol — saved as fixtures. That single exercise retires
   the highest-risk assumption (`t: 0`), the envelope shape, the auth mechanism, the service-key
   encoding, and the numeric formats all at once. Spec §8 already designates this a manual step;
   it just hasn't been done.

4. **Run `npm run build` once** (accepting and then reverting the tsconfig rewrite) to prove the RSC
   boundary and `serverExternalPackages`. Then open the app and drag a row. Those two actions cover
   most of Risk 2.

5. **Amend the spec, not just the code, for Important #2.** The 60 req/min budget versus
   N symbols × 4 polls/min is a genuine gap in §6's reasoning, and stage 2 (일봉 수집) will hit the
   same provider with the same wrong mental model if the arithmetic isn't written down.

6. **Commit the conventions.** `AGENTS.md` and `CLAUDE.md` exist in the working tree but are
   untracked, so the rules a future contributor most needs — no path aliases, `.ts` extensions only
   on script-reachable value imports, `erasableSyntaxOnly`, keys server-only — merge with the code
   into a vacuum. Deferred #26 is only "fine to carry" *because* that rule holds; write it down.

7. **Stage 2 prep:** the extension points the spec asked to be left open are genuinely open. The
   thing I would tighten first is making `market` explicit on the wire (Minor #12) before a third
   provider makes `inferMarket` ambiguous.

---

## Assessment

**Ready to merge?** With fixes

**Reasoning:** The architecture the spec promised is real and I verified it end to end — the
service knows nothing about its providers, a KR provider swap is genuinely a two-line change in
`container.ts`, and the error taxonomy stays coherent from provider to rendered row. No Critical
issues, and the key boundary and input validation both hold up. What stands between this and merge
is a ~40-line commit: two numeric guards that stop a shape surprise from rendering `₩NaN` as fact,
two hoists that de-duplicate the input-validation regex and the KRX envelope parser, and three
tests including the cross-market partial-failure case that the spec names as headline behavior.
The larger items — no logging anywhere, and a polling budget that exceeds Finnhub's free tier past
about 15 US symbols — should land immediately after, and the second of those is a defect in the
spec's reasoning that needs amending there too, not only in the code.
