# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

위 파일에 아키텍처, 명령, 계층 경계, 어기면 조용히 깨지는 제약, 외부 API의 함정이 들어 있다.
도구에 상관없이 적용되는 내용이라 그쪽에 두었다. 아래는 Claude Code에서만 의미가 있는 것들이다.

## 문서 배치

- `docs/superpowers/specs/` — 설계 문서. **구속력 있는 권위는 스펙이다.**
- `docs/superpowers/plans/` — 구현 계획. 스펙을 구현하기 위한 논거일 뿐이며, **틀린 것으로 판명된
  부분이 있다.** 계획과 코드가 다르면 스펙을 보고 판단한다. 계획이 지시했다는 이유만으로
  코드를 계획에 맞추지 말 것.
- `docs/superpowers/reviews/` — 최종 리뷰와 그 재리뷰. 병합 전으로 미룬 개선 항목 30건의 분류와
  미해결 결정이 여기 있다. **2단계 계획은 여기서 시작한다.**

## 계획이 틀렸던 지점

리뷰에서 발견해 고친 것들이다. 계획 문서에는 여전히 옛 코드가 적혀 있으므로, 계획을 그대로
베끼면 되살아난다.

- `reorderWatchlist`는 이제 테이블 **전체에 대해 전역적**이다 — 목록에 없는 행을 기존 상대 순서로
  뒤에 붙이고, 중복을 접고, 없는 id는 버린다. 호출부에 완전성 검증을 추가하지 말 것.
- `QuoteRow`는 `hasError` prop을 받는다. 이게 없으면 `/api/quotes`가 통째로 실패할 때 모든 행이
  영원히 "불러오는 중…"에 머문다. `WatchlistTable`을 다시 쓸 일이 있으면 이 prop을 유지한다.
- 폴링 백오프는 `rate-limited` 실패 **또는 `freshness: 'realtime'`인 stale 시세**일 때만 신호한다.
  stale한 `previous-close`로는 신호하지 않는다 — 그러면 국내 장애가 멀쩡한 미국 실시간 시세까지
  느리게 만든다.
- 드래그의 `onDragStart`는 `dataTransfer.setData`를 호출한다. 값은 읽히지 않지만 **호출 자체가
  드래그를 무장시킨다** — Firefox는 이게 없으면 `drop`을 발생시키지 않는다. 죽은 코드로 보고
  지우지 말 것.

## 커밋

Conventional Commits를 쓰고, 메시지 마지막 줄은 항상 다음이다:

```
Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
```
