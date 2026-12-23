import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// ============================================================
// Comprehensive RBAC & Security Verification Suite
// Covers: OWNER, AGENT, VIEWER across:
//   - Direct URL access via middleware
//   - Protected API endpoints (Settings, Team, AI, WhatsApp, API Keys, Security, Conversations, Contacts, School Visits)
//   - IDOR & role manipulation / privilege escalation attempts
//   - Deactivation & session revocation
//   - Database RLS & privilege-column migration checks
// ============================================================

type RoleState = {
  user: { id: string } | null;
  profile: {
    account_id: string;
    account_role: "owner" | "agent" | "viewer";
    is_active: boolean;
    session_revoked_at: string | null;
  } | null;
  sessionIssuedAtSec: number;
  conversationRow?: { id: string; assigned_agent_id: string | null } | null;
};

const state: RoleState = {
  user: { id: "user-owner" },
  profile: {
    account_id: "acct-1",
    account_role: "owner",
    is_active: true,
    session_revoked_at: null,
  },
  sessionIssuedAtSec: Math.floor(Date.now() / 1000),
  conversationRow: { id: "conv-1", assigned_agent_id: null },
};

function makeFakeJwt(iatSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ iat: iatSec })).toString("base64url");
  return `${header}.${payload}.sig`;
}

function makeSupabaseMock() {
  const from = (table: string) => {
    const chain = {
      select: () => chain,
      insert: () => chain,
      update: () => chain,
      delete: () => chain,
      eq: () => chain,
      is: () => chain,
      gt: () => chain,
      not: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => Promise.resolve({ data: [], error: null }),
      maybeSingle: () => {
        if (table === "profiles") return Promise.resolve({ data: state.profile, error: null });
        if (table === "accounts") {
          return Promise.resolve({
            data: state.profile ? { id: state.profile.account_id, name: "SRI SRI ACADEMY" } : null,
            error: null,
          });
        }
        if (table === "conversations") {
          return Promise.resolve({ data: state.conversationRow ?? null, error: null });
        }
        if (table === "school_visit_requests") {
          return Promise.resolve({
            data: { id: "visit-1", assigned_staff_id: null },
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      single: () => {
        if (table === "conversations") {
          return Promise.resolve({
            data: state.conversationRow ?? { id: "conv-1", assigned_agent_id: null },
            error: null,
          });
        }
        return Promise.resolve({ data: { id: "row-1" }, error: null });
      },
    };
    return chain;
  };

  return {
    auth: {
      getUser: async () => ({ data: { user: state.user }, error: null }),
      getSession: async () => ({
        data: { session: state.user ? { access_token: makeFakeJwt(state.sessionIssuedAtSec) } : null },
      }),
    },
    from,
    rpc: async () => ({ data: null, error: null }),
  };
}

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => makeSupabaseMock(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => makeSupabaseMock(),
}));

vi.mock("@/lib/auth/audit", () => ({
  recordAuditLog: vi.fn(async () => {}),
  recordLoginEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response("rate limited", { status: 429 }),
  RATE_LIMITS: {
    adminAction: {},
    whatsappAdmin: {},
    send: {},
    react: {},
    aiDraft: {},
    aiDraftAccount: {},
  },
}));

const { middleware } = await import("@/middleware");
const aiConfigRoute = await import("@/app/api/ai/config/route");
const whatsappConfigRoute = await import("@/app/api/whatsapp/config/route");
const apiKeysRoute = await import("@/app/api/account/api-keys/route");
const invitationsRoute = await import("@/app/api/account/invitations/route");
const membersPatchRoute = await import("@/app/api/account/members/[userId]/route");
const auditLogsRoute = await import("@/app/api/security/audit-logs/route");
const webhooksRoute = await import("@/app/api/security/webhooks/route");
const convAssignRoute = await import("@/app/api/conversations/[id]/assign/route");
const convDeleteRoute = await import("@/app/api/conversations/[id]/route");
const contactsExportRoute = await import("@/app/api/contacts/export/route");
const contactsBulkDeleteRoute = await import("@/app/api/contacts/bulk-delete/route");
const whatsappSendRoute = await import("@/app/api/whatsapp/send/route");
const schoolVisitByIdRoute = await import("@/app/api/school-visits/[id]/route");

function setCaller(
  role: "owner" | "agent" | "viewer",
  overrides: Partial<RoleState["profile"]> & { userId?: string } = {},
) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  state.user = { id: overrides.userId ?? `user-${role}` };
  state.profile = {
    account_id: "acct-1",
    account_role: role,
    is_active: overrides.is_active ?? true,
    session_revoked_at: overrides.session_revoked_at ?? null,
  };
  state.sessionIssuedAtSec = Math.floor(Date.now() / 1000);
  state.conversationRow = { id: "conv-1", assigned_agent_id: null };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("RBAC — Direct URL access via middleware", () => {
  const ownerOnlyUrls = [
    "https://app.test/settings",
    "https://app.test/settings?tab=whatsapp",
    "https://app.test/team",
    "https://app.test/agents",
    "https://app.test/status-ads",
    "https://app.test/broadcasts",
    "https://app.test/automations",
    "https://app.test/flows",
  ];

  it("allows OWNER onto all settings, team, and CRM URLs", async () => {
    setCaller("owner");
    for (const url of [...ownerOnlyUrls, "https://app.test/dashboard", "https://app.test/inbox"]) {
      const res = await middleware(new NextRequest(url));
      expect(res.status, url).toBe(200);
    }
  });

  it("blocks AGENT with HTTP 403 on Settings, Team Management, AI Agents, Broadcasts, Automations, Flows", async () => {
    setCaller("agent");
    for (const url of ownerOnlyUrls) {
      const res = await middleware(new NextRequest(url));
      expect(res.status, url).toBe(403);
    }
  });

  it("blocks VIEWER with HTTP 403 on Settings, Team Management, AI Agents, Broadcasts, Automations, Flows", async () => {
    setCaller("viewer");
    for (const url of ownerOnlyUrls) {
      const res = await middleware(new NextRequest(url));
      expect(res.status, url).toBe(403);
    }
  });

  it("allows VIEWER on Reports (/dashboard), Conversations (/inbox), Leads (/contacts), School Visits", async () => {
    setCaller("viewer");
    for (const url of [
      "https://app.test/dashboard",
      "https://app.test/inbox",
      "https://app.test/contacts",
      "https://app.test/school-visits",
    ]) {
      const res = await middleware(new NextRequest(url));
      expect(res.status, url).toBe(200);
    }
  });

  it("blocks deactivated users with 403 on API routes and redirects pages to /login?error=deactivated", async () => {
    setCaller("agent", { is_active: false });
    const apiRes = await middleware(new NextRequest("https://app.test/api/school-visits"));
    expect(apiRes.status).toBe(403);

    const pageRes = await middleware(new NextRequest("https://app.test/inbox"));
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("location")).toContain("/login?error=deactivated");
  });

  it("enforces session revocation on older JWT tokens", async () => {
    setCaller("agent", {
      session_revoked_at: new Date(Date.now() + 60_000).toISOString(),
    });
    const apiRes = await middleware(new NextRequest("https://app.test/api/school-visits"));
    expect(apiRes.status).toBe(401);

    const pageRes = await middleware(new NextRequest("https://app.test/inbox"));
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("location")).toContain("/login?error=session_revoked");
  });
});

