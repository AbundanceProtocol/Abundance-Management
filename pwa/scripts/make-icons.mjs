// Writes the app icons into public/ and, if the Android project exists, its launcher icons.
// Pure Node, no image libraries.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const BG = [0x1a, 0x1d, 0x23];
const FG = [0x4b, 0x9c, 0xf5];
const ACCENT = [0xf5, 0x9e, 0x0b];

// Shape in a 0..1 unit square: a peak (triangle) with a critical-path dot at its apex.
function shade(x, y, inset) {
  const s = (v) => (v - inset) / (1 - 2 * inset);
  const u = s(x);
  const v = s(y);
  const apex = { x: 0.5, y: 0.22 };
  if ((u - apex.x) ** 2 + (v - apex.y) ** 2 < 0.075 ** 2) return ACCENT;
  const base = 0.78;
  if (v > apex.y + 0.06 && v < base) {
    const half = ((v - apex.y) / (base - apex.y)) * 0.34;
    const inner = Math.max(0, half - 0.11);
    const d = Math.abs(u - 0.5);
    if (d <= half && (d >= inner || v > base - 0.11)) return FG;
  }
  return null;
}

/**
 * `inset`: margin around the glyph (fraction of size). `radius`: corner radius of the tile
 * (0 = square, 0.5 = circle). `background`: false leaves everything but the glyph transparent.
 */
function png(size, { inset, radius, background = true }) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size;
      const y = (py + 0.5) / size;
      const cx = Math.min(Math.max(x, radius), 1 - radius);
      const cy = Math.min(Math.max(y, radius), 1 - radius);
      const inside = (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
      const glyph = inside ? shade(x, y, inset) : null;
      const color = glyph ?? (inside && background ? BG : null);
      const o = py * (size * 4 + 1) + 1 + px * 4;
      if (color) {
        raw[o] = color[0];
        raw[o + 1] = color[1];
        raw[o + 2] = color[2];
        raw[o + 3] = 255;
      }
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const table = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const TILE = { inset: 0.1, radius: 0.22 };
const MASKABLE = { inset: 0.18, radius: 0 };

const pub = new URL("../public/", import.meta.url);
mkdirSync(pub, { recursive: true });
writeFileSync(new URL("icon-192.png", pub), png(192, TILE));
writeFileSync(new URL("icon-512.png", pub), png(512, TILE));
writeFileSync(new URL("icon-512-maskable.png", pub), png(512, MASKABLE));
writeFileSync(new URL("apple-touch-icon.png", pub), png(180, MASKABLE));
writeFileSync(
  new URL("icon.svg", pub),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="#1a1d23"/>
  <path d="M50 30 L77 72 L23 72 Z M50 43 L66 63 L34 63 Z" fill="#4b9cf5" fill-rule="evenodd"/>
  <circle cx="50" cy="27" r="6" fill="#f59e0b"/>
</svg>
`
);
console.log("Web icons written to public/");

const res = new URL("../android/app/src/main/res/", import.meta.url);
if (existsSync(res)) {
  // Launcher icon is 48dp; the adaptive-icon foreground layer is 108dp with the glyph kept
  // inside the central 66dp safe zone (inset ≈ 0.3) so every launcher mask leaves it intact.
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [name, scale] of Object.entries(densities)) {
    const dir = new URL(`mipmap-${name}/`, res);
    mkdirSync(dir, { recursive: true });
    writeFileSync(new URL("ic_launcher.png", dir), png(48 * scale, TILE));
    writeFileSync(new URL("ic_launcher_round.png", dir), png(48 * scale, { inset: 0.14, radius: 0.5 }));
    writeFileSync(
      new URL("ic_launcher_foreground.png", dir),
      png(108 * scale, { inset: 0.3, radius: 0, background: false })
    );
  }
  console.log("Android launcher icons written to android/app/src/main/res/");
}
