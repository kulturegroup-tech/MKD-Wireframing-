/* Shop card images: one 4:5 picture per product, written to dist/uploads/products/cards/<id>.webp.
 *
 * Packshots on a plain background (white, or the black the cone jars were shot on) are trimmed to the
 * pack and placed on a tile of that same background at a consistent visual size, so a long box, a tall
 * box and a jar read as the same scale across the grid. Anything else (a photo in a room, a flat lay)
 * gets a consistent 4:5 crop around its most detailed area. Colours are never changed.
 *
 * Results are cached (node_modules/.cache, which Netlify keeps between builds), so only new or
 * changed pictures are processed. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { ROOT, DIST } from "./lib.mjs";

const W = 720, H = 900;          // 4:5, matches .pcard-visual
const AREA = 0.30;               // a pack covers about this share of the tile...
const MAX_W = 0.86, MAX_H = 0.78; // ...but never more of its width or height than this
const MAX_UPSCALE = 1.5;
const VERSION = "cards-v3";
const CACHE = join(ROOT, "node_modules", ".cache", "mkd-cards");

/** Is the picture's edge one plain colour? Returns that colour, or null. */
async function plainEdge(input) {
  const { data, info } = await sharp(input).rotate().flatten({ background: "#ffffff" })
    .resize(120, 120, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info, px = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x > 2 && y > 2 && x < w - 3 && y < h - 3) continue;
    const i = (y * w + x) * 3; px.push([data[i], data[i + 1], data[i + 2]]);
  }
  const med = [0, 1, 2].map((c) => px.map((p) => p[c]).sort((a, b) => a - b)[px.length >> 1]);
  const close = px.filter((p) => Math.abs(p[0] - med[0]) + Math.abs(p[1] - med[1]) + Math.abs(p[2] - med[2]) <= 30).length;
  return close / px.length >= 0.97 ? { r: med[0], g: med[1], b: med[2] } : null;
}

async function packTile(input, bg) {
  // flatten first, in its own pass: sharp trims before it flattens, so transparent margins would survive
  const flat = await sharp(input).rotate().flatten({ background: bg }).png().toBuffer();
  const trimmed = await sharp(flat).trim({ background: bg, threshold: 24 }).toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = trimmed.info;
  const meta = await sharp(input).metadata();
  if (w * h < 0.01 * (meta.width || 1) * (meta.height || 1)) return null;   // trimmed to nothing: not a packshot
  let s = Math.sqrt((AREA * W * H) / (w * h));
  s = Math.min(s, (MAX_W * W) / w, (MAX_H * H) / h, MAX_UPSCALE);
  const tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
  const pack = await sharp(trimmed.data).resize(tw, th).toBuffer();
  return sharp({ create: { width: W, height: H, channels: 3, background: bg } })
    .composite([{ input: pack, left: Math.round((W - tw) / 2), top: Math.round((H - th) / 2) }])
    .webp({ quality: 82 }).toBuffer();
}

async function photoTile(input) {
  return sharp(input).rotate().flatten({ background: "#ffffff" })
    .resize(W, H, { fit: "cover", position: sharp.strategy.attention }).webp({ quality: 82 }).toBuffer();
}

/** products: readProducts() output (each with card/cardSrc/cardShoot and hover/hoverSrc/hoverShoot).
 *  Shoot photos are always cut to fill the card; packshots on a plain background sit inside it. */
export async function buildCardImages(products) {
  const out = join(DIST, "uploads", "products", "cards");
  mkdirSync(out, { recursive: true });
  mkdirSync(CACHE, { recursive: true });
  const jobs = [];
  for (const p of products) {
    if (p.card && p.cardSrc) jobs.push({ src: p.cardSrc, dst: p.card, shoot: p.cardShoot });
    if (p.hover && p.hoverSrc) jobs.push({ src: p.hoverSrc, dst: p.hover, shoot: p.hoverShoot });
  }
  let made = 0, cached = 0;
  const failed = [];
  await Promise.all(jobs.map(async (j) => {
    const src = join(ROOT, j.src);
    const dst = join(DIST, j.dst);
    if (!existsSync(src)) { failed.push(j); return; }
    const input = readFileSync(src);
    const key = createHash("sha1").update(VERSION).update(j.shoot ? "shoot" : "auto").update(input).digest("hex");
    const hit = join(CACHE, `${key}.webp`);
    if (existsSync(hit)) { copyFileSync(hit, dst); cached++; return; }
    try {
      const bg = j.shoot ? null : await plainEdge(input);
      const buf = (bg && (await packTile(input, bg))) || (await photoTile(input));
      await sharp(buf).toFile(hit);
      copyFileSync(hit, dst);
      made++;
    } catch (e) {
      failed.push(j);
    }
  }));
  // never leave a card without a picture: fall back to the original file
  for (const j of failed) {
    if (existsSync(join(ROOT, j.src))) {
      try { await sharp(join(ROOT, j.src)).resize(W, H, { fit: "cover" }).webp({ quality: 82 }).toFile(join(DIST, j.dst)); } catch { /* left to the browser's alt text */ }
    }
  }
  return { made, cached, failed: failed.length, cards: jobs.length };
}
