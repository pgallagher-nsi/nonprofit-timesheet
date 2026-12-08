// Draws the app's tab icon (favicon) and home-screen icon: a white clock on a
// rounded dark-blue square.
//
// Writes static PNGs that Next.js serves automatically:
//   src/app/icon.png        32x32   browser tab icon
//   src/app/apple-icon.png  180x180 phone/tablet home-screen icon
//
// No dependencies (Node's built-in zlib only), so it runs anywhere:
//   node scripts/make-icons.mjs [outDir]
// Re-run after changing the design below, then commit the PNGs.
// (Next.js's generated icons, via next/og, fail to build on Windows here.)

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// ---- Design, on a 32-unit grid ------------------------------------------
const BLUE = [0x1a, 0x3a, 0x6b]; // tailwind brand-800, the app's header colour
const WHITE = [0xff, 0xff, 0xff];
const CORNER = 7; // rounded-square corner radius
const STROKE = 2.6; // ring and hand thickness
const RING_R = 10.5; // clock face radius (centre of the ring line)
const C = 16; // centre
const HANDS = [
  [C, C, C, 9], // minute hand to 12
  [C, C, 20.5, 18.6], // hour hand towards 4
];

const inRoundedSquare = (x, y) => {
  const dx = Math.max(CORNER - x, x - (32 - CORNER), 0);
  const dy = Math.max(CORNER - y, y - (32 - CORNER), 0);
  return x >= 0 && x <= 32 && y >= 0 && y <= 32 && dx * dx + dy * dy <= CORNER * CORNER;
};

const distToSegment = (px, py, [x1, y1, x2, y2]) => {
  const vx = x2 - x1, vy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
};

const isWhite = (x, y) =>
  Math.abs(Math.hypot(x - C, y - C) - RING_R) <= STROKE / 2 ||
  HANDS.some((h) => distToSegment(x, y, h) <= STROKE / 2);

// ---- Rasterise with 4x4 supersampling (smooth edges) --------------------
function render(size) {
  const SS = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let inside = 0, white = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((i + (sx + 0.5) / SS) / size) * 32;
          const y = ((j + (sy + 0.5) / SS) / size) * 32;
          if (!inRoundedSquare(x, y)) continue;
          inside++;
          if (isWhite(x, y)) white++;
        }
      }
      const o = (j * size + i) * 4;
      if (inside === 0) continue; // transparent outside the square
      const w = white / inside;
      for (let k = 0; k < 3; k++) px[o + k] = Math.round(BLUE[k] * (1 - w) + WHITE[k] * w);
      px[o + 3] = Math.round((inside / (SS * SS)) * 255);
    }
  }
  return px;
}

// ---- Minimal PNG encoder (RGBA, 8-bit) ----------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let j = 0; j < size; j++) {
    raw[j * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, j * (size * 4 + 1) + 1, j * size * 4, (j + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Write ---------------------------------------------------------------
const outDir = process.argv[2] ?? join(process.cwd(), "src", "app");
mkdirSync(outDir, { recursive: true });
for (const [name, size] of [["icon.png", 32], ["apple-icon.png", 180]]) {
  writeFileSync(join(outDir, name), png(size, render(size)));
  console.log(`wrote ${join(outDir, name)} (${size}x${size})`);
}
