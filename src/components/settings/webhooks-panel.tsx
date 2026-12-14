'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, Plus, Trash2, Webhook } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsPanelHead } from './settings-panel-head';

interface WebhookRow {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  active: boolean;
  created_at: string;
}

export function WebhooksPanel() {
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [newSecret, setNewSecret] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/security/webhooks', { cache: 'no-store' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || 'Failed to load webhooks');
        return;
      }
      const data = (await res.json()) as { webhooks: WebhookRow[] };
      setWebhooks(data.webhooks ?? []);
    } catch {
      toast.error('Network error loading webhooks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/security/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          description: description.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Failed to add webhook');
        return;
      }
      setUrl('');
      setDescription('');
      setNewSecret(data.secret ?? null);
      toast.success('Webhook endpoint created');
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(row: WebhookRow) {
    const res = await fetch(`/api/security/webhooks/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !row.active }),
    });
    if (!res.ok) {
      toast.error('Failed to update webhook status');
      return;
    }
    await load();
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/security/webhooks/${id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      toast.error('Failed to delete webhook');
      return;
    }
    toast.success('Webhook endpoint deleted');
    await load();
  }

  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200 space-y-5">
      <SettingsPanelHead
        title="Webhooks & integrations"
        description="Configure outbound webhook endpoints for CRM and WhatsApp events. Owner-only access."
      />

      {newSecret && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-xs font-medium text-foreground">
                Signing secret (shown once — copy it now):
              </p>
              <code className="block truncate text-xs text-muted-foreground">
                {newSecret}
              </code>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(newSecret);
                toast.success('Secret copied');
              }}
            >
              <Copy className="size-3.5" />
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4">
          <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="wh-url">Endpoint URL</Label>
              <Input
                id="wh-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/webhooks/wacrm"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wh-desc">Label (optional)</Label>
              <Input
                id="wh-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Admissions sync"
              />
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              Add endpoint
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : webhooks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Webhook className="size-7 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                No outbound webhook endpoints configured.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {webhooks.map((w) => (
                <li
                  key={w.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-xs text-foreground">
                        {w.url}
                      </span>
                      <Badge variant={w.active ? 'default' : 'outline'}>
                        {w.active ? 'Active' : 'Paused'}
                      </Badge>
                    </div>
                    {w.description && (
                      <p className="text-xs text-muted-foreground">{w.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleToggle(w)}
                    >
                      {w.active ? 'Pause' : 'Enable'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleDelete(w.id)}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
