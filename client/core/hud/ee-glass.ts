// The frame stays still. Only the narrow bands of light move, so the page can reuse their paintings.
import { K_IMAGE, type Pen, type UiFrame, type UiImage, type UiNode } from "../ui/nodes.ts";
import { S_HUD_HIT } from "../ui/style.ts";

const IMAGE_FRAME = 50, IMAGE_CHIP = 59;
const HALF = Math.PI / 2;
const CYAN = "#32ecff", BLUE = "#406bff", VIOLET = "#b269ff", PINK = "#ff86cd", GOLD = "#ffd67a";
const RED = "#ff384f", PEACH = "#ffb588";

function rounded(c: Pen, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.arc(x + w - r, y + r, r, -HALF, 0);
  c.arc(x + w - r, y + h - r, r, 0, HALF);
  c.arc(x + r, y + h - r, r, HALF, 2 * HALF);
  c.arc(x + r, y + r, r, 2 * HALF, 3 * HALF);
  c.closePath();
}

function grid(c: Pen, w: number, h: number, red: boolean): void {
  const side = Math.min(w, h), step = Math.round(Math.min(32, side / 20)), depth = side * .2;
  const cols = Math.floor(w / step), rows = Math.floor(h / step);
  const x0 = Math.round((w - cols * step) / 2) + .5, y0 = Math.round((h - rows * step) / 2) + .5;
  const ink = red ? "#ffd2c3" : "#c2ffff";
  c.lineWidth = 1;
  // Fade both the grid and its registration marks to nothing before the centre.
  for (let i = 0; i <= cols; i++) {
    const x = x0 + i * step, dx = Math.min(x, w - x);
    for (let j = 0; j <= rows; j++) {
      const y = y0 + j * step, d = Math.min(dx, y, h - y);
      if (d >= depth) continue;
      const a = (1 - d / depth) ** 2;
      c.globalAlpha = a * .45;
      c.strokeStyle = ink;
      c.beginPath();
      c.moveTo(x - step / 2, y); c.lineTo(x + step / 2, y);
      c.moveTo(x, y - step / 2); c.lineTo(x, y + step / 2);
      c.stroke();
      if ((i + j) % 3 !== 0) continue;
      c.globalAlpha = a * .95;
      c.beginPath();
      c.moveTo(x - 3, y); c.lineTo(x + 3, y);
      c.moveTo(x, y - 3); c.lineTo(x, y + 3);
      c.stroke();
    }
  }
  c.globalAlpha = 1;
}

function frame(c: Pen, w: number, h: number, red: boolean): void {
  const g = c.createLinearGradient(0, h, w, 0);
  const inks = red ? [PEACH, RED, PEACH, RED] : [VIOLET, BLUE, CYAN, BLUE, VIOLET, PINK, GOLD];
  inks.forEach((ink, i) => g.addColorStop(i / (inks.length - 1), ink));
  const r = Math.min(28, Math.min(w, h) / 16);
  rounded(c, 0, 0, w, h, r);
  // Successive strokes soften the edge without blurring the grid or the scene beneath it.
  for (let k = 30; k > 0; k--) {
    const u = k / 30;
    c.strokeStyle = k > 15 ? "#121a53" : g;
    c.globalAlpha = .021 / (u + .06);
    c.lineWidth = 5 * u * r;
    c.stroke();
  }
  c.globalAlpha = 1;
  c.lineWidth = .32 * r;
  c.stroke();
  grid(c, w, h, red);
  const d = r * .15;
  rounded(c, d, d, w - d * 2, h - d * 2, r - d);
  c.strokeStyle = "#efffffda";
  c.lineWidth = 1.4;
  c.stroke();
}

// Each crest has a translucent tail and a narrow white glint along its lip.
function wave(c: Pen, w: number, h: number, red: boolean, i: number): void {
  const edge = i % 4, long = edge % 2 ? h : w, deep = edge % 2 ? w : h;
  c.translate(edge === 1 || edge === 2 ? w : 0, edge >= 2 ? h : 0);
  c.rotate(HALF * edge);
  const cool = (i + (i >> 2)) % 2 === 0;
  const a = red ? RED : cool ? BLUE : VIOLET, b = red ? PEACH : cool ? CYAN : PINK, tip = red ? RED : cool ? VIOLET : GOLD;
  c.scale(long, deep);
  const glow = c.createRadialGradient(.52, 0, 0, .52, 0, .48);
  glow.addColorStop(0, b + "ed");
  glow.addColorStop(.45, a + "85");
  glow.addColorStop(1, a + "00");
  c.scale(1, 2);
  c.beginPath(); c.moveTo(0, 0); c.lineTo(1, 0); c.lineTo(1, .5); c.lineTo(0, .5); c.closePath();
  c.fillStyle = glow;
  c.fill();
  c.scale(1, .5);
  const jelly = c.createLinearGradient(0, 0, 1, 0);
  jelly.addColorStop(0, a + "00"); jelly.addColorStop(.27, a + "c0"); jelly.addColorStop(.52, b);
  jelly.addColorStop(.66, tip); jelly.addColorStop(1, tip + "00");
  const glint = c.createLinearGradient(0, 0, 1, 0);
  glint.addColorStop(0, "#ffffff00"); glint.addColorStop(.48, "#ffffffd9"); glint.addColorStop(1, "#ffffff00");
  for (const layer of [0, 1, 2]) {
    c.beginPath();
    c.moveTo(0, 0);
    for (let k = 0; k <= 96; k++) {
      const x = k / 96, u = (x - .5) * 2;
      const swell = (1 - u * u) ** 3 * (.16 + .1 * Math.cos(u * 8 + i + layer * .5));
      c.lineTo(x, (.035 + swell) * (1.35 - .33 * layer));
    }
    c.lineTo(1, 0);
    c.closePath();
    c.fillStyle = jelly;
    c.globalAlpha = layer === 0 ? .24 : .8;
    c.fill();
    c.strokeStyle = layer === 1 ? glint : jelly;
    c.lineWidth = 1.1 / deep;
    c.stroke();
  }
}

