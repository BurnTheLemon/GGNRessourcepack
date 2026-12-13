#!/usr/bin/env node
/*
 * emoji_frames.js - register an animated emoji strip with the Text Effects pack.
 * Zero dependencies (Node 14+).
 *
 * A strip is ONE png with the frames stacked vertically (one frame per row):
 *   16 x 96 px = 12 frames of 16x8     64 x 256 px = 4 frames of 64x64
 *
 * Prints (or with --write, writes):
 *   1. font provider entries  -> your font json (e.g. zestkit.json)
 *   2. the _config.glsl line  -> TEXT_FRAMES(R, G, FRAMES, TICKS)
 *   3. a ready-to-use JSON text component for /tellraw, /title, signs, books ...
 *
 * SIZE  = --height (drawn height in font pixels; texture resolution doesn't matter)
 * SPEED = --ticks (game ticks per frame, 20 = 1 s) and the tag color --tag
 *
 * Usage:
 *   node emoji_frames.js STRIP.png --name frog --frames 12 --height 8 --ticks 2 \
 *        --tag 4E5C --texture minecraft:custom/rainbowfrog_strip.png \
 *        [--ascent N] [--start E100] [--font zestkit.json] [--config _config.glsl] [--write]
 */
const fs = require('fs');
const zlib = require('zlib');

// ---------- minimal PNG decoder (alpha channel only is needed) ----------
function readPngAlpha(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32BE(0) !== 0x89504e47) die('not a PNG: ' + file);
  let pos = 8, w, h, depth, ctype, interlace, plte = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (interlace) die('interlaced PNGs are not supported; re-save without interlacing');
  const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  const bpp = Math.max(1, (chans * depth) >> 3);
  const stride = (w * chans * depth + 7) >> 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const cur = Buffer.alloc(stride), prev = Buffer.alloc(stride);
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    raw.copy(cur, 0, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = cur[i];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      let al = 255;
      if (ctype === 6) al = depth === 16 ? cur[x * 8 + 6] : cur[x * 4 + 3];
      else if (ctype === 4) al = depth === 16 ? cur[x * 4 + 2] : cur[x * 2 + 1];
      else if (ctype === 3) {
        const idx = depth === 8 ? cur[x] : (cur[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        al = trns && idx < trns.length ? trns[idx] : 255;
      } else if (trns && (ctype === 0 || ctype === 2)) al = 255; // color-key transparency is ignored by vanilla fonts' alpha test anyway
      alpha[y * w + x] = al;
    }
    cur.copy(prev);
  }
  return { w, h, alpha };
}

function die(msg) { console.error(msg); process.exit(1); }

// ---------- args ----------
const argv = process.argv.slice(2);
const opt = {}; let strip = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--write') opt.write = true;
  else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
  else strip = argv[i];
}
if (!strip || !opt.name || !opt.height || !opt.tag || !opt.texture) {
  die('usage: node emoji_frames.js STRIP.png --name N --height H --tag 4E5C --texture minecraft:custom/x.png [--frames N] [--ticks T] [--ascent A] [--start HEX] [--font f.json] [--config _config.glsl] [--write]');
}
if (!/^[0-9a-f]{4}$/i.test(opt.tag)) die('--tag must be 4 hex digits, e.g. 4E5C');

const img = readPngAlpha(strip);
const frames = opt.frames ? parseInt(opt.frames) : Math.max(1, Math.floor(img.h / img.w));
if (img.h % frames) die(`image height ${img.h} is not divisible by ${frames} frames`);
if (frames > 256) die('max 256 frames (the frame index lives in one color byte)');
const cellH = img.h / frames;
const height = parseFloat(opt.height);
const ticks = opt.ticks ? parseFloat(opt.ticks) : 2;
const ascent = opt.ascent !== undefined ? parseInt(opt.ascent) : Math.floor(height);
const scale = height / cellH;
const R = parseInt(opt.tag.slice(0, 2), 16), G = parseInt(opt.tag.slice(2), 16);
const hex2 = n => n.toString(16).toUpperCase().padStart(2, '0');
const esc = s => [...s].map(ch => '\\u' + ch.codePointAt(0).toString(16).padStart(4, '0')).join('');

// vanilla bitmap advance: right-most opaque column (1-based) * scale, rounded, + 1
function advance(f) {
  let wid = 0;
  for (let x = 0; x < img.w; x++)
    for (let y = f * cellH; y < (f + 1) * cellH; y++)
      if (img.alpha[y * img.w + x] > 0) { wid = x + 1; break; }
  return wid === 0 ? 0 : Math.floor(0.5 + wid * scale) + 1;
}
const advs = Array.from({ length: frames }, (_, i) => advance(i));
const empty = advs.map((v, i) => v === 0 ? i : -1).filter(i => i >= 0);
if (empty.length) console.error(`WARNING: frame(s) ${empty} are fully transparent; vanilla drops empty glyphs, so they will not render.`);
const uniq = [...new Set(advs)];
if (uniq.length > 1) console.error(`NOTE: frame advances differ [${uniq.sort((a, b) => a - b)}]. Per-frame back-steps are generated; text after the emoji follows the LAST frame's width.`);

