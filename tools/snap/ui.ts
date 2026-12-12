// Draws an interface frame over a picture with the browser binder's rectangles and colours, and a bitmap font in place of a real one.

import { K_BAR, K_IMAGE, K_INPUT, K_SECRET, K_SLIDER, glyphAdvance, textWidth, type UiFrame } from "../../client/core/ui/nodes.ts";
import { GLOW_FALL, LENS_GLOW, LENS_RING, LENS_ROUND, LENS_SCAN, LENS_TWIN, LENS_VIGNETTE, STYLES } from "../../client/core/ui/style.ts";
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphPixel } from "./font.ts";

/** `color` is RGBA, `width` by `height`. */
export function drawUi(color: Uint8ClampedArray, width: number, height: number, f: UiFrame): void {
  const scale = height / f.height;
  // `lens` (style.ts Style.lens) leaves its holes undrawn: a round one as tall as the box in its middle, or two merged, as
  // the browser's mask does (client/shell/ui.ts).
  const rect = (x: number, y: number, w: number, h: number, r: number, g: number, b: number, a: number, lens = 0): void => {
    const x0 = Math.max(0, Math.round(x * scale));
    const y0 = Math.max(0, Math.round(y * scale));
    const x1 = Math.min(width, Math.round((x + w) * scale));
    const y1 = Math.min(height, Math.round((y + h) * scale));
    const rad = (h * scale) / 2, cy = (y + h / 2) * scale;
    const holes = lens === LENS_TWIN ? [x * scale + rad, (x + w) * scale - rad] : lens === LENS_ROUND ? [(x + w / 2) * scale] : [];
    // Scanlines on every third of the interface's pixels; a vignette deepening from 45% of the way to the farthest corner.
    const cx = (x + w / 2) * scale, corner = Math.hypot(w * scale, h * scale) / 2;
    for (let py = y0; py < y1; py++) {
      if (lens === LENS_SCAN && Math.floor(py / scale) % 3 !== 2) continue;
      for (let px = x0; px < x1; px++) {
        if (holes.some((hx) => Math.hypot(px + 0.5 - hx, py + 0.5 - cy) < rad)) continue;
        if (lens === LENS_RING && Math.abs(Math.hypot(px + 0.5 - cx, py + 0.5 - cy) - (rad - 1)) > 1) continue;
        let k = lens === LENS_VIGNETTE ? a * Math.min(1, Math.max(0, (Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / corner - 0.45) / 0.55)) : a;
        if (lens === LENS_GLOW) {
          // A soft light: between the stops the browser's mask has, a quarter of the way to the rim apart.
          const r = Math.min(1, Math.hypot((px + 0.5 - cx) / (w * scale / 2), (py + 0.5 - cy) / rad)) * 4, q = Math.min(3, Math.floor(r));
          k = (a * (GLOW_FALL[q]! + (GLOW_FALL[q + 1]! - GLOW_FALL[q]!) * (r - q))) / 15;
        }
        const o = (py * width + px) * 4;
        color[o] = color[o]! + (r - color[o]!) * k;
        color[o + 1] = color[o + 1]! + (g - color[o + 1]!) * k;
        color[o + 2] = color[o + 2]! + (b - color[o + 2]!) * k;
        color[o + 3] = 255;
      }
    }
  };
  for (let i = 0; i < f.count; i++) {
    const n = f.nodes[i]!;
    if (n.kind === K_SLIDER) continue;
    const st = STYLES[n.style]!;
    const fa = (st.fill & 255) / 255;
    const ir = (st.ink >> 16) & 255;
    const ig = (st.ink >> 8) & 255;
    const ib = st.ink & 255;
    if (n.kind === K_IMAGE) {
      const image = f.images[n.image];
      // A picture in a file that a tool has not filled is not drawn, as a browser has not fetched it yet.
      if (!image || image.data.length < image.width * image.height * 4) continue;
      const x0 = Math.round(n.x * scale);
      const y0 = Math.round(n.y * scale);
      const w = Math.round(n.w * scale);
      const h = Math.round(n.h * scale);
      // The part of the image shown: all of it, or the source rectangle. Shrunk, each pixel is the mean of what it covers.
      const [sx, sy, sw, sh] = n.sw > 0 ? [n.sx, n.sy, n.sw, n.sh] : [0, 0, image.width, image.height];
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const dx = x0 + px;
          const dy = y0 + py;
          if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
          const [u0, v0] = [sx + Math.floor((px * sw) / w), sy + Math.floor((py * sh) / h)];
          const [u1, v1] = [Math.max(u0 + 1, sx + Math.floor(((px + 1) * sw) / w)), Math.max(v0 + 1, sy + Math.floor(((py + 1) * sh) / h))];
          let [r, g, b, a] = [0, 0, 0, 0];
          for (let v = v0; v < v1; v++) {
            for (let u = u0; u < u1; u++) {
              const s = (v * image.width + u) * 4;
              const k = image.data[s + 3]! / 255;
              r += image.data[s]! * k;
              g += image.data[s + 1]! * k;
              b += image.data[s + 2]! * k;
              a += k;
            }
          }
          if (a === 0) continue;
          const o = (dy * width + dx) * 4;
          const cover = a / ((u1 - u0) * (v1 - v0)) * n.alpha;
          color[o] = color[o]! + (r / a - color[o]!) * cover;
          color[o + 1] = color[o + 1]! + (g / a - color[o + 1]!) * cover;
          color[o + 2] = color[o + 2]! + (b / a - color[o + 2]!) * cover;
          color[o + 3] = 255;
        }
      }
      continue;
    }
    if (n.tint >= 0) rect(n.x, n.y, n.w, n.h, n.tint >> 16, (n.tint >> 8) & 255, n.tint & 255, n.alpha, st.lens);
    else if (fa > 0) rect(n.x, n.y, n.w, n.h, st.fill >>> 24, (st.fill >>> 16) & 255, (st.fill >>> 8) & 255, fa * n.alpha, st.lens);
    if (n.kind === K_BAR) {
      rect(n.x, n.y, n.w * Math.max(0, Math.min(1, n.value)), n.h, ir, ig, ib, n.alpha);
      continue;
    }
    if (n.text === "") continue;
    // Each glyph sits in its character cell, so text takes the width core laid it out with. A password is never drawn.
    const text = n.kind === K_SECRET ? "*".repeat(n.text.length) : n.text;
    const dot = Math.max(1 / scale, st.font * .6 / (GLYPH_WIDTH + 1));
    const textW = textWidth(text, n.style);
    const pad = n.kind === K_INPUT || n.kind === K_SECRET ? 6 : 0;
    const tx = st.align === 1 ? n.x + (n.w - textW) / 2 : st.align === 2 ? n.x + n.w - textW : n.x + pad;
    const ty = n.y + (n.h - dot * GLYPH_HEIGHT) / 2;
    let advance = 0;
    // A run's ink holds for its characters; a run with none takes the style's.
    const runs = n.kind === K_SECRET ? null : n.runs;
    let run = 0, end = runs?.[0]?.text.length ?? 0, at = 0;
    for (const character of text) {
      while (runs && run < runs.length - 1 && at >= end) end += runs[++run]!.text.length;
      const ink = runs?.[run]?.ink;
      const cr = ink === undefined ? ir : (ink >> 16) & 255, cg = ink === undefined ? ig : (ink >> 8) & 255, cb = ink === undefined ? ib : ink & 255;
      at += character.length;
      const code = character.codePointAt(0)!;
      const cell = glyphAdvance(code, n.style), dx = Math.min(dot, cell / (GLYPH_WIDTH + 1));
      for (let col = 0; col < GLYPH_WIDTH; col++) {
        for (let row = 0; row < GLYPH_HEIGHT; row++) {
          if (!glyphPixel(code, col, row)) continue;
          const gx = tx + advance + col * dx;
          const gy = ty + row * dot;
          if (gx < n.x || gx + dot > n.x + n.w + 0.5) continue;
          if (st.shadow) rect(gx + dx, gy + dot, dx, dot, 0, 0, 0, 0.7 * n.alpha);
          rect(gx, gy, dx, dot, cr, cg, cb, n.alpha);
        }
      }
      advance += cell;
    }
  }
}
