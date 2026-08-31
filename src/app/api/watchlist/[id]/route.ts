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
