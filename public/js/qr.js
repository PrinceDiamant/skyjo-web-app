/**
 * Compact, zero-dependency ISO/IEC 18004 QR Code SVG generator (Versions 1–5, EC Level L, Byte mode).
 * Handles room invite URLs up to 106 UTF-8 bytes with crisp vector rendering.
 */

const VERSIONS = [
  null,
  { size: 21, dataBytes: 19, ecBytes: 7, align: [] },
  { size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
  { size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] },
];

// GF(256) exp/log tables for primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsRemainder(data, ecCount) {
  // Generator polynomial prod_{i=0}^{ecCount-1} (x - alpha^i)
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(gen.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], factor);
    }
    gen = next;
  }
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1];
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function encodeFormatBits(ecLevelBits, maskId) {
  const data = (ecLevelBits << 3) | maskId;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function maskCond(maskId, r, c) {
  switch (maskId) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(grid, size) {
  let score = 0;
  // Rule 1: runs of 5+ identical modules in row/col
  for (let r = 0; r < size; r++) {
    let runVal = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === runVal) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runVal = grid[r][c];
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runVal = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === runVal) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runVal = grid[r][c];
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  return score;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 0;
  for (let v = 1; v < VERSIONS.length; v++) {
    // 4-bit mode + 8-bit length + 8*N data + 4-bit terminator fits in dataBytes*8
    if (bytes.length <= VERSIONS[v].dataBytes - 2) {
      ver = v;
      break;
    }
  }
  if (!ver) return null;

  const { size, dataBytes, ecBytes, align } = VERSIONS[ver];

  // Build bit stream: Byte mode (0100), 8-bit length, payload bytes, terminator, pad
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const totalDataBits = dataBytes * 8;
  const termLen = Math.min(4, totalDataBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataBytes + ecBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    codewords[byteIdx++] = b;
  }
  const pads = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < dataBytes) {
    codewords[byteIdx++] = pads[padIdx++ & 1];
  }
  const ec = rsRemainder(codewords.subarray(0, dataBytes), ecBytes);
  codewords.set(ec, dataBytes);

  // Place function modules
  const base = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const setFunc = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      base[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isDark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, isDark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns (skip corners occupied by finders)
  for (const r of align) {
    for (const c of align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    setFunc(8, i, 0);
    setFunc(i, 8, 0);
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, 0);
    setFunc(i, 8, 0);
  }
  setFunc(size - 8, 8, 1); // Dark module (4*V + 9, 8)

  // Place data + EC bits in standard upward/downward 2-column zigzag
  let bitPos = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitPos < totalBits) {
          bit = (codewords[bitPos >> 3] >> (7 - (bitPos & 7))) & 1;
          bitPos++;
        }
        base[r][c] = bit;
      }
    }
    upward = !upward;
  }

  // Choose lowest-penalty mask (0..7)
  let bestGrid = null;
  let bestPenalty = Infinity;
  for (let maskId = 0; maskId < 8; maskId++) {
    const g = base.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCond(maskId, r, c)) {
          g[r][c] ^= 1;
        }
      }
    }
    // Write format info (EC Level L = 0b01)
    const fmt = encodeFormatBits(0b01, maskId);
    for (let i = 0; i <= 5; i++) g[8][i] = (fmt >> (14 - i)) & 1;
    g[8][7] = (fmt >> 8) & 1;
    g[8][8] = (fmt >> 7) & 1;
    g[7][8] = (fmt >> 6) & 1;
    for (let i = 0; i <= 5; i++) g[5 - i][8] = (fmt >> (5 - i)) & 1;
    for (let i = 0; i <= 7; i++) g[8][size - 1 - i] = (fmt >> i) & 1;
    for (let i = 0; i <= 6; i++) g[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
    g[size - 8][8] = 1;

    const pen = penaltyScore(g, size);
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestGrid = g;
    }
  }
  return bestGrid;
}

export function renderQrSvg(text, { fg = '#10292c', bg = '#ffffff', quiet = 3 } = {}) {
  const matrix = generateQrMatrix(text);
  if (!matrix) return '';
  const size = matrix.length;
  const full = size + quiet * 2;
  const paths = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges" role="img" aria-label="Raum QR-Code"><rect width="${full}" height="${full}" fill="${bg}" rx="2"/><path d="${paths.join('')}" fill="${fg}"/></svg>`;
}
