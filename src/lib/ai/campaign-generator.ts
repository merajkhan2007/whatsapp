import { generateReply } from './generate';
import type { AiConfig } from './types';
import type { MessageTemplate, TemplateButton } from '@/types';
import {
  extractVariableIndices,
  TEMPLATE_LIMITS,
  validateTemplatePayload,
} from '@/lib/whatsapp/template-validators';

export type CampaignCategory = Extract<MessageTemplate['category'], 'Marketing' | 'Utility'>;

export interface GeneratedTemplateVariation {
  tone: string;
  name: string;
  category: CampaignCategory;
  language: string;
  header_text?: string;
  body_text: string;
  body_samples: string[];
  footer_text?: string;
  buttons: TemplateButton[];
}

export interface GeneratedAdVariation {
  angle: string;
  headline: string;
  primary_text: string;
  cta_label: string;
  prefilled_whatsapp_message: string;
  audience_tip: string;
}

export function sanitizeTemplateName(raw: string, fallbackIndex: number): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return normalized || `campaign_template_${fallbackIndex + 1}`;
}

function extractJsonBlock(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const startObj = candidate.indexOf('{');
    const startArr = candidate.indexOf('[');
    const start =
      startObj === -1
        ? startArr
        : startArr === -1
          ? startObj
          : Math.min(startObj, startArr);
    if (start === -1) return null;
    const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
    if (end <= start) return null;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

function normalizeButtons(raw: unknown): TemplateButton[] {
  if (!Array.isArray(raw)) return [];
  const quickReplies: TemplateButton[] = [];
  const actions: TemplateButton[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    const type = typeof b.type === 'string' ? b.type.toUpperCase() : '';
    const text =
      typeof b.text === 'string'
        ? b.text.trim().slice(0, TEMPLATE_LIMITS.buttonTextMaxLength)
        : '';
    if (!text) continue;

    if (type === 'QUICK_REPLY') {
      quickReplies.push({ type: 'QUICK_REPLY', text });
    } else if (type === 'URL' && typeof b.url === 'string' && /^https?:\/\//i.test(b.url.trim())) {
      const url = b.url.trim();
      const example = typeof b.example === 'string' && b.example.trim() ? b.example.trim() : undefined;
      if (url.includes('{{1}}') && !example) continue;
      actions.push({ type: 'URL', text, url, ...(example ? { example } : {}) });
    } else if (type === 'COPY_CODE' && typeof b.example === 'string' && b.example.trim()) {
      actions.push({ type: 'COPY_CODE', text, example: b.example.trim().slice(0, 15) });
    }
  }

  return [...quickReplies, ...actions].slice(0, 3);
}

function normalizeTemplateVariation(
  item: unknown,
  idx: number,
  category: CampaignCategory,
  language: string,
): GeneratedTemplateVariation | null {
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;

  const bodyRaw = typeof obj.body_text === 'string' ? obj.body_text.trim() : '';
  if (!bodyRaw) return null;
  const body_text = bodyRaw.slice(0, TEMPLATE_LIMITS.bodyMaxLength);

  // Ensure {{1}}, {{2}}... indices are contiguous starting at 1 if present.
  const indices = extractVariableIndices(body_text);
  const contiguous = indices.every((n, pos) => n === pos + 1);
  if (!contiguous) return null;

  const rawSamples = Array.isArray(obj.body_samples)
    ? obj.body_samples.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
    : [];
  const body_samples = indices.map((n, pos) => rawSamples[pos] || `sample_${n}`);

  const footerRaw = typeof obj.footer_text === 'string' ? obj.footer_text.trim() : '';
  const footer_text =
    footerRaw && !/\{\{[^}]+\}\}/.test(footerRaw)
      ? footerRaw.slice(0, TEMPLATE_LIMITS.footerMaxLength)
      : undefined;

  const headerRaw = typeof obj.header_text === 'string' ? obj.header_text.trim() : '';
  const header_text =
    headerRaw && extractVariableIndices(headerRaw).length === 0
      ? headerRaw.slice(0, TEMPLATE_LIMITS.headerTextMaxLength)
      : undefined;

  const name = sanitizeTemplateName(
    typeof obj.name === 'string' ? obj.name : '',
    idx,
  );
  const tone =
    typeof obj.tone === 'string' && obj.tone.trim()
      ? obj.tone.trim()
      : `Variation ${idx + 1}`;
  const buttons = normalizeButtons(obj.buttons);

  try {
    validateTemplatePayload({
      name,
      category,
      language,
      header_type: header_text ? 'text' : undefined,
      header_content: header_text,
      body_text,
      footer_text,
      buttons: buttons.length > 0 ? buttons : undefined,
      sample_values: body_samples.length > 0 ? { body: body_samples } : undefined,
    });
  } catch {
    return null;
  }

  return {
    tone,
    name,
    category,
    language,
    ...(header_text ? { header_text } : {}),
    body_text,
    body_samples,
    ...(footer_text ? { footer_text } : {}),
    buttons,
  };
}

