'use client';

import { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  Sparkles,
  Loader2,
  Copy,
  Check,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  CampaignCategory,
  GeneratedTemplateVariation,
} from '@/lib/ai/campaign-generator';

interface AiCampaignAgentProps {
  onGoToSetup?: () => void;
}

export function AiCampaignAgent({ onGoToSetup }: AiCampaignAgentProps) {
  const t = useTranslations('Agents.campaign');
  const [goal, setGoal] = useState('');
  const [category, setCategory] = useState<CampaignCategory>('Marketing');
  const [language, setLanguage] = useState('en_US');
  const [audienceNote, setAudienceNote] = useState('');
  const [generating, setGenerating] = useState(false);
  const [variations, setVariations] = useState<GeneratedTemplateVariation[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!goal.trim() || generating) return;
    setGenerating(true);
    try {
      const res = await fetch('/api/ai/template-variations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: goal.trim(),
          category,
          language: language.trim() || 'en_US',
          audience_note: audienceNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'ai_not_configured') {
          toast.error(t('notConfigured'));
        } else {
          toast.error(data.error ?? t('generateFailed'));
        }
        return;
      }
      const list = Array.isArray(data.variations) ? data.variations : [];
      setVariations(list);
      if (list.length === 0) {
        toast.warning(t('emptyResult'));
      }
    } catch {
      toast.error(t('unreachable'));
    } finally {
      setGenerating(false);
    }
  }

  async function copyVariation(v: GeneratedTemplateVariation, idx: number) {
    const parts = [
      v.header_text ? `[${v.header_text}]` : '',
      v.body_text,
      v.footer_text ? `— ${v.footer_text}` : '',
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(parts.join('\n\n'));
      setCopiedIdx(idx);
      toast.success(t('copied'));
      setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card">
        <CardContent className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-foreground">{t('title')}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{t('description')}</p>
            </div>
            {onGoToSetup && (
              <Button
                variant="link"
                size="sm"
                onClick={onGoToSetup}
                className="h-auto p-0 text-xs"
              >
                {t('configureAi')} <ArrowRight className="ml-1 h-3 w-3" />
              </Button>
            )}
          </div>

          <form onSubmit={handleGenerate} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="campaign-goal">{t('goalLabel')}</Label>
              <Textarea
                id="campaign-goal"
                rows={2}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder={t('goalPlaceholder')}
                className="bg-muted border-border"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>{t('categoryLabel')}</Label>
                <Select
                  value={category}
                  onValueChange={(val) => setCategory((val as CampaignCategory) || 'Marketing')}
                >
                  <SelectTrigger className="bg-muted border-border">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-popover border-border">
                    <SelectItem value="Marketing">{t('categoryMarketing')}</SelectItem>
                    <SelectItem value="Utility">{t('categoryUtility')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="campaign-lang">{t('languageLabel')}</Label>
                <Input
                  id="campaign-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="en_US"
                  className="bg-muted border-border"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="campaign-audience">{t('audienceLabel')}</Label>
                <Input
                  id="campaign-audience"
                  value={audienceNote}
                  onChange={(e) => setAudienceNote(e.target.value)}
                  placeholder={t('audiencePlaceholder')}
                  className="bg-muted border-border"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                href="/settings?tab=templates"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                {t('openTemplates')} <ExternalLink className="h-3 w-3" />
              </Link>
              <Button type="submit" disabled={!goal.trim() || generating}>
                {generating ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    {t('generating')}
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    {t('generateBtn')}
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {variations.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {variations.map((v, idx) => (
            <Card key={`${v.name}-${idx}`} className="border-border bg-card">
              <CardContent className="flex h-full flex-col justify-between p-4 space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {v.tone}
                    </Badge>
                    <code className="truncate text-[11px] text-muted-foreground">
                      {v.name}
                    </code>
                  </div>
                  {v.header_text && (
                    <p className="text-xs font-semibold text-foreground">{v.header_text}</p>
                  )}
                  <p className="whitespace-pre-wrap text-sm text-foreground">
                    {v.body_text}
                  </p>
                  {v.footer_text && (
                    <p className="text-[11px] text-muted-foreground">{v.footer_text}</p>
                  )}
                  {v.buttons.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {v.buttons.map((b, bi) => (
                        <Badge key={bi} variant="outline" className="text-[11px]">
                          {b.text}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-border pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyVariation(v, idx)}
                  >
                    {copiedIdx === idx ? (
                      <>
                        <Check className="mr-1 h-3.5 w-3.5" />
                        {t('copiedBtn')}
                      </>
                    ) : (
                      <>
                        <Copy className="mr-1 h-3.5 w-3.5" />
                        {t('copyBtn')}
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
