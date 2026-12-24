import { handleSymbolNewsRequest } from '@/src/lib/news/route';

/** Stored stories for one ticker. Reads the database only. */
export async function GET(
  request: Request,
  context: { params: Promise<{ symbol: string }> },
) {
  const { symbol } = await context.params;
  return handleSymbolNewsRequest(symbol, {}, new URL(request.url).searchParams.get('view'));
}
