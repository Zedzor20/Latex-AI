/**
 * Regenerates every Latex logo + icon asset from the provider-supplied emblem
 * raster (.freebuff/logo-source.png) with no image dependencies: the PNG
 * decoder and encoder are implemented here on top of node:zlib.
 *
 *   .freebuff/logo-source.png
 *     -> src/renderer/src/assets/latex-logo.png   512r, background keyed out
 *     -> build/icon.png                           512r, rounded dark tile
 *     -> build/icon-16/32/48/128/256.png
 *     -> build/icon.ico                           256r PNG-embedded ICO
 *     -> build/icon.svg                           inline-PNG fallback
 *
 * Run: node .freebuff/make-icon.mjs [--probe]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, ".freebuff", "logo-source.png");
const buildDir = path.join(root, "build");
const uiLogoPath = path.join(root, "src", "renderer", "src", "assets", "latex-logo.png");
const PROBE = process.argv.includes("--probe");

/* ------------------------------------------------------------- PNG decode */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Minimal PNG reader: 8-bit truecolour (RGB / RGBA), non-interlaced. */
function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    }
    offset += 12 + len;
  }
  if (depth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`unsupported PNG (depth ${depth}, colour type ${colorType})`);
  }
  if (interlace !== 0) throw new Error("interlaced PNGs are not supported");

  const channels = colorType === 2 ? 3 : 4;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let i = 0; i < stride; i++) {
      const x = raw[pos + i];
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) v = x + paeth(a, b, c);
      else throw new Error(`bad row filter ${filter}`);
      cur[i] = v & 0xff;
    }
    pos += stride;
    for (let x = 0; x < width; x++) {
      const s = x * channels;
      const d = (y * width + x) * 4;
      out[d] = cur[s];
      out[d + 1] = cur[s + 1];
      out[d + 2] = cur[s + 2];
      out[d + 3] = channels === 4 ? cur[s + 3] : 255;
    }
    cur.copy(prev);
  }
  return { width, height, data: out };
}

/* ------------------------------------------------------------- tinting */

// Tunables, all measured against the source emblem.
const KEY_LO = 18; // distance from the background where the alpha ramp starts
const KEY_HI = 42; // …and where it is fully opaque
// Both paddings are the emblem's own breathing room. Deliberately generous:
// the glossy LA reads better as a mark ON its dark field than as a glyph that
// fills the square edge to edge.
const UI_PAD = 0.22; // transparent UI mark (sidebar / home / about)
const ICON_PAD = 0.26; // OS icon + splash tile
const TILE_MARGIN = 0.0625;
const TILE_RADIUS = 0.21875;

/** Flatten the dark studio background to alpha, un-premultiplying the shadow. */
function keyOut(img, bg, lo, hi) {
  const out = Buffer.alloc(img.width * img.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const d = distance(img.data[i], img.data[i + 1], img.data[i + 2], bg);
    let t = (d - lo) / (hi - lo);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const a = t * t * (3 - 2 * t); // smoothstep keeps the glyph edges soft
    out[i + 3] = Math.round(a * 255);
    if (a <= 0) continue;
    // observed = a*C + (1-a)*bg, so recover C to avoid a dark fringe on light themes
    for (let k = 0; k < 3; k++) {
      const c = (img.data[i + k] - bg[k] * (1 - a)) / a;
      out[i + k] = c < 0 ? 0 : c > 255 ? 255 : Math.round(c);
    }
  }
  return { width: img.width, height: img.height, data: out };
}

/** Rounded-rectangle alpha mask, mirroring the original icon's silhouette. */
function roundTile(img) {
  const n = img.width;
  const out = Buffer.from(img.data);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n;
      const v = (y + 0.5) / n;
      const d = sdfRoundRect(u, v, TILE_MARGIN, TILE_MARGIN, 1 - TILE_MARGIN, 1 - TILE_MARGIN, TILE_RADIUS);
      const cover = d <= 0 ? 1 : Math.max(0, 1 - d * n);
      const i = (y * n + x) * 4;
      out[i + 3] = Math.round(out[i + 3] * cover);
    }
  }
  return { width: n, height: n, data: out };
}

/** Signed distance to a rounded rectangle (negative = inside). */
function sdfRoundRect(px, py, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hw = (x1 - x0) / 2 - r;
  const hh = (y1 - y0) / 2 - r;
  const dx = Math.max(Math.abs(px - cx) - hw, 0);
  const dy = Math.max(Math.abs(py - cy) - hh, 0);
  return Math.sqrt(dx * dx + dy * dy) - r;
}

