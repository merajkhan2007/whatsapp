/**
 * Free WhatsApp growth utilities (no external network calls or payments):
 *   1. `buildWaMeLink` — official `https://wa.me/<digits>?text=...` generator
 *   2. `buildWhatsAppWidgetSnippet` — safe floating website chat button snippet
 *   3. `renderQrSvg` — self-contained ISO 18004 QR Code (Byte mode, ECC-M) SVG
 */

export function normalizeWaPhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function buildWaMeLink(phone: string, prefilledMessage?: string): string {
  const digits = normalizeWaPhoneDigits(phone);
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Phone number must contain 7 to 15 digits including country code.');
  }
  const base = `https://wa.me/${digits}`;
  const trimmed = prefilledMessage?.trim();
  if (!trimmed) return base;
  return `${base}?text=${encodeURIComponent(trimmed)}`;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeHexColor(color: string | undefined): string {
  const trimmed = (color ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : '#25D366';
}

export interface WidgetSnippetOptions {
  phone: string;
  prefilledMessage?: string;
  buttonText?: string;
  accentColor?: string;
  position?: 'bottom-right' | 'bottom-left';
}

export function buildWhatsAppWidgetSnippet(opts: WidgetSnippetOptions): string {
  const href = buildWaMeLink(opts.phone, opts.prefilledMessage);
  const label = (opts.buttonText?.trim() || 'Chat on WhatsApp').slice(0, 40);
  const bg = sanitizeHexColor(opts.accentColor);
  const side = opts.position === 'bottom-left' ? 'left:20px;' : 'right:20px;';

  return [
    '<!-- WhatsApp Chat Button -->',
    `<a href="${escapeHtmlAttr(href)}" target="_blank" rel="noopener noreferrer"`,
    `   style="position:fixed;bottom:20px;${side}z-index:9999;display:inline-flex;align-items:center;gap:8px;padding:12px 18px;border-radius:9999px;background:${bg};color:#ffffff;font-family:system-ui,-apple-system,sans-serif;font-size:14px;font-weight:600;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,0.18);">`,
    `  <span>${escapeHtmlAttr(label)}</span>`,
    '</a>',
  ].join('\n');
}

// ============================================================
// Minimal ISO 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..10)
// ============================================================

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecCount: number): number[] {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Array<number>(data.length + ecCount).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version 1..10 tables for ECC Level M:
// [totalCodewords, ecPerBlock, blocksG1, dataPerBlockG1, blocksG2, dataPerBlockG2]
const VERSION_M_SPECS: ReadonlyArray<
  readonly [number, number, number, number, number, number]
> = [
  [0, 0, 0, 0, 0, 0], // placeholder index 0
  [26, 10, 1, 16, 0, 0], // v1: max 14 bytes
  [44, 16, 1, 28, 0, 0], // v2: max 26 bytes
  [70, 26, 1, 44, 0, 0], // v3: max 42 bytes
  [100, 18, 2, 32, 0, 0], // v4: max 62 bytes
  [134, 24, 2, 43, 0, 0], // v5: max 84 bytes
  [172, 16, 4, 27, 0, 0], // v6: max 106 bytes
  [196, 18, 4, 31, 0, 0], // v7: max 122 bytes
  [242, 22, 2, 38, 2, 39], // v8: max 152 bytes
  [292, 22, 3, 36, 2, 37], // v9: max 180 bytes
  [346, 26, 4, 43, 1, 44], // v10: max 213 bytes
];

const ALIGNMENT_POSITIONS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// BCH(15, 5) format strings for ECC Level M (00) and masks 0..7, XORed with 0x5412
const FORMAT_BITS_M = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

// BCH(18, 6) version info for versions 7..10
const VERSION_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

function chooseVersionM(byteLen: number): number {
  for (let v = 1; v < VERSION_M_SPECS.length; v++) {
    const [, , b1, d1, b2, d2] = VERSION_M_SPECS[v];
    const totalDataCodewords = b1 * d1 + b2 * d2;
    const headerBits = 4 + (v >= 10 ? 16 : 8);
    const neededCodewords = Math.ceil((headerBits + byteLen * 8) / 8);
    if (neededCodewords <= totalDataCodewords) return v;
  }
  throw new Error('Text is too long for QR SVG generation (max ~212 bytes).');
}

function encodeDataCodewords(bytes: Uint8Array, version: number): number[] {
  const [, , b1, d1, b2, d2] = VERSION_M_SPECS[version];
  const totalData = b1 * d1 + b2 * d2;
  const bits: number[] = [];
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (const byte of bytes) pushBits(byte, 8);

  const capacityBits = totalData * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    codewords.push(val);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalData) {
    codewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }
  return codewords;
}