function chip(c: Pen, w: number, h: number, red: boolean, action: number): void {
  const y = h / 2, x = 22;
  rounded(c, 1, 1, w - 2, h - 2, y - 1);
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, red ? "#52162cf8" : "#112c50f8");
  g.addColorStop(.6, "#0b1027f5"); g.addColorStop(1, "#241e47f8");
  c.fillStyle = g; c.fill();
  const rim = c.createLinearGradient(0, 0, w, 0);
  rim.addColorStop(0, red ? PEACH : CYAN); rim.addColorStop(.55, red ? RED : VIOLET); rim.addColorStop(1, red ? PEACH : PINK);
  c.strokeStyle = rim; c.lineWidth = 1.2; c.stroke();
  // The drone's eye and two fins.
  c.lineWidth = 2.8;
  for (const side of [0, Math.PI]) {
    c.beginPath(); c.arc(x, y, 11, side - .84, side + .84);
    c.strokeStyle = red ? PEACH : side ? CYAN : VIOLET; c.stroke();
  }
  c.beginPath(); c.arc(x, y, 7, 0, 4 * HALF);
  c.fillStyle = "#060d21"; c.fill();
  c.lineWidth = 1; c.strokeStyle = "#c6dfff"; c.stroke();
  c.beginPath(); c.arc(x, y, 3.5, 0, 4 * HALF);
  c.fillStyle = GOLD; c.fill();
  c.beginPath(); c.arc(x - 1, y - 1, 1.3, 0, 4 * HALF);
  c.fillStyle = "#fff"; c.fill();
  if (!action) return;
  rounded(c, w - action - 7, 7, action, h - 14, y - 7);
  c.fillStyle = "#b2efff21"; c.fill();
  c.strokeStyle = "#b2efff66"; c.stroke();
}

interface Painting extends UiImage { red: boolean; action: number }
const empty = new Uint8ClampedArray(0);

function picture(f: UiFrame, key: number, slot: number, x: number, y: number, w: number, h: number, red: boolean, action = 0): UiNode {
  const scale = slot === IMAGE_CHIP ? 2 : 1;
  const width = Math.ceil(w * scale), height = Math.ceil(h * scale);
  let image = f.images[slot] as Painting | undefined;
  if (!image || image.width !== width || image.height !== height || image.red !== red || image.action !== action) {
    image = {
      width, height, red, action, data: empty, version: 1, smooth: true,
      paint(c) {
        c.scale(scale, scale);
        if (slot === IMAGE_CHIP) chip(c, w, h, red, action);
        else if (slot === IMAGE_FRAME) frame(c, w, h, red);
        else wave(c, w, h, red, slot - IMAGE_FRAME - 1);
      },
    };
    f.images[slot] = image;
  }
  const node = f.add(key, K_IMAGE, x, y, w, h, S_HUD_HIT);
  node.image = slot;
  return node;
}

export function controlFrame(f: UiFrame, key: number, level: number, red: boolean, t: number, touch: boolean): void {
  const w = f.width, h = f.height, depth = Math.min(w, h) * .105;
  picture(f, key, IMAGE_FRAME, 0, 0, w, h, red).alpha = level;
  for (let i = 0; i < (touch ? 4 : 8); i++) {
    const edge = i % 4, flat = edge % 2 === 0, length = flat ? w : h;
    const phase = t * (.55 - .024 * i) + i * 2.4;
    const long = length * (i < 4 ? .86 : .59), deep = i < 4 ? depth : depth * .76;
    const along = length * (.5 + .42 * Math.sin(phase)) - long / 2;
    const drift = deep * (.035 * Math.sin(phase * 3) - .04);
    const cross = edge === 1 || edge === 2 ? (flat ? h : w) - deep - drift : drift;
    const slot = IMAGE_FRAME + i + 1;
    const node = flat ? picture(f, key + i + 1, slot, along, cross, long, deep, red) : picture(f, key + i + 1, slot, cross, along, deep, long, red);
    node.alpha = (.85 + .15 * Math.cos(phase * 2)) * level;
  }
}

export function controlChip(f: UiFrame, key: number, x: number, y: number, w: number, h: number, red: boolean, action: number): void {
  picture(f, key, IMAGE_CHIP, x, y, w, h, red, action);
}