/** SVG wrapper around the raster, so a browser/build step always has a vector entry. */
function svgIcon(png, size) {
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><image width="${size}" height="${size}" href="data:image/png;base64,${png.toString(
    "base64"
  )}"/></svg>`;
}

/* ------------------------------------------------------------- PNG encode */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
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
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** RGBA (width x height) -> PNG bytes. */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    PNG_SIG,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Single-image ICO with a PNG-embedded 256px frame (valid on Vista+). */
function encodeIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count
  const entry = Buffer.alloc(16);
  entry[0] = 0; // width 256
  entry[1] = 0; // height 256
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // payload offset
  return Buffer.concat([header, entry, png]);
}

/* --------------------------------------------------------- main pipeline */

const source = decodePng(fs.readFileSync(sourcePath));
const bg = backgroundOf(source);
const box = emblemBox(source, bg, KEY_LO);

if (PROBE) {
  const bands = new Array(12).fill(0);
  for (let i = 0; i < source.data.length; i += 4) {
    const d = distance(source.data[i], source.data[i + 1], source.data[i + 2], bg);
    if (d > 0) bands[Math.min(11, Math.floor(d / 24))]++;
  }
  console.log(`source      ${source.width}x${source.height}`);
  console.log(`background  rgb(${bg.join(",")})`);
  console.log(`emblem box  x ${box.x0}..${box.x1}  y ${box.y0}..${box.y1}  (${box.x1 - box.x0 + 1}x${box.y1 - box.y0 + 1})`);
  console.log(`peak        ${box.peak}`);
  console.log(`distance histogram (24-wide bands, pixels above 0): ${bands.join(" ")}`);
  process.exit(0);
}

fs.mkdirSync(buildDir, { recursive: true });

// UI mark: the emblem alone on transparency, so it sits on any theme surface.
const uiMark = resample(keyOut(squareCrop(source, box, UI_PAD), bg, KEY_LO, KEY_HI), 512);
fs.writeFileSync(uiLogoPath, encodePng(512, 512, uiMark.data));

// OS icon: the emblem on its own dark studio tile, rounded like the old icon.
const tileSource = squareCrop(source, box, ICON_PAD);
const sizes = [512, 256, 128, 48, 32, 16];
for (const size of sizes) {
  const tile = roundTile(resample(tileSource, size));
  const name = size === 512 ? "icon.png" : `icon-${size}.png`;
  fs.writeFileSync(path.join(buildDir, name), encodePng(size, size, tile.data));
}
const icoFrame = encodePng(256, 256, roundTile(resample(tileSource, 256)).data);
fs.writeFileSync(path.join(buildDir, "icon.ico"), encodeIco(icoFrame));
fs.writeFileSync(path.join(buildDir, "icon.svg"), svgIcon(icoFrame, 256));

console.log(`ui logo  -> ${path.relative(root, uiLogoPath)} (512x512, transparent)`);
console.log("icon set -> build/: " + fs.readdirSync(buildDir).filter((f) => f.startsWith("icon")).join(", "));
for (const size of sizes) {
  const p = path.join(buildDir, size === 512 ? "icon.png" : `icon-${size}.png`);
  console.log(`  icon${size === 512 ? ".png" : `-${size}.png`}  ${fs.statSync(p).size} bytes`);
}
console.log(`  icon.ico  ${fs.statSync(path.join(buildDir, "icon.ico")).size} bytes`);

if (process.argv.includes("--verify")) {
  const check = (file, label) => {
    const img = decodePng(fs.readFileSync(file));
    let clear = 0;
    let solid = 0;
    let soft = 0;
    let darkestSolid = 255;
    for (let i = 0; i < img.data.length; i += 4) {
      const a = img.data[i + 3];
      if (a === 0) clear++;
      else if (a === 255) {
        solid++;
        darkestSolid = Math.min(darkestSolid, Math.max(img.data[i], img.data[i + 1], img.data[i + 2]));
      } else soft++;
    }
    const px = (x, y) => {
      const i = (y * img.width + x) * 4;
      return `rgba(${img.data[i]},${img.data[i + 1]},${img.data[i + 2]},${img.data[i + 3]})`;
    };
    const total = img.width * img.height;
    console.log(`${label} ${img.width}x${img.height}`);
    console.log(`  clear ${((clear / total) * 100).toFixed(1)}%  solid ${((solid / total) * 100).toFixed(1)}%  soft ${((soft / total) * 100).toFixed(1)}%`);
    console.log(`  brightest channel of the darkest solid pixel: ${darkestSolid}`);
    console.log(`  corner(2,2) ${px(2, 2)}  centre ${px(img.width >> 1, img.height >> 1)}  left-third ${px(img.width >> 2, img.height >> 1)}  right-third ${px((img.width * 3) >> 2, img.height >> 1)}`);
  };
  check(uiLogoPath, "ui logo");
  check(path.join(buildDir, "icon-32.png"), "icon 32");
  check(path.join(buildDir, "icon.png"), "icon 512");

  // How much of the square the LA glyph actually covers. The icon tile is
  // opaque inside its rounded mask, so the clear/solid split above cannot see
  // the emblem's size — this bbox is the ground truth for the padding knobs.
  const measure = (file, label) => {
    const img = decodePng(fs.readFileSync(file));
    let x0 = img.width;
    let y0 = img.height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        if (img.data[i + 3] > 128 && Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) > 60) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    console.log(`${label} ${img.width}px  emblem bbox ${w}x${h}`);
    console.log(`  width share ${((w / img.width) * 100).toFixed(1)}%  height share ${((h / img.height) * 100).toFixed(1)}%  margin ${x0}px`);
  };
  measure(path.join(buildDir, "icon.png"), "icon 512");
  measure(path.join(buildDir, "icon-256.png"), "icon 256");
  measure(uiLogoPath, "ui logo");
}

