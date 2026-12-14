'use client';

import { useCallback, useEffect, useState } from 'react';
import { History, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingsPanelHead } from './settings-panel-head';
import type { AuditLogEntry, LoginHistoryEntry } from '@/types';

interface MemberSummary {
  user_id: string;
  full_name: string | null;
  email: string | null;
  account_role: string;
}

const ACTION_OPTIONS = [
  { value: 'all', label: 'All events' },
  { value: 'auth.login', label: 'Logins' },
  { value: 'auth.logout', label: 'Logouts' },
  { value: 'team.role_changed', label: 'Role changes' },
  { value: 'team.invitation_created', label: 'Invitations sent' },
  { value: 'team.invitation_accepted', label: 'Invitations accepted' },
  { value: 'team.member_deactivated', label: 'Account deactivations' },
  { value: 'team.member_reactivated', label: 'Account reactivations' },
  { value: 'team.member_removed', label: 'Member removals' },
  { value: 'lead.deleted', label: 'Lead deletions' },
  { value: 'leads.bulk_deleted', label: 'Bulk lead deletions' },
  { value: 'conversation.assigned', label: 'Conversation assignments' },
  { value: 'settings.updated', label: 'Settings changes' },
  { value: 'integration.whatsapp_updated', label: 'WhatsApp config changes' },
  { value: 'integration.ai_updated', label: 'AI/OpenAI config changes' },
  { value: 'integration.webhook_updated', label: 'Webhook changes' },
  { value: 'data.exported', label: 'Data exports' },
  { value: 'security.session_revoked', label: 'Session revocations' },
];

export function AuditLogsPanel() {
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);
  const [membersMap, setMembersMap] = useState<Record<string, MemberSummary>>({});
  const [actionFilter, setActionFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'audit' | 'logins'>('audit');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (actionFilter !== 'all') qs.set('action', actionFilter);
      const res = await fetch(`/api/security/audit-logs?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || 'Failed to load audit logs');
        return;
      }
      const data = (await res.json()) as {
        auditLogs: AuditLogEntry[];
        loginHistory: LoginHistoryEntry[];
        members: MemberSummary[];
      };
      setAuditLogs(data.auditLogs ?? []);
      setLoginHistory(data.loginHistory ?? []);
      const map: Record<string, MemberSummary> = {};
      for (const m of data.members ?? []) {
        map[m.user_id] = m;
      }
      setMembersMap(map);
    } catch {
      toast.error('Network error while loading audit logs');
    } finally {
      setLoading(false);
    }
  }, [actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const actorLabel = (userId: string | null) => {
    if (!userId) return 'System';
    const m = membersMap[userId];
    return m?.full_name || m?.email || userId.slice(0, 8);
  };

  return (
    <section className="max-w-4xl animate-in fade-in-50 duration-200 space-y-5">
      <SettingsPanelHead
        title="Audit logs & login history"
        description="Track security-sensitive events, role updates, invitations, session revocations, exports, and sign-in history."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={view === 'audit' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setView('audit')}
          >
            <ShieldCheck className="mr-1.5 size-4" />
            Audit Trail ({auditLogs.length})
          </Button>
          <Button
            type="button"
            variant={view === 'logins' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setView('logins')}
          >
            <History className="mr-1.5 size-4" />
            Login History ({loginHistory.length})
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {view === 'audit' && (
            <Select
              value={actionFilter}
              onValueChange={(v) => v && setActionFilter(v)}
            >
              <SelectTrigger className="w-56 bg-card border-border">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACTION_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadLogs}
            disabled={loading}
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {loading ? (
        <Card>
          <CardContent className="flex items-center justify-center py-12">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </CardContent>
        </Card>
      ) : view === 'audit' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Security & RBAC Audit Trail</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {auditLogs.length === 0 ? (
              <p className="px-6 py-8 text-sm text-muted-foreground">
                No audit events recorded for this filter yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {auditLogs.map((log) => (
                  <li
                    key={log.id}
                    className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {log.action}
                        </Badge>
                        <span className="text-sm font-medium text-foreground">
                          {actorLabel(log.actor_user_id)}
                        </span>
                        {log.actor_role && (
                          <span className="text-xs uppercase text-muted-foreground">
                            ({log.actor_role})
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        Resource: {log.resource_type}
                        {log.resource_id ? ` · ${log.resource_id}` : ''}
                        {Object.keys(log.metadata ?? {}).length > 0
                          ? ` · ${JSON.stringify(log.metadata)}`
                          : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
                      <div>{new Date(log.created_at).toLocaleString()}</div>
                      {log.ip_address && (
                        <div className="font-mono text-[11px]">IP: {log.ip_address}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Authentication & Session History</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loginHistory.length === 0 ? (
              <p className="px-6 py-8 text-sm text-muted-foreground">
                No login history recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {loginHistory.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant="outline"
                          className={
                            item.event_type === 'login_blocked_deactivated' ||
                            item.event_type === 'session_revoked'
                              ? 'border-destructive/40 text-destructive'
                              : ''
                          }
                        >
                          {item.event_type}
                        </Badge>
                        <span className="text-sm font-medium text-foreground">
                          {actorLabel(item.user_id)}
                        </span>
                      </div>
                      {item.user_agent && (
                        <p className="truncate text-xs text-muted-foreground">
                          {item.user_agent}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
                      <div>{new Date(item.created_at).toLocaleString()}</div>
                      {item.ip_address && (
                        <div className="font-mono text-[11px]">IP: {item.ip_address}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
