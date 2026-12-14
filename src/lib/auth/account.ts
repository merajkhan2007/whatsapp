// ============================================================
// Server-side account context — for API routes and server
// components. Reads the caller's profile + account in one round
// trip and verifies active status, session revocation & role.
// ============================================================

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { hasMinRole, isAccountRole, type AccountRole } from "./roles";
import { getT } from "@/lib/i18n/translate";

const t = getT("LibErrors.auth");

export class UnauthorizedError extends Error {
  readonly status = 401 as const;
  constructor(message = t("unauthorized")) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403 as const;
  constructor(message = t("forbidden")) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[toErrorResponse] uncategorized error:", err);
  return NextResponse.json({ error: t("internal") }, { status: 500 });
}

export interface AccountContext {
  /** Supabase SSR client, RLS scoped to the calling user. */
  supabase: SupabaseClient;
  /** `auth.uid()` for the caller. Always defined when this resolves. */
  userId: string;
  /** Caller's account_id from their profile row. */
  accountId: string;
  /** Caller's role within their account. */
  role: AccountRole;
  /** Whether the caller's account profile is active. */
  isActive: boolean;
  /** Lightweight account meta — id + name. */
  account: { id: string; name: string };
}

/**
 * Decode the `iat` (issued-at, seconds) claim from an already-verified JWT
 * access token. Returns null when unavailable or malformed.
 */
export function extractJwtIssuedAtMs(accessToken: string | null | undefined): number | null {
  if (!accessToken || typeof accessToken !== "string") return null;
  const parts = accessToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as { iat?: unknown };
    return typeof payload.iat === "number" && Number.isFinite(payload.iat)
      ? payload.iat * 1000
      : null;
  } catch {
    return null;
  }
}

/**
 * Resolve the caller's user + account + role + active status.
 *
 * Throws `UnauthorizedError` if there's no valid/non-revoked session.
 * Throws `ForbiddenError` if the user is deactivated or not linked.
 */
export async function getCurrentAccount(): Promise<AccountContext> {
  const supabase = await createClient();

  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user) {
    throw new UnauthorizedError();
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("account_id, account_role, is_active, session_revoked_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[getCurrentAccount] profile fetch error:", error);
    throw new ForbiddenError(t("loadContext"));
  }
  if (!data || !data.account_id || !data.account_role) {
    throw new ForbiddenError(t("notLinked"));
  }
  if (data.is_active === false) {
    throw new ForbiddenError(
      "Your account has been deactivated. Contact the workspace owner.",
    );
  }
  if (!isAccountRole(data.account_role)) {
    throw new ForbiddenError(`Unknown account role: ${data.account_role}`);
  }

  // Enforce server-side session revocation if `session_revoked_at` is set.
  if (
    data.session_revoked_at &&
    typeof supabase.auth.getSession === "function"
  ) {
    const revokedAtMs = new Date(data.session_revoked_at as string).getTime();
    if (Number.isFinite(revokedAtMs)) {
      const { data: sessionData } = await supabase.auth.getSession();
      const issuedAtMs = extractJwtIssuedAtMs(
        sessionData?.session?.access_token,
      );
      if (issuedAtMs !== null && issuedAtMs <= revokedAtMs) {
        throw new UnauthorizedError(
          "Your session has been revoked. Please sign in again.",
        );
      }
    }
  }

  const { data: account, error: accountErr } = await supabase
    .from("accounts")
    .select("id, name")
    .eq("id", data.account_id)
    .maybeSingle();

  if (accountErr) {
    console.error("[getCurrentAccount] account fetch error:", accountErr);
    throw new ForbiddenError(t("loadContext"));
  }
  if (!account) {
    throw new ForbiddenError(t("notLinked"));
  }

  return {
    supabase,
    userId: user.id,
    accountId: data.account_id,
    role: data.account_role,
    isActive: data.is_active !== false,
    account: { id: account.id, name: account.name },
  };
}

/**
 * Resolve the caller's account context and enforce a minimum role.
 */
export async function requireRole(min: AccountRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinRole(ctx.role, min)) {
    throw new ForbiddenError(
      t("requiresRole", { min: t(`roleNames.${min}`) }),
    );
  }
  return ctx;
}

/**
 * Shorthand for OWNER-only endpoints and settings sections.
 */
export async function requireOwner(): Promise<AccountContext> {
  return requireRole("owner");
}

/**
 * Verify the caller can access a given conversation inside their workspace.
 * Owners and Viewers can read any conversation in their account (Viewers are
 * blocked from writes elsewhere); Agents can access conversations assigned to
 * them or currently unassigned (AI queue), preventing IDOR across agents.
 */
export async function assertConversationAccess(
  ctx: AccountContext,
  conversationId: string,
): Promise<{ id: string; assigned_agent_id: string | null }> {
  const { data: conv, error } = await ctx.supabase
    .from("conversations")
    .select("id, assigned_agent_id")
    .eq("id", conversationId)
    .eq("account_id", ctx.accountId)
    .maybeSingle();

  if (error) {
    throw new ForbiddenError("Unable to verify conversation access");
  }
  if (!conv) {
    throw new ForbiddenError("Conversation not found or access denied");
  }

  if (ctx.role === "agent") {
    const assigned = (conv.assigned_agent_id as string | null) ?? null;
    if (assigned !== null && assigned !== ctx.userId) {
      throw new ForbiddenError(
        "This conversation is assigned to another team member",
      );
    }
  }

  return {
    id: conv.id as string,
    assigned_agent_id: (conv.assigned_agent_id as string | null) ?? null,
  };
}