describe("RBAC — API Endpoint Enforcement (OWNER vs AGENT vs VIEWER)", () => {
  it("denies AGENT and VIEWER with HTTP 403 across all OWNER-only endpoints", async () => {
    for (const role of ["agent", "viewer"] as const) {
      setCaller(role);

      expect((await aiConfigRoute.GET()).status).toBe(403);
      expect(
        (
          await aiConfigRoute.POST(
            new Request("https://app.test/api/ai/config", {
              method: "POST",
              body: JSON.stringify({ provider: "openai", model: "gpt-4o-mini" }),
            }),
          )
        ).status,
      ).toBe(403);

      expect((await whatsappConfigRoute.GET()).status).toBe(403);
      expect((await apiKeysRoute.GET()).status).toBe(403);
      expect((await invitationsRoute.GET()).status).toBe(403);
      expect(
        (
          await invitationsRoute.POST(
            new Request("https://app.test/api/account/invitations", {
              method: "POST",
              body: JSON.stringify({ role: "agent" }),
            }),
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await membersPatchRoute.PATCH(
            new Request("https://app.test/api/account/members/u-2", {
              method: "PATCH",
              body: JSON.stringify({ role: "owner" }),
            }),
            { params: Promise.resolve({ userId: "u-2" }) },
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await membersPatchRoute.DELETE(
            new Request("https://app.test/api/account/members/u-2", {
              method: "DELETE",
            }),
            { params: Promise.resolve({ userId: "u-2" }) },
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await auditLogsRoute.GET(
            new Request("https://app.test/api/security/audit-logs"),
          )
        ).status,
      ).toBe(403);

      expect((await webhooksRoute.GET()).status).toBe(403);

      expect(
        (
          await convAssignRoute.POST(
            new Request("https://app.test/api/conversations/conv-1/assign", {
              method: "POST",
              body: JSON.stringify({ assigned_agent_id: "u-2" }),
            }),
            { params: Promise.resolve({ id: "conv-1" }) },
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await convDeleteRoute.DELETE(
            new Request("https://app.test/api/conversations/conv-1", {
              method: "DELETE",
            }),
            { params: Promise.resolve({ id: "conv-1" }) },
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await contactsExportRoute.GET(
            new Request("https://app.test/api/contacts/export"),
          )
        ).status,
      ).toBe(403);

      expect(
        (
          await contactsBulkDeleteRoute.POST(
            new Request("https://app.test/api/contacts/bulk-delete", {
              method: "POST",
              body: JSON.stringify({ all: true }),
            }),
          )
        ).status,
      ).toBe(403);
    }
  });

  it("prevents OWNER from inviting or changing role to 'owner' or 'admin' via member endpoints (privilege escalation guard)", async () => {
    setCaller("owner");
    const invOwner = await invitationsRoute.POST(
      new Request("https://app.test/api/account/invitations", {
        method: "POST",
        body: JSON.stringify({ role: "owner" }),
      }),
    );
    expect(invOwner.status).toBe(400);

    const invAdmin = await invitationsRoute.POST(
      new Request("https://app.test/api/account/invitations", {
        method: "POST",
        body: JSON.stringify({ role: "admin" }),
      }),
    );
    expect(invAdmin.status).toBe(400);

    const promoteOwner = await membersPatchRoute.PATCH(
      new Request("https://app.test/api/account/members/u-2", {
        method: "PATCH",
        body: JSON.stringify({ role: "owner" }),
      }),
      { params: Promise.resolve({ userId: "u-2" }) },
    );
    expect(promoteOwner.status).toBe(400);
  });

  it("blocks VIEWER from sending WhatsApp messages or mutating school visits", async () => {
    setCaller("viewer");
    const sendRes = await whatsappSendRoute.POST(
      new Request("https://app.test/api/whatsapp/send", {
        method: "POST",
        body: JSON.stringify({
          conversation_id: "conv-1",
          message_type: "text",
          content_text: "Hello",
        }),
      }),
    );
    expect(sendRes.status).toBe(403);

    const visitPatchRes = await schoolVisitByIdRoute.PATCH(
      new Request("https://app.test/api/school-visits/visit-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "confirm" }),
      }),
      { params: Promise.resolve({ id: "visit-1" }) },
    );
    expect(visitPatchRes.status).toBe(403);
  });

  it("prevents AGENT IDOR access on conversations assigned to another agent", async () => {
    setCaller("agent", { userId: "agent-1" });
    state.conversationRow = { id: "conv-other", assigned_agent_id: "agent-2" };

    const sendRes = await whatsappSendRoute.POST(
      new Request("https://app.test/api/whatsapp/send", {
        method: "POST",
        body: JSON.stringify({
          conversation_id: "conv-other",
          message_type: "text",
          content_text: "Unauthorized reply",
        }),
      }),
    );
    expect(sendRes.status).toBe(403);
  });

  it("blocks AGENT from reassigning school visits or deleting school visits", async () => {
    setCaller("agent");
    const assignVisit = await schoolVisitByIdRoute.PATCH(
      new Request("https://app.test/api/school-visits/visit-1", {
        method: "PATCH",
        body: JSON.stringify({ action: "assign", assigned_staff_id: "agent-2" }),
      }),
      { params: Promise.resolve({ id: "visit-1" }) },
    );
    expect(assignVisit.status).toBe(403);

    const delVisit = await schoolVisitByIdRoute.DELETE(
      new Request("https://app.test/api/school-visits/visit-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "visit-1" }) },
    );
    expect(delVisit.status).toBe(403);
  });

  it("allows OWNER access to Audit Logs, Webhooks, and API Keys endpoints", async () => {
    setCaller("owner");
    expect(
      (
        await auditLogsRoute.GET(
          new Request("https://app.test/api/security/audit-logs"),
        )
      ).status,
    ).toBe(200);
    expect((await webhooksRoute.GET()).status).toBe(200);
    expect((await apiKeysRoute.GET()).status).toBe(200);
  });
});

describe("RBAC — Migration 063 Database & RLS Guarantees", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/063_rbac_security.sql"),
    "utf8",
  );

  it("prevents self-updating role, account_id, or is_active in enforce_profile_privilege_columns", () => {
    expect(sql).toMatch(/NEW\.account_role IS DISTINCT FROM OLD\.account_role/);
    expect(sql).toMatch(/NEW\.is_active IS DISTINCT FROM OLD\.is_active/);
    expect(sql).toMatch(/NEW\.session_revoked_at IS DISTINCT FROM OLD\.session_revoked_at/);
  });

  it("enforces active status in is_account_member and protects primary owner in team RPCs", () => {
    expect(sql).toMatch(/AND p\.is_active = true/);
    expect(sql).toMatch(/The primary owner cannot be demoted/);
    expect(sql).toMatch(/The primary owner cannot be deactivated/);
    expect(sql).toMatch(/Cannot remove the primary account owner/);
  });

  it("restricts sensitive config & security tables to OWNER-only RLS policies", () => {
    for (const table of [
      "whatsapp_config",
      "ai_configs",
      "api_keys",
      "webhook_endpoints",
      "audit_logs",
      "login_history",
    ]) {
      expect(sql).toMatch(
        new RegExp(`CREATE POLICY ${table}_select ON public\\.${table}[\\s\\S]*?is_account_member\\(account_id, 'owner'\\)`),
      );
    }
  });
});
