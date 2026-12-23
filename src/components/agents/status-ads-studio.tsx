'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Globe,
  ImagePlus,
  Loader2,
  MapPin,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import type { GeneratedAdVariation } from '@/lib/ai/campaign-generator';

interface StatusAdReferralRow {
  id: string;
  contact_id: string;
  conversation_id: string;
  source_type: string | null;
  source_id: string | null;
  headline: string | null;
  body: string | null;
  ctwa_clid: string | null;
  created_at: string;
  contact?: { id: string; name?: string | null; phone?: string | null } | null;
}

interface ThemePreset {
  id: 'purple' | 'emerald' | 'indigo' | 'light';
  label: string;
  bgStart: string;
  bgEnd: string;
  textColor: string;
  subColor: string;
  pillBg: string;
  pillText: string;
  ctaBg: string;
  ctaText: string;
}

const PRESETS: ThemePreset[] = [
  {
    id: 'purple',
    label: 'Academy Violet',
    bgStart: '#4338ca',
    bgEnd: '#1e1b4b',
    textColor: '#ffffff',
    subColor: '#e0e7ff',
    pillBg: 'rgba(255,255,255,0.16)',
    pillText: '#ffffff',
    ctaBg: '#25D366',
    ctaText: '#052e16',
  },
  {
    id: 'emerald',
    label: 'WhatsApp Green',
    bgStart: '#065f46',
    bgEnd: '#022c22',
    textColor: '#ffffff',
    subColor: '#d1fae5',
    pillBg: 'rgba(255,255,255,0.16)',
    pillText: '#ffffff',
    ctaBg: '#ffffff',
    ctaText: '#064e3b',
  },
  {
    id: 'indigo',
    label: 'Midnight Gold',
    bgStart: '#1e293b',
    bgEnd: '#0f172a',
    textColor: '#f8fafc',
    subColor: '#cbd5e1',
    pillBg: 'rgba(251,191,36,0.2)',
    pillText: '#fde68a',
    ctaBg: '#f59e0b',
    ctaText: '#0f172a',
  },
  {
    id: 'light',
    label: 'Clean Light',
    bgStart: '#ffffff',
    bgEnd: '#ede9fe',
    textColor: '#1e1b4b',
    subColor: '#4338ca',
    pillBg: '#e0e7ff',
    pillText: '#3730a3',
    ctaBg: '#4f46e5',
    ctaText: '#ffffff',
  },
];

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
) {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) return;
  const scale = Math.max(targetW / srcW, targetH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const offsetX = (targetW - drawW) / 2;
  const offsetY = (targetH - drawH) / 2;
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

type CreativeMode = 'template' | 'upload-raw' | 'upload-overlay';

interface UploadedCreative {
  url: string;
  name: string;
  kind: 'image' | 'video';
  mimeType: string;
  sizeBytes: number;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ALL_INDIA_LABEL = 'All India';

const INDIA_STATES_AND_UTS = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Delhi (NCT)',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
];

const INDIA_STATES_SET = new Set(INDIA_STATES_AND_UTS);

const SUGGESTED_LOCATIONS = [
  'Siliguri',
  'Matigara',
  'Bagdogra',
  'Jalpaiguri',
  'Kurseong',
  'Darjeeling',
  'Kalimpong',
  'Islampur',
];

const RADIUS_OPTIONS = [
  { value: 'city', label: 'Current city only' },
  { value: '5', label: '+5 km radius' },
  { value: '10', label: '+10 km radius' },
  { value: '15', label: '+15 km radius' },
  { value: '20', label: '+20 km radius' },
  { value: '30', label: '+30 km radius' },
  { value: '50', label: '+50 km radius' },
];

export function StatusAdsStudio() {
  // Creative builder state
  const [schoolName, setSchoolName] = useState('SRI SRI ACADEMY - SILIGURI');
  const [locationBadge, setLocationBadge] = useState('Siliguri · Admissions 2027-28');
  const [headline, setHeadline] = useState('Admissions Open for 2027-28');
  const [highlights, setHighlights] = useState(
    'Playgroup to Class IX & XI · CBSE Affiliated · Day & Residential Boarding · Book a Campus Visit today',
  );
  const [ctaText, setCtaText] = useState('Message us on WhatsApp');
  const [presetId, setPresetId] = useState<ThemePreset['id']>('purple');
  const [exporting, setExporting] = useState(false);

  // Uploaded custom creative state (image or 9:16 video)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedMedia, setUploadedMedia] = useState<UploadedCreative | null>(null);
  const [creativeMode, setCreativeMode] = useState<CreativeMode>('template');
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  useEffect(() => {
    const currentUrl = uploadedMedia?.url;
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [uploadedMedia?.url]);

  function handleCreativeFile(file: File | undefined | null) {
    if (!file) return;
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    if (!isImage && !isVideo) {
      toast.error('Please upload an image (PNG, JPG, WebP) or vertical video (MP4, MOV, WebM).');
      return;
    }
    const maxBytes = isVideo ? 100 * 1024 * 1024 : 30 * 1024 * 1024;
    if (file.size > maxBytes) {
      toast.error(
        isVideo
          ? 'Video preview supports up to 100 MB here (Meta Ads Manager accepts up to 4 GB).'
          : 'Image must be 30 MB or smaller.',
      );
      return;
    }
    const url = URL.createObjectURL(file);
    setUploadedMedia({
      url,
      name: file.name,
      kind: isVideo ? 'video' : 'image',
      mimeType: file.type,
      sizeBytes: file.size,
    });
    setCreativeMode('upload-raw');
    toast.success(
      isVideo
        ? 'Custom video loaded in 9:16 WhatsApp Status preview'
        : 'Custom creative loaded in 9:16 WhatsApp Status preview',
    );
  }

  function clearUploadedCreative() {
    setUploadedMedia(null);
    setCreativeMode('template');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  // Manual location & audience targeting state
  const [selectedLocations, setSelectedLocations] = useState<string[]>(['Siliguri']);
  const [customLocationInput, setCustomLocationInput] = useState('');
  const [radiusKm, setRadiusKm] = useState<string>('20');
  const [ageMin, setAgeMin] = useState<string>('25');
  const [ageMax, setAgeMax] = useState<string>('48');
  const [selectedStatePicker, setSelectedStatePicker] = useState<string>('');

  // AI copy state
  const [offer, setOffer] = useState(
    'Admissions Open 2027-28 for Playgroup to Class XI with Campus Tour & Boarding facilities',
  );
  const [targetArea, setTargetArea] = useState('Parents within 20 km of Siliguri (Ages 25-48)');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiAds, setAiAds] = useState<GeneratedAdVariation[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [copiedSpec, setCopiedSpec] = useState(false);

  const hasAllIndia = selectedLocations.includes(ALL_INDIA_LABEL);
  const hasOnlyRegionLocations =
    selectedLocations.length > 0 &&
    selectedLocations.every((l) => l === ALL_INDIA_LABEL || INDIA_STATES_SET.has(l));

  const formatLocationSummary = useCallback((locs: string[], radius: string): string => {
    if (locs.length === 0) return 'Siliguri (+20 km radius)';
    if (locs.includes(ALL_INDIA_LABEL)) return 'All India (Nationwide)';
    const regionLocs = locs.filter((l) => INDIA_STATES_SET.has(l));
    const cityLocs = locs.filter((l) => !INDIA_STATES_SET.has(l));
    if (regionLocs.length > 0 && cityLocs.length === 0) {
      return `${regionLocs.join(', ')} (State/UT-wide)`;
    }
    const citySuffix = radius === 'city' ? ' (City only)' : ` (+${radius} km radius)`;
    if (regionLocs.length > 0 && cityLocs.length > 0) {
      return `${regionLocs.join(', ')} + ${cityLocs.join(', ')}${radius === 'city' ? '' : ` (+${radius} km)`}`;
    }
    return `${cityLocs.join(', ')}${citySuffix}`;
  }, []);

  const locationSummary = formatLocationSummary(selectedLocations, radiusKm);

  const syncAudienceDescription = useCallback(
    (locs: string[], radius: string, minAge: string, maxAge: string) => {
      const ages = `(Ages ${minAge}-${maxAge})`;
      if (locs.includes(ALL_INDIA_LABEL)) {
        setTargetArea(`Parents across All India ${ages}`);
        return;
      }
      if (locs.length === 0) {
        const radiusStr = radius === 'city' ? 'in Siliguri' : `within ${radius} km of Siliguri`;
        setTargetArea(`Parents ${radiusStr} ${ages}`);
        return;
      }
      const regionLocs = locs.filter((l) => INDIA_STATES_SET.has(l));
      const cityLocs = locs.filter((l) => !INDIA_STATES_SET.has(l));
      if (regionLocs.length > 0 && cityLocs.length === 0) {
        setTargetArea(`Parents in ${regionLocs.join(', ')} ${ages}`);
        return;
      }
      if (regionLocs.length > 0 && cityLocs.length > 0) {
        const cityPhrase =
          radius === 'city'
            ? cityLocs.join(', ')
            : `within ${radius} km of ${cityLocs.join(', ')}`;
        setTargetArea(`Parents in ${regionLocs.join(', ')} and ${cityPhrase} ${ages}`);
        return;
      }
      const placeStr = cityLocs.join(', ');
      const formatted =
        radius === 'city'
          ? `Parents in ${placeStr} ${ages}`
          : `Parents within ${radius} km of ${placeStr} ${ages}`;
      setTargetArea(formatted);
    },
    [],
  );

  function toggleAllIndia() {
    if (selectedLocations.includes(ALL_INDIA_LABEL)) {
      const next: string[] = [];
      setSelectedLocations(next);
      syncAudienceDescription(next, radiusKm, ageMin, ageMax);
      return;
    }
    const next = [ALL_INDIA_LABEL];
    setSelectedLocations(next);
    setSelectedStatePicker('');
    syncAudienceDescription(next, radiusKm, ageMin, ageMax);
  }

  function addLocation(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    const base = selectedLocations.filter((l) => l !== ALL_INDIA_LABEL);
    if (base.some((l) => l.toLowerCase() === clean.toLowerCase())) {
      setCustomLocationInput('');
      return;
    }
    const next = [...base, clean];
    setSelectedLocations(next);
    setCustomLocationInput('');
    syncAudienceDescription(next, radiusKm, ageMin, ageMax);
  }

  function removeLocation(loc: string) {
    const next = selectedLocations.filter((l) => l !== loc);
    setSelectedLocations(next);
    syncAudienceDescription(next, radiusKm, ageMin, ageMax);
  }

  function toggleSuggestedLocation(loc: string) {
    const exists = selectedLocations.some(
      (l) => l.toLowerCase() === loc.toLowerCase(),
    );
    if (exists) removeLocation(loc);
    else addLocation(loc);
  }

  // Live attribution state
  const [loadingStats, setLoadingStats] = useState(true);
  const [stats, setStats] = useState<{
    totalLeads: number;
    uniqueAds: number;
    latestAt: string | null;
  }>({ totalLeads: 0, uniqueAds: 0, latestAt: null });
  const [referrals, setReferrals] = useState<StatusAdReferralRow[]>([]);

  const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];

  const loadReferrals = useCallback(async () => {
    setLoadingStats(true);
    try {
      const res = await fetch('/api/status-ads', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        stats?: typeof stats;
        referrals?: StatusAdReferralRow[];
      };
      if (data.stats) setStats(data.stats);
      setReferrals(data.referrals ?? []);
    } finally {
      setLoadingStats(false);
    }
  }, []);

  useEffect(() => {
    void loadReferrals();
  }, [loadReferrals]);

  async function handleGenerateAi(e: React.FormEvent) {
    e.preventDefault();
    if (!offer.trim() || generatingAi) return;
    setGeneratingAi(true);
    try {
      const res = await fetch('/api/ai/ad-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offer: offer.trim(),
          audience: targetArea.trim() || undefined,
          business_name: schoolName.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Failed to generate ad copy');
        return;
      }
      setAiAds(Array.isArray(data.ads) ? data.ads : []);
    } catch {
      toast.error('Failed to reach AI service');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleDownloadPng() {
    if (creativeMode === 'upload-raw' && uploadedMedia?.kind === 'video') {
      toast.info('Video files cannot be exported as PNG — upload your MP4/MOV file directly in Meta Ads Manager.');
      return;
    }

    setExporting(true);
    try {
      const W = 1080;
      const H = 1920;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const usingUploadedImage =
        uploadedMedia?.kind === 'image' &&
        (creativeMode === 'upload-raw' || creativeMode === 'upload-overlay');

      if (usingUploadedImage && uploadedMedia) {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, W, H);
        const bgImg = new Image();
        await new Promise<void>((resolve, reject) => {
          bgImg.onload = () => resolve();
          bgImg.onerror = () => reject(new Error('uploaded creative load failed'));
          bgImg.src = uploadedMedia.url;
        });
        drawCoverImage(ctx, bgImg, W, H);

        if (creativeMode === 'upload-raw') {
          const url = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = url;
          a.download = 'whatsapp-status-custom-1080x1920.png';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          toast.success('Exported your creative formatted to 1080×1920 PNG');
          return;
        }

        // Translucent dark scrim so overlaid school text reads crisply over photos
        const scrim = ctx.createLinearGradient(0, 0, 0, H);
        scrim.addColorStop(0, 'rgba(15, 23, 42, 0.55)');
        scrim.addColorStop(0.5, 'rgba(15, 23, 42, 0.48)');
        scrim.addColorStop(1, 'rgba(15, 23, 42, 0.72)');
        ctx.fillStyle = scrim;
        ctx.fillRect(0, 0, W, H);
      } else {
        // Vertical gradient background
        const grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, preset.bgStart);
        grad.addColorStop(1, preset.bgEnd);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        // Decorative soft circles
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.arc(920, 260, 260, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(160, 1560, 300, 0, Math.PI * 2);
        ctx.fill();
      }

      const activeTextColor = usingUploadedImage ? '#ffffff' : preset.textColor;
      const activeSubColor = usingUploadedImage ? 'rgba(255, 255, 255, 0.92)' : preset.subColor;

      // Try loading brand logo onto canvas cleanly
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('logo load failed'));
          img.src = '/logo.png';
        });
        const logoSize = 180;
        const srcW = img.naturalWidth || img.width || logoSize;
        const srcH = img.naturalHeight || img.height || logoSize;
        const logoScale = Math.min(logoSize / srcW, logoSize / srcH);
        const drawW = srcW * logoScale;
        const drawH = srcH * logoScale;
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, 240, logoSize / 2 + 12, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.clip();
        ctx.drawImage(
          img,
          W / 2 - drawW / 2,
          240 - drawH / 2,
          drawW,
          drawH,
        );
        ctx.restore();
      } catch {
        // Proceed without logo if blocked
      }

      ctx.textAlign = 'center';

      // School name
      ctx.fillStyle = activeTextColor;
      ctx.font = '700 40px system-ui, -apple-system, sans-serif';
      ctx.fillText(schoolName.toUpperCase(), W / 2, 410, W - 120);

      // Location / Session Pill
      if (locationBadge.trim()) {
        ctx.font = '600 32px system-ui, -apple-system, sans-serif';
        const pillText = locationBadge.trim();
        const pillW = Math.min(W - 140, ctx.measureText(pillText).width + 80);
        const pillX = (W - pillW) / 2;
        const pillY = 470;
        ctx.fillStyle = preset.pillBg;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, 68, 34);
        ctx.fill();
        ctx.fillStyle = preset.pillText;
        ctx.fillText(pillText, W / 2, pillY + 45, pillW - 40);
      }

      // Main Headline
      ctx.fillStyle = activeTextColor;
      ctx.font = '800 84px system-ui, -apple-system, sans-serif';
      const headLines = wrapCanvasLines(ctx, headline.trim() || 'Admissions Open', W - 160);
      let y = 720;
      for (const l of headLines.slice(0, 4)) {
        ctx.fillText(l, W / 2, y);
        y += 104;
      }

      // Highlights body
      y += 40;
      ctx.fillStyle = activeSubColor;
      ctx.font = '500 42px system-ui, -apple-system, sans-serif';
      const bodyLines = wrapCanvasLines(ctx, highlights.trim(), W - 180);
      for (const l of bodyLines.slice(0, 6)) {
        ctx.fillText(l, W / 2, y);
        y += 62;
      }

      // Bottom CTA Pill
      const ctaY = 1580;
      const ctaW = 760;
      const ctaH = 112;
      ctx.fillStyle = preset.ctaBg;
      ctx.beginPath();
      ctx.roundRect((W - ctaW) / 2, ctaY, ctaW, ctaH, 56);
      ctx.fill();

      ctx.fillStyle = preset.ctaText;
      ctx.font = '700 40px system-ui, -apple-system, sans-serif';
      ctx.fillText(ctaText.trim() || 'Message us on WhatsApp', W / 2, ctaY + 70, ctaW - 60);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'whatsapp-status-ad-1080x1920.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success('Downloaded 1080×1920 WhatsApp Status Ad PNG');
    } catch {
      toast.error('Failed to export PNG');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + Stats */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <Megaphone className="h-6 w-6 text-primary" />
            WhatsApp Status Ads Studio
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Design 9:16 WhatsApp Status ad creatives, target parents by location in Meta Ads Manager (no phone list needed), and automatically track ad leads here.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadReferrals} disabled={loadingStats}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loadingStats ? 'animate-spin' : ''}`} />
          Refresh leads
        </Button>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Status & Ad Leads Captured</p>
            <p className="mt-1 text-2xl font-bold text-foreground">{stats.totalLeads}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Tracked Ad Creatives</p>
            <p className="mt-1 text-2xl font-bold text-foreground">{stats.uniqueAds}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-muted-foreground">Latest Ad Lead</p>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {stats.latestAt ? new Date(stats.latestAt).toLocaleString() : 'Waiting for first ad click'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Creative Studio + Live 9:16 Preview */}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ImagePlus className="h-4 w-4 text-primary" />
                1. Upload or Design 9:16 WhatsApp Status Creative
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Upload Your Own Creative Box */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  handleCreativeFile(e.dataTransfer.files?.[0]);
                }}
                className={`rounded-xl border-2 border-dashed p-4 transition-colors ${
                  isDraggingFile
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-muted/30'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm"
                  className="hidden"
                  onChange={(e) => handleCreativeFile(e.target.files?.[0])}
                />

                {!uploadedMedia ? (
                  <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-foreground">
                        Have your own poster, photo, or 9:16 video?
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Drag &amp; drop or upload <span className="font-medium">PNG, JPG, WebP</span> or{' '}
                        <span className="font-medium">MP4 / MOV</span> (9:16 vertical, 1080×1920 recommended) to preview it live inside WhatsApp Status.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      className="shrink-0"
                    >
                      <Upload className="mr-1.5 h-4 w-4" />
                      Upload Creative
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        {uploadedMedia.kind === 'video' ? (
                          <Film className="h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <ImagePlus className="h-4 w-4 shrink-0 text-primary" />
                        )}
                        <span className="truncate text-sm font-medium text-foreground">
                          {uploadedMedia.name}
                        </span>
                        <Badge variant="secondary" className="text-[10px]">
                          {uploadedMedia.kind === 'video' ? 'Video' : 'Image'} · {formatFileSize(uploadedMedia.sizeBytes)}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Replace
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={clearUploadedCreative}
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" />
                          Remove
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={creativeMode === 'upload-raw' ? 'default' : 'outline'}
                        onClick={() => setCreativeMode('upload-raw')}
                      >
                        Use Uploaded As-Is
                      </Button>
                      {uploadedMedia.kind === 'image' && (
                        <Button
                          type="button"
                          size="sm"
                          variant={creativeMode === 'upload-overlay' ? 'default' : 'outline'}
                          onClick={() => setCreativeMode('upload-overlay')}
                        >
                          Photo + School Text Overlay
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant={creativeMode === 'template' ? 'default' : 'outline'}
                        onClick={() => setCreativeMode('template')}
                      >
                        Built-in Template
                      </Button>
                    </div>

                    {creativeMode === 'upload-raw' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          {uploadedMedia.kind === 'video'
                            ? 'Previewing your video with WhatsApp Status framing. Upload this exact video file directly in Meta Ads Manager.'
                            : 'Previewing your original design as-is (no text overlay added). Download exports it cropped cleanly to 1080×1920 PNG.'}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => setShowSafeZones((v) => !v)}
                        >
                          {showSafeZones ? 'Hide Safe Zones' : 'Show Safe Zones'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sa-school">School / Brand Name</Label>
                  <Input
                    id="sa-school"
                    value={schoolName}
                    onChange={(e) => setSchoolName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sa-location">Location / Session Pill</Label>
                  <Input
                    id="sa-location"
                    value={locationBadge}
                    onChange={(e) => setLocationBadge(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sa-headline">Headline</Label>
                <Input
                  id="sa-headline"
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sa-highlights">Key Highlights / Offer</Label>
                <Textarea
                  id="sa-highlights"
                  rows={3}
                  value={highlights}
                  onChange={(e) => setHighlights(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sa-cta">WhatsApp CTA Button Text</Label>
                  <Input
                    id="sa-cta"
                    value={ctaText}
                    onChange={(e) => setCtaText(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Color Theme</Label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        type="button"
                        size="sm"
                        variant={presetId === p.id ? 'default' : 'outline'}
                        onClick={() => setPresetId(p.id)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">
                  {creativeMode === 'upload-raw' && uploadedMedia?.kind === 'video'
                    ? 'Your uploaded video is ready — upload it directly under Placements → WhatsApp Status in Meta Ads Manager.'
                    : 'Exports a crisp 1080×1920 vertical PNG for Meta Ads Manager (Ads in WhatsApp Status) or WhatsApp Business Status.'}
                </p>
                {creativeMode === 'upload-raw' && uploadedMedia?.kind === 'video' ? (
                  <a
                    href={uploadedMedia.url}
                    download={uploadedMedia.name}
                    className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow hover:bg-primary/90"
                  >
                    <Download className="mr-1.5 h-4 w-4" />
                    Save Copy of Video
                  </a>
                ) : (
                  <Button type="button" onClick={handleDownloadPng} disabled={exporting}>
                    {exporting ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="mr-1.5 h-4 w-4" />
                    )}
                    Download 1080×1920 PNG
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Manual Target Location & Radius Selector */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MapPin className="h-4 w-4 text-primary" />
                2. Select Target Locations &amp; Radius Manually
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">National Coverage</Label>
                  <Button
                    type="button"
                    variant={hasAllIndia ? 'default' : 'outline'}
                    onClick={toggleAllIndia}
                    className="w-full justify-start"
                  >
                    <Globe className="mr-2 h-4 w-4" />
                    All India (Entire Country)
                  </Button>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Add Indian State or Union Territory</Label>
                  <Select
                    value={selectedStatePicker}
                    onValueChange={(val) => {
                      if (!val) return;
                      addLocation(val);
                      setSelectedStatePicker('');
                    }}
                  >
                    <SelectTrigger className="w-full bg-background border-border">
                      <SelectValue placeholder="Choose any State / UT..." />
                    </SelectTrigger>
                    <SelectContent>
                      {INDIA_STATES_AND_UTS.map((stateName) => (
                        <SelectItem key={stateName} value={stateName}>
                          {stateName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Add Any Indian City, Locality, or PIN Code</Label>
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g. Siliguri, Kolkata, Delhi, Patna, Guwahati, 734001..."
                    value={customLocationInput}
                    onChange={(e) => setCustomLocationInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addLocation(customLocationInput);
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => addLocation(customLocationInput)}
                    disabled={!customLocationInput.trim()}
                  >
                    <Plus className="mr-1 h-4 w-4" />
                    Add
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Quick Local Areas (Siliguri &amp; North Bengal)</Label>
                <div className="flex flex-wrap gap-1.5">
                  {SUGGESTED_LOCATIONS.map((loc) => {
                    const active = selectedLocations.some(
                      (l) => l.toLowerCase() === loc.toLowerCase(),
                    );
                    return (
                      <Button
                        key={loc}
                        type="button"
                        size="sm"
                        variant={active ? 'default' : 'outline'}
                        onClick={() => toggleSuggestedLocation(loc)}
                        className="h-7 px-2.5 text-xs"
                      >
                        {loc}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {selectedLocations.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-muted-foreground">
                      Selected Locations ({selectedLocations.length})
                    </Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs text-primary"
                      onClick={() => {
                        setLocationBadge(`${selectedLocations.join(' · ')} · Admissions 2027-28`);
                        toast.success('Updated 9:16 poster location pill');
                      }}
                    >
                      Apply to 9:16 Poster Pill
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedLocations.map((loc) => (
                      <Badge
                        key={loc}
                        variant="secondary"
                        className="gap-1 pr-1 text-xs"
                      >
                        {loc}
                        <button
                          type="button"
                          onClick={() => removeLocation(loc)}
                          aria-label={`Remove ${loc}`}
                          className="rounded-full p-0.5 hover:bg-muted"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>
                    City Radius {hasOnlyRegionLocations && <span className="text-[11px] text-muted-foreground">(N/A for India/State)</span>}
                  </Label>
                  <Select
                    value={radiusKm}
                    disabled={hasOnlyRegionLocations}
                    onValueChange={(v) => {
                      if (!v) return;
                      setRadiusKm(v);
                      syncAudienceDescription(selectedLocations, v, ageMin, ageMax);
                    }}
                  >
                    <SelectTrigger className="w-full bg-background border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RADIUS_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sa-age-min">Parent Min Age</Label>
                  <Input
                    id="sa-age-min"
                    type="number"
                    min={18}
                    max={65}
                    value={ageMin}
                    onChange={(e) => {
                      setAgeMin(e.target.value);
                      syncAudienceDescription(selectedLocations, radiusKm, e.target.value, ageMax);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sa-age-max">Parent Max Age</Label>
                  <Input
                    id="sa-age-max"
                    type="number"
                    min={18}
                    max={65}
                    value={ageMax}
                    onChange={(e) => {
                      setAgeMax(e.target.value);
                      syncAudienceDescription(selectedLocations, radiusKm, ageMin, e.target.value);
                    }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* AI Ad Copy Generator */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-primary" />
                3. Generate AI Status Ad Copy &amp; Target Tips
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleGenerateAi} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ai-offer">Admission Campaign / Offer</Label>
                  <Textarea
                    id="ai-offer"
                    rows={2}
                    value={offer}
                    onChange={(e) => setOffer(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ai-area">Location &amp; Target Parents</Label>
                  <Input
                    id="ai-area"
                    value={targetArea}
                    onChange={(e) => setTargetArea(e.target.value)}
                  />
                </div>
                <Button type="submit" disabled={generatingAi || !offer.trim()}>
                  {generatingAi ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      Generating variations...
                    </>
                  ) : (
                    <>
                      <Sparkles className="mr-1.5 h-4 w-4" />
                      Generate Status Ad Copy
                    </>
                  )}
                </Button>
              </form>

              {aiAds.length > 0 && (
                <div className="space-y-3 border-t border-border pt-4">
                  {aiAds.map((ad, idx) => (
                    <div
                      key={`${ad.headline}-${idx}`}
                      className="space-y-2 rounded-lg border border-border bg-muted/40 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="secondary">{ad.angle}</Badge>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setHeadline(ad.headline);
                              setHighlights(ad.primary_text);
                              setCtaText(ad.cta_label);
                              toast.success('Applied AI copy to 9:16 creative');
                            }}
                          >
                            Apply to 9:16 Poster
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              void navigator.clipboard.writeText(
                                `${ad.headline}\n\n${ad.primary_text}`,
                              );
                              setCopiedIdx(idx);
                              setTimeout(() => setCopiedIdx(null), 1500);
                            }}
                          >
                            {copiedIdx === idx ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>
                      <p className="text-sm font-semibold text-foreground">{ad.headline}</p>
                      <p className="text-xs text-muted-foreground whitespace-pre-wrap">
                        {ad.primary_text}
                      </p>
                      {ad.audience_tip && (
                        <p className="text-[11px] text-muted-foreground">
                          <strong>Targeting tip:</strong> {ad.audience_tip}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right: 9:16 Live WhatsApp Status Mockup + Launch Checklist */}
        <div className="space-y-4">
          <div
            className="relative mx-auto flex aspect-[9/16] w-full max-w-[300px] flex-col justify-between overflow-hidden rounded-3xl border-4 border-zinc-800 p-5 shadow-xl"
            style={{
              background:
                uploadedMedia && creativeMode !== 'template'
                  ? '#09090b'
                  : `linear-gradient(180deg, ${preset.bgStart}, ${preset.bgEnd})`,
              color: uploadedMedia && creativeMode !== 'template' ? '#ffffff' : preset.textColor,
            }}
          >
            {/* Background media when uploaded creative is active */}
            {uploadedMedia && creativeMode !== 'template' && (
              <>
                {uploadedMedia.kind === 'video' ? (
                  <video
                    src={uploadedMedia.url}
                    controls
                    playsInline
                    muted
                    loop
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={uploadedMedia.url}
                    alt={uploadedMedia.name}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}
                {creativeMode === 'upload-overlay' && (
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-slate-950/60 via-slate-950/45 to-slate-950/75" />
                )}
                {creativeMode === 'upload-raw' && showSafeZones && (
                  <>
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-[15%] border-b border-dashed border-amber-300/80 bg-black/25" />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[20%] border-t border-dashed border-amber-300/80 bg-black/25" />
                  </>
                )}
              </>
            )}

            {/* Status bar */}
            <div className="pointer-events-none relative z-10 space-y-2.5">
              <div className="flex gap-1">
                <span className="h-1 flex-1 rounded-full bg-white/90" />
                <span className="h-1 flex-1 rounded-full bg-white/35" />
              </div>
              <div className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="Sri Sri Academy - Siliguri Logo"
                  className="h-8 w-8 rounded-full bg-white object-contain p-0.5 shadow-sm"
                />
                <div className="min-w-0 flex-1 drop-shadow">
                  <p className="truncate text-[11px] font-semibold">{schoolName}</p>
                  <p className="text-[9px] opacity-85">Sponsored · WhatsApp Status</p>
                </div>
              </div>
            </div>

            {/* Center copy (hidden in As-Is mode so user inspects original creative clearly) */}
            {creativeMode !== 'upload-raw' ? (
              <div className="pointer-events-none relative z-10 my-auto space-y-3 text-center">
                {locationBadge.trim() && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10px] font-semibold"
                    style={{ backgroundColor: preset.pillBg, color: preset.pillText }}
                  >
                    <MapPin className="h-3 w-3" />
                    {locationBadge}
                  </span>
                )}
                <h3 className="text-xl font-extrabold leading-tight drop-shadow-sm">
                  {headline || 'Admissions Open'}
                </h3>
                <p
                  className="text-xs leading-relaxed drop-shadow-sm"
                  style={{
                    color:
                      uploadedMedia && creativeMode === 'upload-overlay'
                        ? 'rgba(255,255,255,0.92)'
                        : preset.subColor,
                  }}
                >
                  {highlights}
                </p>
              </div>
            ) : (
              showSafeZones && (
                <div className="pointer-events-none relative z-10 my-auto text-center">
                  <span className="rounded bg-black/50 px-2 py-0.5 text-[10px] text-amber-200">
                    Safe Center Zone
                  </span>
                </div>
              )
            )}

            {/* Bottom WhatsApp CTA */}
            <div
              className={`pointer-events-none relative z-10 pt-3 text-center ${
                uploadedMedia?.kind === 'video' ? 'mb-10' : ''
              }`}
            >
              <div
                className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold shadow"
                style={{ backgroundColor: preset.ctaBg, color: preset.ctaText }}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                {ctaText || 'Message us on WhatsApp'}
              </div>
            </div>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">4. Launch in Meta Ads Manager (Location Targeted)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs text-muted-foreground">
              <p>
                <strong>No phone list needed:</strong> Meta targets parents in your chosen area automatically.
              </p>
              <div className="rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] space-y-1">
                <div><strong>Locations:</strong> {locationSummary}</div>
                <div><strong>Age:</strong> {ageMin || '25'}–{ageMax || '48'}</div>
                <div><strong>Placement:</strong> WhatsApp Status</div>
                <div><strong>Destination:</strong> WhatsApp (+91 94336 59029)</div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => {
                  const spec = [
                    `Campaign Objective: Engagement or Leads (WhatsApp)`,
                    `WhatsApp Number: +91 94336 59029`,
                    `Locations: ${locationSummary}`,
                    `Age Range: ${ageMin || '25'}-${ageMax || '48'}`,
                    `Placement: WhatsApp Status`,
                    `Headline: ${headline}`,
                    `Text: ${highlights}`,
                  ].join('\n');
                  void navigator.clipboard.writeText(spec);
                  setCopiedSpec(true);
                  toast.success('Copied Meta Ads Manager targeting plan');
                  setTimeout(() => setCopiedSpec(false), 1800);
                }}
              >
                {copiedSpec ? (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                )}
                Copy Meta Targeting Plan
              </Button>
              <ol className="list-decimal space-y-1 pl-4">
                <li>Open Meta Ads Manager → Create Campaign (<strong>Engagement</strong> or <strong>Leads</strong>).</li>
                <li>Set Conversion Location to <strong>WhatsApp</strong> (+91 94336 59029).</li>
                <li>Enter <strong>{locationSummary}</strong> (Age {ageMin || '25'}–{ageMax || '48'}).</li>
                <li>Under Placements, select <strong>WhatsApp Status</strong> &amp; upload {uploadedMedia && creativeMode === 'upload-raw' ? (uploadedMedia.kind === 'video' ? `your video (${uploadedMedia.name})` : 'your exported 1080×1920 PNG (or original poster)') : 'your downloaded 1080×1920 PNG'}.</li>
              </ol>
              <a
                href="https://adsmanager.facebook.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                Open Meta Ads Manager <ExternalLink className="h-3 w-3" />
              </a>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Captured Status Ad Leads */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <TrendingUp className="h-4 w-4 text-primary" />
            Captured Ad-Referred Leads ({referrals.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {referrals.length === 0 ? (
            <p className="px-6 py-8 text-sm text-muted-foreground">
              No WhatsApp Status or Click-to-WhatsApp ad clicks recorded yet. Once your Meta ad goes live and parents message you, they will appear here automatically and be tagged <Badge variant="outline">WhatsApp Ad</Badge>.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {referrals.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {r.contact?.name || r.contact?.phone || 'Parent'}
                      </span>
                      {r.contact?.phone && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {r.contact.phone}
                        </span>
                      )}
                      <Badge variant="secondary" className="text-[10px]">
                        {r.source_type === 'ad' ? 'Meta / Status Ad' : r.source_type || 'Ad'}
                      </Badge>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.headline ? `Ad: "${r.headline}"` : 'Ad click referral'}
                      {r.source_id ? ` · ID ${r.source_id}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      {new Date(r.created_at).toLocaleString()}
                    </span>
                    <Link href={`/inbox?c=${r.conversation_id}`}>
                      <Button size="sm" variant="outline">
                        Open Chat
                      </Button>
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
