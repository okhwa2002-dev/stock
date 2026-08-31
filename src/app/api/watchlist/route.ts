import { getDb } from '../../../db/client'
import { handleAddWatchlist, handleListWatchlist } from './handlers'

export const dynamic = 'force-dynamic'

export function GET(): Response {
  return handleListWatchlist(getDb())
}

export function POST(request: Request): Promise<Response> {
  return handleAddWatchlist(request, getDb())
}