/* --------------------------------------------------- analysis + resampling */

/** Median-ish background colour taken from the four corners. */
function backgroundOf(img) {
  const patch = Math.max(8, Math.round(Math.min(img.width, img.height) * 0.02));
  const sums = [0, 0, 0];
  let n = 0;
  const corners = [
    [0, 0],
    [img.width - patch, 0],
    [0, img.height - patch],
    [img.width - patch, img.height - patch],
  ];
  for (const [cx, cy] of corners) {
    for (let y = cy; y < cy + patch; y++) {
      for (let x = cx; x < cx + patch; x++) {
        const i = (y * img.width + x) * 4;
        sums[0] += img.data[i];
        sums[1] += img.data[i + 1];
        sums[2] += img.data[i + 2];
        n++;
      }
    }
  }
  return [Math.round(sums[0] / n), Math.round(sums[1] / n), Math.round(sums[2] / n)];
}

/** Max per-channel distance from `bg`, i.e. how unlike the background a pixel is. */
function distance(r, g, b, bg) {
  return Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]));
}

/** Bounding box of everything meaningfully brighter/different than `bg`. */
function emblemBox(img, bg, threshold) {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  let peak = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const d = distance(img.data[i], img.data[i + 1], img.data[i + 2], bg);
      if (d > peak) peak = d;
      if (d <= threshold) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error("no emblem found above the background");
  return { x0, y0, x1, y1, peak };
}

/** Square crop of `img` around `box`, grown by `pad` of the box's long side. */
function squareCrop(img, box, pad) {
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const side = Math.min(img.width, img.height, Math.round(Math.max(w, h) * (1 + pad * 2)));
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  let sx = Math.round(cx - side / 2);
  let sy = Math.round(cy - side / 2);
  sx = Math.max(0, Math.min(img.width - side, sx));
  sy = Math.max(0, Math.min(img.height - side, sy));
  const data = Buffer.alloc(side * side * 4);
  for (let y = 0; y < side; y++) {
    img.data.copy(data, y * side * 4, ((sy + y) * img.width + sx) * 4, ((sy + y) * img.width + sx + side) * 4);
  }
  return { width: side, height: side, data };
}

/** Area-average downscale (exact box filter when the ratio is close to whole). */
function resample(img, size) {
  const out = Buffer.alloc(size * size * 4);
  const scale = img.width / size;
  for (let y = 0; y < size; y++) {
    const sy0 = Math.floor(y * scale);
    const sy1 = Math.max(sy0 + 1, Math.min(img.height, Math.ceil((y + 1) * scale)));
    for (let x = 0; x < size; x++) {
      const sx0 = Math.floor(x * scale);
      const sx1 = Math.max(sx0 + 1, Math.min(img.width, Math.ceil((x + 1) * scale)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * img.width + sx) * 4;
          // weight colour by its own alpha so transparent areas cannot darken edges
          const w = img.data[i + 3] / 255;
          r += img.data[i] * w;
          g += img.data[i + 1] * w;
          b += img.data[i + 2] * w;
          a += img.data[i + 3];
          n += 1;
        }
      }
      const alphaSum = a / 255;
      const d = (y * size + x) * 4;
      out[d] = alphaSum > 0 ? Math.round(r / alphaSum) : 0;
      out[d + 1] = alphaSum > 0 ? Math.round(g / alphaSum) : 0;
      out[d + 2] = alphaSum > 0 ? Math.round(b / alphaSum) : 0;
      out[d + 3] = Math.round(a / n);
    }
  }
  return { width: size, height: size, data: out };
}