export async function generateCampaignVariations(args: {
  config: AiConfig;
  goal: string;
  category: CampaignCategory;
  language?: string;
  audienceNote?: string;
}): Promise<GeneratedTemplateVariation[]> {
  const language = args.language?.trim() || 'en_US';
  const systemPrompt = [
    'You are an expert WhatsApp Business API template strategist.',
    'Generate 6 distinct Meta-compliant WhatsApp template variations for the campaign goal below.',
    'Use these 6 tones in order: Friendly, Urgent, Short, Playful, Offer-first, Personal.',
    'Rules:',
    '- Output ONLY valid JSON (no markdown commentary) matching: {"variations":[{"tone":"Friendly","name":"snake_case_name","header_text":"optional <=60 chars","body_text":"message <=1024 chars using {{1}} if personalized","body_samples":["Ananya"],"footer_text":"optional <=60 chars, no variables","buttons":[{"type":"QUICK_REPLY","text":"Shop now"}]}]}',
    '- Template names must use lowercase a-z, 0-9, underscores only.',
    '- Positional placeholders ({{1}}, {{2}}) in body_text must be contiguous starting at {{1}}, with matching body_samples.',
    '- Never include placeholders in footer_text or header_text.',
    '- Buttons are optional (0-2 buttons). Only use QUICK_REPLY or COPY_CODE (with example code <=15 chars) or URL (valid https:// URL). QUICK_REPLY buttons must appear before URL/COPY_CODE.',
    ...(args.config.systemPrompt?.trim()
      ? [`Business context:\n${args.config.systemPrompt.trim()}`]
      : []),
  ].join('\n');

  const userMsg = [
    `Campaign goal: ${args.goal.trim()}`,
    `Category: ${args.category}`,
    `Language code: ${language}`,
    ...(args.audienceNote?.trim() ? [`Audience note: ${args.audienceNote.trim()}`] : []),
  ].join('\n');

  const { text } = await generateReply({
    config: args.config,
    systemPrompt,
    messages: [{ role: 'user', content: userMsg }],
  });

  const parsed = extractJsonBlock(text);
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { variations?: unknown }).variations)
      ? (parsed as { variations: unknown[] }).variations
      : [];

  const variations: GeneratedTemplateVariation[] = [];
  for (let i = 0; i < rawList.length && variations.length < 6; i++) {
    const v = normalizeTemplateVariation(rawList[i], i, args.category, language);
    if (v) variations.push(v);
  }
  return variations;
}

export async function generateAdCopyVariations(args: {
  config: AiConfig;
  offer: string;
  audience?: string;
  businessName?: string;
}): Promise<GeneratedAdVariation[]> {
  const systemPrompt = [
    'You are a performance marketer writing Click-to-WhatsApp ads for Meta (Facebook & Instagram).',
    'Generate 3 high-converting ad variations that encourage people to tap "Send WhatsApp message".',
    'Output ONLY valid JSON matching: {"ads":[{"angle":"Benefit-led","headline":"<=40 chars","primary_text":"concise ad copy","cta_label":"Send WhatsApp Message","prefilled_whatsapp_message":"short message the user sends when opening WhatsApp","audience_tip":"who to target"}]}',
    ...(args.config.systemPrompt?.trim()
      ? [`Business context:\n${args.config.systemPrompt.trim()}`]
      : []),
  ].join('\n');

  const userMsg = [
    `Offer / product: ${args.offer.trim()}`,
    ...(args.businessName?.trim() ? [`Business name: ${args.businessName.trim()}`] : []),
    ...(args.audience?.trim() ? [`Target audience: ${args.audience.trim()}`] : []),
  ].join('\n');

  const { text } = await generateReply({
    config: args.config,
    systemPrompt,
    messages: [{ role: 'user', content: userMsg }],
  });

  const parsed = extractJsonBlock(text);
  const rawList =
    parsed && typeof parsed === 'object' && Array.isArray((parsed as { ads?: unknown }).ads)
      ? (parsed as { ads: unknown[] }).ads
      : Array.isArray(parsed)
        ? parsed
        : [];

  const ads: GeneratedAdVariation[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const headline = typeof o.headline === 'string' ? o.headline.trim() : '';
    const primary_text = typeof o.primary_text === 'string' ? o.primary_text.trim() : '';
    const prefilled =
      typeof o.prefilled_whatsapp_message === 'string'
        ? o.prefilled_whatsapp_message.trim()
        : '';
    if (!headline || !primary_text) continue;
    ads.push({
      angle: typeof o.angle === 'string' && o.angle.trim() ? o.angle.trim() : `Angle ${ads.length + 1}`,
      headline,
      primary_text,
      cta_label:
        typeof o.cta_label === 'string' && o.cta_label.trim()
          ? o.cta_label.trim()
          : 'Send WhatsApp Message',
      prefilled_whatsapp_message: prefilled || `Hi, I saw your ad about ${args.offer.trim()}.`,
      audience_tip: typeof o.audience_tip === 'string' ? o.audience_tip.trim() : '',
    });
    if (ads.length >= 3) break;
  }
  return ads;
}
