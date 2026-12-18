import { NextResponse, type NextRequest } from 'next/server';
import { appMode, stageConfig } from './lib/stage/config';
import { stageClient } from './lib/stage/client';

export async function proxy(request: NextRequest) {
  const mode = appMode();
  if (mode === 'telegram-ingress') return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const config = stageConfig();
  const stagingRoute = request.nextUrl.pathname === '/stage' || request.nextUrl.pathname.startsWith('/stage/');
  if (!stagingRoute) {
    if (mode === 'demo') return NextResponse.next();
    const response = NextResponse.redirect(new URL('/stage', config?.origin ?? request.url));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  let response = NextResponse.next({ request });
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
