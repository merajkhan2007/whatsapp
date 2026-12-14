// ============================================================
// Account role helpers — pure, unit-testable, no I/O.
//
// Primary CRM roles: owner > agent > viewer (with legacy `admin`
// preserved in the Postgres enum solely for schema compatibility).
// Predicates (`canManageMembers`, `canEditSettings`, …) are the
// single source of truth for "what can this role do?" — both
// API route guards and UI gates call them rather than open-coding
// role checks.
// ============================================================

export type AccountRole = "owner" | "admin" | "agent" | "viewer";

/** The three active primary roles exposed in Team Management & RBAC. */
export type PrimaryRole = "owner" | "agent" | "viewer";

/** Ordered list of every valid role, lowest privilege first. */
export const ACCOUNT_ROLES: readonly AccountRole[] = [
  "viewer",
  "agent",
  "admin",
  "owner",
] as const;

/** Roles assignable when inviting or updating team members. */
export const TEAM_ASSIGNABLE_ROLES: readonly ("agent" | "viewer")[] = [
  "agent",
  "viewer",
] as const;

/**
 * Numeric rank of a role. Higher = more privileged. Mirrors the
 * CASE expression in `is_account_member` so JS/SQL stay aligned.
 */
export function roleRank(role: AccountRole): number {
  switch (role) {
    case "owner":
      return 4;
    case "admin":
      return 3;
    case "agent":
      return 2;
    case "viewer":
      return 1;
  }
}

/**
 * True iff `role` is at least as privileged as `min`.
 */
export function hasMinRole(role: AccountRole, min: AccountRole): boolean {
  return roleRank(role) >= roleRank(min);
}

/** Type-narrow an unknown string into a valid `AccountRole`. */
export function isAccountRole(value: unknown): value is AccountRole {
  return (
    typeof value === "string" &&
    (ACCOUNT_ROLES as readonly string[]).includes(value)
  );
}

/** True iff the role is assignable to a team member (`agent` or `viewer`). */
export function isAssignableTeamRole(value: unknown): value is "agent" | "viewer" {
  return value === "agent" || value === "viewer";
}

// ============================================================
// Capability predicates
// ============================================================

/** OWNER-only: invite, remove, deactivate, change roles, manage team. */
export function canManageMembers(role: AccountRole): boolean {
  return role === "owner";
}

/**
 * OWNER-only: access and edit all Settings sections (General, Team,
 * OpenAI/AI, Knowledge Base, WhatsApp, API Keys, Webhooks, Security,
 * Billing, Audit Logs, Database/Backup).
 */
export function canEditSettings(role: AccountRole): boolean {
  return role === "owner";
}

/** OWNER-only: view audit logs, login history, and revoke member sessions. */
export function canViewAuditLogs(role: AccountRole): boolean {
  return role === "owner";
}

/** OWNER-only: assign or reassign conversations between team members. */
export function canAssignConversations(role: AccountRole): boolean {
  return role === "owner";
}

/** OWNER-only: delete contacts/leads, conversations, messages, or visits. */
export function canDeleteRecords(role: AccountRole): boolean {
  return role === "owner";
}

/** OWNER-only: export CRM data. */
export function canExportData(role: AccountRole): boolean {
  return role === "owner";
}

/**
 * OWNER & AGENT: send/reply WhatsApp messages, take over AI conversations,
 * update permitted leads/contacts, add internal notes, manage follow-ups,
 * update school visit statuses. Viewers are read-only.
 */
export function canSendMessages(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & AGENT: take over or resume AI conversations. */
export function canTakeOverAi(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & AGENT: add/edit internal notes on permitted contacts. */
export function canAddNotes(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & AGENT: update permitted lead/contact details. */
export function canEditLeads(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & AGENT: manage deals / follow-ups. */
export function canManageFollowUps(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & AGENT: update permitted school visit statuses. */
export function canUpdateSchoolVisits(role: AccountRole): boolean {
  return hasMinRole(role, "agent");
}

/** OWNER & VIEWER: view reports and dashboard analytics. */
export function canViewReports(role: AccountRole): boolean {
  return role === "owner" || role === "viewer";
}

/** VIEWER: read-only across authorized resources. */
export function canViewOnly(role: AccountRole): boolean {
  return role === "viewer";
}

/** OWNER-only: irreversible destructive account operations. */
export function canDeleteAccount(role: AccountRole): boolean {
  return role === "owner";
}

/** OWNER-only: transfer account ownership. */
export function canTransferOwnership(role: AccountRole): boolean {
  return role === "owner";
}
