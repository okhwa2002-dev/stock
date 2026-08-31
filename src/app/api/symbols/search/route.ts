import { getDb } from '../../../../db/client'
import { handleSearchSymbols } from '../../watchlist/handlers'

export const dynamic = 'force-dynamic'

export function GET(request: Request): Response {
  return handleSearchSymbols(request, getDb())
}
