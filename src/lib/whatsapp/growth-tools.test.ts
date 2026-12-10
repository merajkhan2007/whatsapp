import { describe, expect, it } from 'vitest';
import {
  buildWaMeLink,
  buildWhatsAppWidgetSnippet,
  encodeQrMatrix,
  renderQrSvg,
} from './growth-tools';

describe('growth-tools', () => {
  it('builds valid wa.me links with encoded prefilled text', () => {
    expect(buildWaMeLink('+91 98739 40683')).toBe('https://wa.me/919873940683');
    expect(buildWaMeLink('+1 (415) 555-0199', 'Hi! Interested in Glow Serum')).toBe(
      'https://wa.me/14155550199?text=Hi!%20Interested%20in%20Glow%20Serum',
    );
  });

  it('rejects invalid phone lengths', () => {
    expect(() => buildWaMeLink('123')).toThrow(/7 to 15 digits/);
  });

  it('escapes HTML attributes and sanitizes accent color in widget snippet', () => {
    const html = buildWhatsAppWidgetSnippet({
      phone: '+14155550199',
      prefilledMessage: 'Hello <script>',
      buttonText: 'Chat "Now"',
      accentColor: 'javascript:alert(1)',
      position: 'bottom-left',
    });
    expect(html).toContain('href="https://wa.me/14155550199?text=Hello%20%3Cscript%3E"');
    expect(html).toContain('background:#25D366');
    expect(html).toContain('left:20px;');
    expect(html).toContain('<span>Chat &quot;Now&quot;</span>');
  });

  it('encodes QR matrix with valid finder patterns and SVG output', () => {
    const { size, modules } = encodeQrMatrix('https://wa.me/14155550199?text=Hi');
    expect(size).toBeGreaterThanOrEqual(21);
    // Top-left 7x7 finder corners must be dark
    expect(modules[0]).toBe(1);
    expect(modules[6]).toBe(1);
    expect(modules[6 * size]).toBe(1);

    const svg = renderQrSvg('https://wa.me/14155550199?text=Hi');
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('<path d="M');
  });
});
