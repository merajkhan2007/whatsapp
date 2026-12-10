import { describe, expect, it, vi } from 'vitest';
import {
  generateAdCopyVariations,
  generateCampaignVariations,
  sanitizeTemplateName,
} from './campaign-generator';
import type { AiConfig } from './types';

const mockGenerateReply = vi.fn();

vi.mock('./generate', () => ({
  generateReply: (...args: unknown[]) => mockGenerateReply(...args),
}));

const testConfig: AiConfig = {
  provider: 'openai',
  model: 'gpt-5.4-mini',
  apiKey: 'sk-test',
  baseUrl: null,
  embeddingsApiKey: null,
  systemPrompt: 'Skincare D2C brand',
  isActive: true,
  autoReplyEnabled: false,
  autoReplyMaxPerConversation: 3,
  handoffAgentId: null,
};

describe('campaign-generator', () => {
  it('sanitizes template names to Meta snake_case rules', () => {
    expect(sanitizeTemplateName('Glow Serum!! 15% Off', 0)).toBe('glow_serum_15_off');
    expect(sanitizeTemplateName('---', 2)).toBe('campaign_template_3');
  });

  it('parses and validates Meta-compliant template variations and drops invalid ones', async () => {
    mockGenerateReply.mockResolvedValueOnce({
      text: JSON.stringify({
        variations: [
          {
            tone: 'Friendly',
            name: 'Glow Refill Friendly!',
            header_text: 'Restock reminder',
            body_text: 'Hi {{1}}, your Glow Serum is ready at 15% off.',
            body_samples: ['Ananya'],
            footer_text: 'Reply STOP to opt out',
            buttons: [{ type: 'QUICK_REPLY', text: 'Reorder now' }],
          },
          {
            tone: 'Broken',
            name: 'bad_vars',
            body_text: 'Hi {{2}} skipped first var',
          },
          {
            tone: 'Offer-first',
            name: 'glow_offer_15',
            body_text: 'Get 15% off your next order today!',
            buttons: [{ type: 'COPY_CODE', text: 'Copy code', example: 'GLOW15' }],
          },
        ],
      }),
      handoff: false,
      usage: null,
    });

    const result = await generateCampaignVariations({
      config: testConfig,
      goal: '15% off reorder reminder for Glow Serum',
      category: 'Marketing',
      language: 'en_US',
    });

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      tone: 'Friendly',
      name: 'glow_refill_friendly',
      category: 'Marketing',
      body_samples: ['Ananya'],
    });
    expect(result[1]).toMatchObject({
      tone: 'Offer-first',
      name: 'glow_offer_15',
      buttons: [{ type: 'COPY_CODE', text: 'Copy code', example: 'GLOW15' }],
    });
  });

  it('parses Click-to-WhatsApp ad copy variations from fenced JSON', async () => {
    mockGenerateReply.mockResolvedValueOnce({
      text: '```json\n{"ads":[{"angle":"Benefit-led","headline":"Glow in 7 Days","primary_text":"Chat with our skincare specialist on WhatsApp.","cta_label":"Send WhatsApp Message","prefilled_whatsapp_message":"Hi, tell me about Glow Serum!","audience_tip":"Women 22-40"}]}\n```',
      handoff: false,
      usage: null,
    });

    const ads = await generateAdCopyVariations({
      config: testConfig,
      offer: 'Vitamin C Glow Serum',
    });

    expect(ads).toHaveLength(1);
    expect(ads[0].headline).toBe('Glow in 7 Days');
    expect(ads[0].prefilled_whatsapp_message).toBe('Hi, tell me about Glow Serum!');
  });
});
