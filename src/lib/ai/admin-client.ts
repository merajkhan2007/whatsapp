import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Lazy, shared service-role client for the AI auto-reply path and trusted
// server-side operations. Mirrors src/lib/flows/admin-client.ts and
// src/lib/automations/admin-client.ts.
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}

/**
 * Returns the service-role client when configured, otherwise falls back to
 * the caller's client (used in unit tests where SUPABASE_SERVICE_ROLE_KEY is
 * omitted and `ctx.supabase` is mocked).
 */
export function safeAdminDb(fallbackDb: SupabaseClient): SupabaseClient {
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return supabaseAdmin()
  }
  return fallbackDb
}
