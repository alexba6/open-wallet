import { type NextRequest, NextResponse } from 'next/server';

/** Header through which the requested path reaches the server components. */
export const PATHNAME_HEADER = 'x-open-wallet-pathname';

/**
 * Carries the current path to the layouts.
 *
 * A layout does not know the requested URL: without this, the redirect to the identity
 * provider would always bring the user back to the home page, whatever page they were
 * after.
 *
 * Deliberately nothing else here: the Next documentation recalls that a proxy must not
 * carry authorization. The session check stays in the layout, which queries the API.
 */
export function proxy(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.set(PATHNAME_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Neither the API routes (proxied to Nest) nor static files.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
