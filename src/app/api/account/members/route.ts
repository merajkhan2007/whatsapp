// ============================================================
// GET /api/account/members
//
// Lists members of the caller's account. Sensitive fields
// (email, active status, deactivated_at, last_login_at) are
// returned ONLY when the caller is OWNER. Non-owners only see
// active teammates (name + avatar + role + joined_at).
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { canManageMembers, isAccountRole } from "@/lib/auth/roles";
import type { AccountMember } from "@/types";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

interface ProfileRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  avatar_url: string | null;
  account_role: string;
  is_active?: boolean | null;
  deactivated_at?: string | null;
  last_login_at?: string | null;
  created_at: string;
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    const { data, error } = await ctx.supabase
      .from("profiles")
      .select(
        "user_id, full_name, email, avatar_url, account_role, is_active, deactivated_at, last_login_at, created_at",
      )
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[GET /api/account/members] fetch error:", error);
      return NextResponse.json(
        { error: t("account.members.loadFailed") },
        { status: 500 },
      );
    }

    const isOwner = canManageMembers(ctx.role);

    const members: AccountMember[] = (data as ProfileRow[]).flatMap((row) => {
      if (!isAccountRole(row.account_role)) return [];
      const active = row.is_active !== false;
      if (!isOwner && !active) return [];
      return [
        {
          user_id: row.user_id,
          full_name: row.full_name ?? "",
          email: isOwner ? row.email : null,
          avatar_url: row.avatar_url,
          role: row.account_role,
          is_active: active,
          deactivated_at: isOwner ? (row.deactivated_at ?? null) : null,
          last_login_at: isOwner ? (row.last_login_at ?? null) : null,
          joined_at: row.created_at,
        },
      ];
    });

    return NextResponse.json({ members });
  } catch (err) {
    return toErrorResponse(err);
  }
}
