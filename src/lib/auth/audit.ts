import { headers } from 'next/headers';
import { supabaseAdmin } from '@/lib/ai/admin-client';

export type AuditAction =
  | 'auth.login'
  | 'auth.logout'
  | 'auth.login_blocked_deactivated'
  | 'team.role_changed'
  | 'team.invitation_created'
  | 'team.invitation_revoked'
  | 'team.invitation_accepted'
  | 'team.member_deactivated'
  | 'team.member_reactivated'
  | 'team.member_removed'
  | 'lead.deleted'
  | 'leads.bulk_deleted'
  | 'conversation.assigned'
  | 'conversation.unassigned'
  | 'conversation.deleted'
  | 'settings.updated'
  | 'integration.whatsapp_updated'
  | 'integration.ai_updated'
  | 'integration.knowledge_updated'
  | 'integration.webhook_updated'
  | 'api_key.created'
  | 'api_key.revoked'
  | 'data.exported'
  | 'security.session_revoked';

export type LoginEventType =
  | 'login'
  | 'logout'
  | 'session_revoked'
  | 'login_blocked_deactivated';

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

async function extractRequestMeta(request?: Request | null): Promise<RequestMeta> {
  try {
    if (request) {
      const forwarded = request.headers.get('x-forwarded-for');
      const realIp = request.headers.get('x-real-ip');
      const ipAddress =
        forwarded?.split(',')[0]?.trim() || realIp?.trim() || null;
      const userAgent = request.headers.get('user-agent')?.slice(0, 500) ?? null;
      return { ipAddress, userAgent };
    }
    const h = await headers();
    const forwarded = h.get('x-forwarded-for');
    const realIp = h.get('x-real-ip');
    const ipAddress =
      forwarded?.split(',')[0]?.trim() || realIp?.trim() || null;
    const userAgent = h.get('user-agent')?.slice(0, 500) ?? null;
    return { ipAddress, userAgent };
  } catch {
    return { ipAddress: null, userAgent: null };
  }
}

export interface RecordAuditParams {
  accountId: string;
  actorUserId: string | null;
  actorRole?: string | null;
  action: AuditAction;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  request?: Request | null;
}

/**
 * Append an immutable RBAC/security audit event using the service-role client.
 * Never throws so an unexpected telemetry blip cannot crash an authorized API
 * response, while logging failures prominently on the server.
 */
export async function recordAuditLog(params: RecordAuditParams): Promise<void> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return;
  }
  try {
    const meta = await extractRequestMeta(params.request);
    const admin = supabaseAdmin();
    const { error } = await admin.from('audit_logs').insert({
      account_id: params.accountId,
      actor_user_id: params.actorUserId,
      actor_role: params.actorRole ?? null,
      action: params.action,
      resource_type: params.resourceType,
      resource_id: params.resourceId ?? null,
      metadata: params.metadata ?? {},
      ip_address: meta.ipAddress,
      user_agent: meta.userAgent,
    });
    if (error) {
      console.error('[audit] insert error:', error);
    }
  } catch (err) {
    console.error('[audit] unexpected error:', err);
  }
}

export interface RecordLoginEventParams {
  accountId: string;
  userId: string;
  eventType: LoginEventType;
  request?: Request | null;
}

/**
 * Record a login / logout / revocation / blocked-login event in `login_history`
 * and refresh `profiles.last_login_at` on successful login.
 */
export async function recordLoginEvent(
  params: RecordLoginEventParams,
): Promise<void> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    return;
  }
  try {
    const meta = await extractRequestMeta(params.request);
    const admin = supabaseAdmin();
    const { error } = await admin.from('login_history').insert({
      account_id: params.accountId,
      user_id: params.userId,
      event_type: params.eventType,
      ip_address: meta.ipAddress,
      user_agent: meta.userAgent,
    });
    if (error) {
      console.error('[login_history] insert error:', error);
    }

    if (params.eventType === 'login') {
      const { error: upErr } = await admin
        .from('profiles')
        .update({ last_login_at: new Date().toISOString() })
        .eq('user_id', params.userId);
      if (upErr) {
        console.error('[login_history] last_login_at update error:', upErr);
      }
    }
  } catch (err) {
    console.error('[login_history] unexpected error:', err);
  }
}
