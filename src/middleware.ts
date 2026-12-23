import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const OWNER_ONLY_PAGE_PREFIXES = [
  '/settings',
  '/team',
  '/agents',
  '/status-ads',
  '/broadcasts',
  '/automations',
  '/flows',
]

const OWNER_ONLY_API_PREFIXES = [
  '/api/account/invitations',
  '/api/account/api-keys',
  '/api/account/team-activity',
  '/api/account/transfer-ownership',
  '/api/security',
  '/api/status-ads',
  '/api/ai/config',
  '/api/ai/knowledge',
  '/api/ai/test',
  '/api/ai/usage',
  '/api/whatsapp/config',
  '/api/whatsapp/templates/submit',
  '/api/whatsapp/templates/sync',
  '/api/contacts/export',
  '/api/contacts/bulk-delete',
]

function extractJwtIssuedAtMs(token: string | undefined): number | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as { iat?: unknown }
    return typeof payload.iat === 'number' && Number.isFinite(payload.iat)
      ? payload.iat * 1000
      : null
  } catch {
    return null
  }
}

function forbiddenHtmlResponse() {
  return new NextResponse(
    `<!doctype html><html><head><meta charset="utf-8"/><title>403 Forbidden</title></head><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f8fafc;color:#0f172a;"><div style="max-width:440px;padding:32px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;text-align:center;"><h1 style="margin:0 0 8px;font-size:20px;">403 — Access Denied</h1><p style="margin:0 0 20px;color:#475569;font-size:14px;">This page is restricted to the workspace Owner.</p><a href="/inbox" style="display:inline-block;padding:8px 16px;background:#4f46e5;color:#fff;border-radius:8px;text-decoration:none;font-size:14px;">Go to Inbox</a></div></body></html>`,
    {
      status: 403,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    },
  )
}

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  const pathname = request.nextUrl.pathname

  // Resolve active status, role & session revocation when running with a full Supabase client
  let profileRole: string | null = null
  if (user && typeof supabase.from === 'function') {
    const { data: profile } = await supabase
      .from('profiles')
      .select('account_role, is_active, session_revoked_at')
      .eq('user_id', user.id)
      .maybeSingle()

    if (profile) {
      profileRole = (profile.account_role as string | null) ?? null

      if (profile.is_active === false) {
        if (pathname.startsWith('/api/')) {
          return withRefreshedCookies(
            NextResponse.json(
              { error: 'Account deactivated' },
              { status: 403 },
            ),
          )
        }
        if (pathname !== '/login') {
          const url = request.nextUrl.clone()
          url.pathname = '/login'
          url.search = '?error=deactivated'
          return withRefreshedCookies(NextResponse.redirect(url))
        }
      }

      if (
        profile.session_revoked_at &&
        typeof supabase.auth.getSession === 'function'
      ) {
        const revokedMs = new Date(profile.session_revoked_at as string).getTime()
        if (Number.isFinite(revokedMs)) {
          const { data: sessionData } = await supabase.auth.getSession()
          const iatMs = extractJwtIssuedAtMs(sessionData?.session?.access_token)
          if (iatMs !== null && iatMs <= revokedMs) {
            if (pathname.startsWith('/api/')) {
              return withRefreshedCookies(
                NextResponse.json({ error: 'Session revoked' }, { status: 401 }),
              )
            }
            if (pathname !== '/login') {
              const url = request.nextUrl.clone()
              url.pathname = '/login'
              url.search = '?error=session_revoked'
              return withRefreshedCookies(NextResponse.redirect(url))
            }
          }
        }
      }
    }
  }

  // Auth pages - redirect to dashboard/inbox if already logged in.
  if (user && (
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (pathname === '/login' || pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = profileRole === 'agent' ? '/inbox' : '/dashboard'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  // Every top-level route under src/app/(dashboard)/ belongs here.
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/contacts',
    '/school-visits',
    '/pipelines',
    '/broadcasts',
    '/automations',
    '/flows',
    '/agents',
    '/status-ads',
    '/notifications',
    '/team',
    '/settings',
  ]
  if (!user && protectedPaths.some(path => pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Enforce OWNER-only pages directly at the edge (HTTP 403)
  if (
    user &&
    profileRole !== null &&
    profileRole !== 'owner' &&
    OWNER_ONLY_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return withRefreshedCookies(forbiddenHtmlResponse())
  }

  // Agents do not have access to Reports/Dashboard overview -> return 403 or redirect to Inbox
  if (user && profileRole === 'agent' && pathname.startsWith('/dashboard')) {
    const url = request.nextUrl.clone()
    url.pathname = '/inbox'
    url.search = ''
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Enforce OWNER-only API prefixes when role is known
  if (
    user &&
    profileRole !== null &&
    profileRole !== 'owner' &&
    OWNER_ONLY_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    )
  }

  // API routes that need auth (not webhooks)
  if (!user && pathname.startsWith('/api/whatsapp/') &&
      !pathname.includes('/webhook')) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
