import type { Db } from '../../../db/client'
import { searchSymbols } from '../../../db/symbol-master'
import {
  addToWatchlist,
  listWatchlist,
  removeFromWatchlist,
  reorderWatchlist,
} from '../../../db/watchlist'
import { describeError } from '../../../lib/log'
import { ALLOWED_SYMBOL, inferMarket, normalizeSymbol } from '../../../lib/symbols'

async function readJson(request: Request): Promise<unknown | undefined> {
  try {
    return await request.json()
  } catch (error) {
    console.warn('[watchlist] 요청 본문을 JSON으로 읽지 못했습니다', {
      method: request.method,
      error: describeError(error),
    })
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