// ---------- font bookkeeping ----------
let font = { providers: [] };
if (opt.font && fs.existsSync(opt.font)) font = JSON.parse(fs.readFileSync(opt.font, 'utf8'));
const used = new Set(), haveSpace = new Map();
for (const p of font.providers || []) {
  if (p.type === 'bitmap') for (const row of p.chars || []) for (const ch of row) used.add(ch.codePointAt(0));
  if (p.type === 'space') for (const [ch, adv] of Object.entries(p.advances || {})) { used.add(ch.codePointAt(0)); if (!haveSpace.has(adv)) haveSpace.set(adv, ch); }
}
let next = opt.start ? parseInt(opt.start, 16) : Math.max(0xDFFF, ...[...used].filter(c => c >= 0xE000 && c <= 0xF8FF)) + 1;
function alloc() {
  while (used.has(next)) next++;
  if (next > 0xF8FF) die('ran out of private-use codepoints (E000-F8FF)');
  used.add(next);
  return String.fromCodePoint(next++);
}

// ---------- tag clash check ----------
let cfgText = null;
if (opt.config && fs.existsSync(opt.config)) {
  cfgText = fs.readFileSync(opt.config, 'utf8');
  const re = new RegExp(`TEXT_FRAMES(?:_PHASE)?\\(\\s*0x${hex2(R)}\\s*,\\s*0x${hex2(G)}\\s*,`, 'i');
  if (re.test(cfgText)) die(`tag ${opt.tag.toUpperCase()} is already used in ${opt.config}; pick another --tag`);
}

const chars = Array.from({ length: frames }, alloc);
const newSpace = {}, back = {};
for (const adv of [...new Set(advs.slice(0, -1).filter(v => v > 0))].sort((a, b) => a - b)) {
  let ch = haveSpace.get(-adv);                 // reuse an existing back-step if the font has one
  if (ch === undefined) { ch = alloc(); newSpace[ch] = -adv; }
  back[adv] = ch;
}

const providers = [{
  type: 'bitmap', file: opt.texture, ascent, height: Number.isInteger(height) ? height : height, chars,
}];
if (Object.keys(newSpace).length) providers.push({ type: 'space', advances: newSpace });

const parts = chars.map((ch, i) => ({
  text: ch + (i < frames - 1 && advs[i] > 0 ? back[advs[i]] : ''),
  color: `#${hex2(R)}${hex2(G)}${hex2(i)}`,
}));
// JSON with \uXXXX escapes for every non-ASCII char (safe to paste anywhere)
const asciiJson = (v, indent) => JSON.stringify(v, null, indent).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const component = asciiJson(parts);

const cfgLine = `// ${opt.name}: tags #${hex2(R)}${hex2(G)}00 .. #${hex2(R)}${hex2(G)}${hex2(frames - 1)}, ${frames} frames, ${ticks} ticks each (${20 / ticks} fps), ${height}px tall\n` +
                `TEXT_FRAMES(0x${hex2(R)}, 0x${hex2(G)}, ${frames}, ${Number.isInteger(ticks) ? ticks.toFixed(1) : ticks}) {\n}\n`;

const loop = 24000 / (frames * ticks);
if (Math.abs(loop - Math.round(loop)) > 1e-6)
  console.error(`NOTE: ${frames} frames x ${ticks} ticks does not divide 24000, so the loop hiccups once when the game clock wraps (every 20 min). Harmless; pick ticks so the product divides 24000 for a seamless loop.`);

if (opt.write) {
  if (!opt.font || !opt.config) die('--write needs --font and --config');
  font.providers.push(...providers);
  fs.writeFileSync(opt.font, JSON.stringify(font, null, 4), 'utf8');
  const nl = cfgText && cfgText.includes('\r\n') ? '\r\n' : '\n';
  fs.appendFileSync(opt.config, nl + cfgLine.replace(/\n/g, nl), 'utf8');
  console.error(`wrote ${providers.length} provider(s) to ${opt.font} and a TEXT_FRAMES entry to ${opt.config}`);
}

console.log('=== 1. font providers (add to your font json) ===');
console.log(asciiJson(providers, 4));
console.log('\n=== 2. _config.glsl ===');
console.log(cfgLine);
console.log('=== 3. text component ===');
console.log(component);
console.log('\n=== 4. example ===');
console.log(`/tellraw @a ["Look: ",${component}," !"]`);
