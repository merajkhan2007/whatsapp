// ============================================================
// /api/account/members/[userId]
//
//   PATCH  — OWNER-only: change member role ('agent' | 'viewer'),
//            deactivate/reactivate account (`is_active`), or revoke
//            sessions (`action: 'revoke_sessions'`).
//   DELETE — OWNER-only: remove a member and revoke their sessions.
// ============================================================

import { NextResponse } from "next/server";
import type { PostgrestError } from "@supabase/supabase-js";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/ai/admin-client";
import { isAssignableTeamRole } from "@/lib/auth/roles";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

function rpcErrorToResponse(err: PostgrestError): NextResponse {
  if (err.code === "42501") {
    return NextResponse.json({ error: err.message }, { status: 403 });
  }
  if (err.code === "22023") {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  console.error("[members route] unexpected RPC error:", err);
  return NextResponse.json(
    { error: t("account.members.updateFailed") },
    { status: 500 },
  );
}

async function revokeSupabaseAuthSessions(userId: string): Promise<void> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return;
  }
  try {
    await supabaseAdmin().auth.admin.signOut(userId, "global");
  } catch (err) {
    console.warn("[members] auth.admin.signOut failed:", err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const ctx = await requireRole("owner");

    const limit = checkRateLimit(
      `admin:memberRole:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { userId } = await params;

    const body = (await request.json().catch(() => null)) as {
      role?: unknown;
      is_active?: unknown;
      action?: unknown;
    } | null;

    if (body?.action === "revoke_sessions") {
      const { error } = await ctx.supabase.rpc("revoke_member_sessions", {
        p_user_id: userId,
      });
      if (error) return rpcErrorToResponse(error);
      await revokeSupabaseAuthSessions(userId);
      return NextResponse.json({ ok: true });
    }

    if (typeof body?.is_active === "boolean") {
      const { error } = await ctx.supabase.rpc("set_member_active_status", {
        p_user_id: userId,
        p_is_active: body.is_active,
      });
      if (error) return rpcErrorToResponse(error);
      if (!body.is_active) {
        await revokeSupabaseAuthSessions(userId);
      }
      return NextResponse.json({ ok: true });
    }

    const role = body?.role;
    if (role === "owner") {
      return NextResponse.json(
        { error: t("account.members.useTransferOwnership") },
        { status: 400 },
      );
    }

    if (!isAssignableTeamRole(role)) {
      return NextResponse.json(
        { error: t("account.members.roleInvalid") },
        { status: 400 },
      );
    }

    const { error } = await ctx.supabase.rpc("set_member_role", {
      p_user_id: userId,
      p_new_role: role,
    });

    if (error) return rpcErrorToResponse(error);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const ctx = await requireRole("owner");

    const limit = checkRateLimit(
      `admin:memberRemove:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { userId } = await params;

    const { data, error } = await ctx.supabase.rpc("remove_account_member", {
      p_user_id: userId,
    });

    if (error) return rpcErrorToResponse(error);

    await revokeSupabaseAuthSessions(userId);

    return NextResponse.json({ ok: true, newPersonalAccountId: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
