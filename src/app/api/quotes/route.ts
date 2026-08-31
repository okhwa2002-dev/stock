import { getQuoteService } from '../../../server/container'
import { handleQuotesRequest } from './handler'

export const dynamic = 'force-dynamic'

export function GET(request: Request): Promise<Response> {
  return handleQuotesRequest(request, getQuoteService())
}
