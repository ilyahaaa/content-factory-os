import { NextResponse, type NextRequest } from 'next/server';
import { appMode, stageConfig } from './lib/stage/config';
import { stageClient } from './lib/stage/client';

export async function proxy(request: NextRequest) {
  const stagingRoute = request.nextUrl.pathname === '/stage' || request.nextUrl.pathname.startsWith('/stage/');
  if (!stagingRoute) {
    if (appMode() === 'demo') return NextResponse.next();
    return NextResponse.redirect(new URL('/stage', request.url));
  }

  let response = NextResponse.next({ request });
  const config = stageConfig();
  if (config) {
    const client = stageClient(config, {
      getAll: () => request.cookies.getAll(),
      setAll: cookies => {
        for (const { name, value } of cookies) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
      },
    });
    // Refresh an expired session before Server Components read their request cookies.
    // Authorization is repeated in the page/action and at the database.
    try {
      await client.auth.getUser();
    } catch {
      // The protected route handles provider outages without serving workspace data.
    }
  }
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  matcher: ['/', '/content-studio', '/calendar', '/ai-team', '/analytics', '/brand-brain', '/settings', '/stage/:path*'],
};