function buildFinalBitstream(data: number[], version: number): number[] {
  const [, ecPerBlock, b1, d1, b2, d2] = VERSION_M_SPECS[version];
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const blk = data.slice(offset, offset + d1);
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = data.slice(offset, offset + d2);
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecPerBlock));
  }

  const interleaved: number[] = [];
  const maxD = Math.max(d1, d2);
  for (let i = 0; i < maxD; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      interleaved.push(blk[i]);
    }
  }

  const bits: number[] = [];
  for (const cw of interleaved) {
    for (let b = 7; b >= 0; b--) bits.push((cw >>> b) & 1);
  }
  return bits;
}

function buildMatrix(version: number): { modules: Int8Array; isFunction: Uint8Array; size: number } {
  const size = version * 4 + 17;
  const modules = new Int8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    modules[r * size + c] = dark ? 1 : 0;
    isFunction[r * size + c] = 1;
  };

  const drawFinder = (row: number, col: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = row + dy;
        const c = col + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
        setFn(r, c, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = ALIGNMENT_POSITIONS[version];
  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dy), Math.abs(dx));
          setFn(r + dy, c + dx, dist !== 1);
        }
      }
    }
  }

  // Dark module
  setFn(4 * version + 9, 8, true);

  // Reserve format info
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunction[8 * size + i] = 1;
      isFunction[i * size + 8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8 * size + (size - 1 - i)] = 1;
    if (i < 7) isFunction[(size - 1 - i) * size + 8] = 1;
  }

  // Version info for v >= 7
  if (version >= 7) {
    const vBits = VERSION_BITS[version];
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(b, a, bit);
      setFn(a, b, bit);
    }
  }

  return { modules, isFunction, size };
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyFormatBits(modules: Int8Array, size: number, mask: number) {
  const fmt = FORMAT_BITS_M[mask];
  for (let i = 0; i <= 5; i++) modules[8 * size + i] = (fmt >>> i) & 1;
  modules[8 * size + 7] = (fmt >>> 6) & 1;
  modules[8 * size + 8] = (fmt >>> 7) & 1;
  modules[7 * size + 8] = (fmt >>> 8) & 1;
  for (let i = 9; i < 15; i++) modules[(14 - i) * size + 8] = (fmt >>> i) & 1;

  for (let i = 0; i < 8; i++) modules[8 * size + (size - 1 - i)] = (fmt >>> i) & 1;
  for (let i = 8; i < 15; i++) modules[(size - 15 + i) * size + 8] = (fmt >>> i) & 1;
}

function scoreMask(modules: Int8Array, size: number): number {
  let penalty = 0;
  // Rule 1: adjacent modules in row/col with same color
  for (let r = 0; r < size; r++) {
    let runColor = modules[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const val = modules[r * size + c];
      if (val === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const val = modules[r * size + c];
      if (val === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c];
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

export function encodeQrMatrix(text: string): { size: number; modules: Int8Array } {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersionM(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, version);
  const bits = buildFinalBitstream(dataCodewords, version);
  const { modules: base, isFunction, size } = buildMatrix(version);

  // Place data bits in zig-zag order
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row * size + col]) {
          const bit = bitIdx < bits.length ? bits[bitIdx++] : 0;
          base[row * size + col] = bit;
        }
      }
    }
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = new Int8Array(base);

  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Int8Array(base);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r * size + c] && maskBit(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    applyFormatBits(candidate, size, mask);
    const sc = scoreMask(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  void bestMask;
  return { size, modules: bestModules };
}

export function renderQrSvg(
  text: string,
  options: { pixelSize?: number; quietZone?: number } = {},
): string {
  const pixelSize = options.pixelSize ?? 220;
  const quietZone = options.quietZone ?? 4;
  const { size, modules } = encodeQrMatrix(text);
  const total = size + quietZone * 2;
  const rects: string[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r * size + c] === 1) {
        rects.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges">`,
    `<rect width="${total}" height="${total}" fill="#ffffff"/>`,
    `<path d="${rects.join('')}" fill="#000000"/>`,
    '</svg>',
  ].join('');
}
