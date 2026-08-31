import { getDb } from '../../../../db/client'
import { handleReorderWatchlist } from '../handlers'

export const dynamic = 'force-dynamic'

export function PATCH(request: Request): Promise<Response> {
  return handleReorderWatchlist(request, getDb())
}
