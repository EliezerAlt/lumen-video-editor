// Genera los iconos de la app (PNG + ICO) sin dependencias externas.
// Uso: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src-tauri', 'icons');
mkdirSync(OUT_DIR, { recursive: true });

// ---------- utilidades PNG ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filtro None
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- dibujo ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

function insideRoundedRect(x, y, cx, cy, half, radius) {
  const dx = Math.abs(x - cx) - (half - radius);
  const dy = Math.abs(y - cy) - (half - radius);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - radius <= 0;
}

function insideTriangle(x, y) {
  const [ax, ay, bx, by, cx, cy] = [0.395, 0.305, 0.395, 0.695, 0.705, 0.5];
  const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
  const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
  const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 4; // supersampling 4x4
  const half = 0.5 - 0.055;
  const radius = 0.23;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          if (!insideRoundedRect(x, y, 0.5, 0.5, half, radius)) continue;
          // degradado diagonal violeta -> cian
          const t = clamp01((x * 0.55 + y * 0.75 - 0.18) / 0.9);
          let cr = Math.round(mix(0x6d, 0x22, t));
          let cg = Math.round(mix(0x5e, 0xd3, t));
          let cb = Math.round(mix(0xfc, 0xee, t));
          // brillo superior sutil
          const sheen = (1 - smooth(0.0, 0.55, y)) * 0.12;
          cr = Math.round(mix(cr, 255, sheen));
          cg = Math.round(mix(cg, 255, sheen));
          cb = Math.round(mix(cb, 255, sheen));
          // sombra suave bajo el triángulo
          if (insideTriangle(x, y - 0.028)) {
            cr = Math.round(cr * 0.72);
            cg = Math.round(cg * 0.72);
            cb = Math.round(cb * 0.72);
          }
          if (insideTriangle(x, y)) {
            cr = 255; cg = 255; cb = 255;
          }
          r += cr; g += cg; b += cb; a += 1;
        }
      }
      const n = SS * SS;
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / a);
        rgba[i + 1] = Math.round(g / a);
        rgba[i + 2] = Math.round(b / a);
        rgba[i + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return encodePng(size, rgba);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

/** Contenedor ICNS con entradas PNG (formato soportado por macOS 10.7+). */
function encodeIcns(entries) {
  const chunks = entries.map(({ type, png }) => {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([header, png]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

const png16 = render(16);
const png32 = render(32);
const png64 = render(64);
const png128 = render(128);
const png256 = render(256);
const png512 = render(512);
const png1024 = render(1024);
writeFileSync(join(OUT_DIR, '32x32.png'), png32);
writeFileSync(join(OUT_DIR, '128x128.png'), png128);
writeFileSync(join(OUT_DIR, '128x128@2x.png'), png256);
writeFileSync(join(OUT_DIR, 'icon.png'), png512);
writeFileSync(join(OUT_DIR, 'icon.ico'), encodeIco([{ size: 32, png: png32 }, { size: 256, png: png256 }]));
writeFileSync(
  join(OUT_DIR, 'icon.icns'),
  encodeIcns([
    { type: 'icp4', png: png16 },
    { type: 'icp5', png: png32 },
    { type: 'icp6', png: png64 },
    { type: 'ic07', png: png128 },
    { type: 'ic08', png: png256 },
    { type: 'ic09', png: png512 },
    { type: 'ic10', png: png1024 },
    { type: 'ic11', png: png32 },
    { type: 'ic12', png: png64 },
    { type: 'ic13', png: png256 },
    { type: 'ic14', png: png512 },
  ]),
);
console.log('Iconos generados en', OUT_DIR);
