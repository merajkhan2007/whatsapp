'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Megaphone,
  QrCode,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  buildWaMeLink,
  buildWhatsAppWidgetSnippet,
  encodeQrMatrix,
  renderQrSvg,
} from '@/lib/whatsapp/growth-tools';
import type { GeneratedAdVariation } from '@/lib/ai/campaign-generator';

export function AiGrowthTools() {
  const t = useTranslations('Agents.growth');

  // --- Link / QR / Widget state ---
  const [phone, setPhone] = useState('');
  const [prefilled, setPrefilled] = useState('');
  const [buttonLabel, setButtonLabel] = useState('Chat on WhatsApp');
  const [accentColor, setAccentColor] = useState('#25D366');
  const [copiedKey, setCopiedKey] = useState<'link' | 'widget' | null>(null);

  // --- AI Click-to-WhatsApp Ad Copy state ---
  const [offer, setOffer] = useState('');
  const [adAudience, setAdAudience] = useState('');
  const [generatingAds, setGeneratingAds] = useState(false);
  const [ads, setAds] = useState<GeneratedAdVariation[]>([]);

  const linkResult = useMemo(() => {
    if (!phone.trim()) return { ok: false as const, error: '' };
    try {
      const link = buildWaMeLink(phone, prefilled);
      const qr = encodeQrMatrix(link);
      const widget = buildWhatsAppWidgetSnippet({
        phone,
        prefilledMessage: prefilled,
        buttonText: buttonLabel,
        accentColor,
      });
      return { ok: true as const, link, qr, widget };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : t('invalidPhone'),
      };
    }
  }, [phone, prefilled, buttonLabel, accentColor, t]);

  const qrPath = useMemo(() => {
    if (!linkResult.ok) return '';
    const { size, modules } = linkResult.qr;
    const quiet = 4;
    const rects: string[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r * size + c] === 1) {
          rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }
    return rects.join('');
  }, [linkResult]);

  async function copyText(text: string, key: 'link' | 'widget') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(t('copied'));
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  }

  function downloadQr() {
    if (!linkResult.ok) return;
    const svg = renderQrSvg(linkResult.link, { pixelSize: 512 });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'whatsapp-qr.svg';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleGenerateAds(e: React.FormEvent) {
    e.preventDefault();
    if (!offer.trim() || generatingAds) return;
    setGeneratingAds(true);
    try {
      const res = await fetch('/api/ai/ad-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offer: offer.trim(),
          audience: adAudience.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          data.code === 'ai_not_configured'
            ? t('notConfigured')
            : (data.error ?? t('adGenerateFailed')),
        );
        return;
      }
      setAds(Array.isArray(data.ads) ? data.ads : []);
    } catch {
      toast.error(t('unreachable'));
    } finally {
      setGeneratingAds(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="h-4 w-4 text-primary" />
          <p className="text-xs text-foreground">
            <strong>WhatsApp Status Ads Studio:</strong> Create 9:16 vertical Status ad PNGs and track incoming ad-referred parent leads.
          </p>
        </div>
        <Link href="/status-ads">
          <Button size="sm" variant="outline">
            Open Status Ads Studio
          </Button>
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Left: WhatsApp Link, QR & Chat Button Generator */}
      <Card className="border-border bg-card">
        <CardContent className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">{t('linkTitle')}</h2>
          </div>
          <p className="text-xs text-muted-foreground">{t('linkDesc')}</p>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="wa-link-phone">{t('phoneLabel')}</Label>
              <Input
                id="wa-link-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+14155550123"
                className="bg-muted border-border"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wa-link-msg">{t('prefilledLabel')}</Label>
              <Textarea
                id="wa-link-msg"
                rows={2}
                value={prefilled}
                onChange={(e) => setPrefilled(e.target.value)}
                placeholder={t('prefilledPlaceholder')}
                className="bg-muted border-border"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="wa-widget-label">{t('widgetLabel')}</Label>
                <Input
                  id="wa-widget-label"
                  value={buttonLabel}
                  onChange={(e) => setButtonLabel(e.target.value)}
                  className="bg-muted border-border"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-widget-color">{t('widgetColor')}</Label>
                <Input
                  id="wa-widget-color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  placeholder="#25D366"
                  className="bg-muted border-border"
                />
              </div>
            </div>
          </div>

          {!linkResult.ok && linkResult.error && (
            <p className="text-xs text-red-400">{linkResult.error}</p>
          )}

          {linkResult.ok && (
            <div className="space-y-4 border-t border-border pt-4">
              <div className="space-y-1.5">
                <Label>{t('generatedLink')}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={linkResult.link}
                    className="bg-muted border-border font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText(linkResult.link, 'link')}
                  >
                    {copiedKey === 'link' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                  <a
                    href={linkResult.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted"
                    aria-label={t('openLink')}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <div className="rounded-lg border border-border bg-white p-2">
                  <svg
                    viewBox={`0 0 ${linkResult.qr.size + 8} ${linkResult.qr.size + 8}`}
                    width={140}
                    height={140}
                    shapeRendering="crispEdges"
                    aria-label={t('qrAlt')}
                  >
                    <rect
                      width={linkResult.qr.size + 8}
                      height={linkResult.qr.size + 8}
                      fill="#ffffff"
                    />
                    <path d={qrPath} fill="#000000" />
                  </svg>
                </div>
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">{t('qrHint')}</p>
                  <Button type="button" variant="outline" size="sm" onClick={downloadQr}>
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    {t('downloadQr')}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>{t('widgetCode')}</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void copyText(linkResult.widget, 'widget')}
                  >
                    {copiedKey === 'widget' ? (
                      <>
                        <Check className="mr-1 h-3.5 w-3.5" />
                        {t('copiedBtn')}
                      </>
                    ) : (
                      <>
                        <Copy className="mr-1 h-3.5 w-3.5" />
                        {t('copySnippet')}
                      </>
                    )}
                  </Button>
                </div>
                <Textarea
                  readOnly
                  rows={4}
                  value={linkResult.widget}
                  className="bg-muted border-border font-mono text-[11px]"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Right: AI Click-to-WhatsApp Ad Copy Generator */}
      <Card className="border-border bg-card">
        <CardContent className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">{t('adsTitle')}</h2>
          </div>
          <p className="text-xs text-muted-foreground">{t('adsDesc')}</p>

          <form onSubmit={handleGenerateAds} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ad-offer">{t('offerLabel')}</Label>
              <Textarea
                id="ad-offer"
                rows={2}
                value={offer}
                onChange={(e) => setOffer(e.target.value)}
                placeholder={t('offerPlaceholder')}
                className="bg-muted border-border"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ad-audience">{t('adAudienceLabel')}</Label>
              <Input
                id="ad-audience"
                value={adAudience}
                onChange={(e) => setAdAudience(e.target.value)}
                placeholder={t('adAudiencePlaceholder')}
                className="bg-muted border-border"
              />
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={!offer.trim() || generatingAds}>
                {generatingAds ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    {t('generatingAds')}
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    {t('generateAdsBtn')}
                  </>
                )}
              </Button>
            </div>
          </form>

          {ads.length > 0 && (
            <div className="space-y-3 border-t border-border pt-4">
              {ads.map((ad, idx) => (
                <div
                  key={`${ad.headline}-${idx}`}
                  className="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary" className="text-[11px]">
                      {ad.angle}
                    </Badge>
                    <Badge variant="outline" className="text-[11px]">
                      {ad.cta_label}
                    </Badge>
                  </div>
                  <p className="text-sm font-semibold text-foreground">{ad.headline}</p>
                  <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                    {ad.primary_text}
                  </p>
                  {ad.audience_tip && (
                    <p className="text-[11px] text-muted-foreground">
                      <strong>{t('audienceTipLabel')}:</strong> {ad.audience_tip}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-muted-foreground">
                      {t('openerLabel')}: &ldquo;{ad.prefilled_whatsapp_message}&rdquo;
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setPrefilled(ad.prefilled_whatsapp_message);
                        toast.success(t('appliedOpener'));
                      }}
                    >
                      {t('useInLink')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
