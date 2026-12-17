// The frame stays still. Only the narrow bands of light move, so the page can reuse their paintings.
import { K_IMAGE, type Pen, type UiFrame, type UiImage, type UiNode } from "../ui/nodes.ts";
import { S_HUD_HIT } from "../ui/style.ts";

const IMAGE_FRAME = 50, IMAGE_CHIP = 59, IMAGE_CARD = 60;
const HALF = Math.PI / 2;
const DEEP = "#0078da", BLUE = "#00adff", GLASS = "#43ceff", ICE = "#adf0ff";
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
  const ink = red ? "#effbff" : "#a4eaff";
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
  const inks = red ? [ICE, GLASS, ICE, GLASS] : [GLASS, DEEP, BLUE, ICE, BLUE, DEEP, GLASS];
  inks.forEach((ink, i) => g.addColorStop(i / (inks.length - 1), ink));
  const r = Math.min(28, Math.min(w, h) / 16);
  rounded(c, 0, 0, w, h, r);
  // Successive strokes soften the edge without blurring the grid or the scene beneath it.
  for (let k = 30; k > 0; k--) {
    const u = k / 30;
    c.strokeStyle = k > 15 ? "#033969" : g;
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
  c.strokeStyle = "#e6faffda";
  c.lineWidth = 1.4;
  c.stroke();
}

// Each crest has a translucent tail and a narrow white glint along its lip.
function wave(c: Pen, w: number, h: number, red: boolean, i: number): void {
  const edge = i % 4, long = edge % 2 ? h : w, deep = edge % 2 ? w : h;
  c.translate(edge === 1 || edge === 2 ? w : 0, edge >= 2 ? h : 0);
  c.rotate(HALF * edge);
  const cool = (i + (i >> 2)) % 2 === 0;
  const a = cool ? DEEP : BLUE, b = red || cool ? ICE : GLASS, tip = red ? ICE : cool ? BLUE : DEEP;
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
  glint.addColorStop(0, "#dbf7ff00"); glint.addColorStop(.48, "#dbf7ffed"); glint.addColorStop(1, "#dbf7ff00");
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

/** The dark glass under his words, with a lit rim. */
function glass(c: Pen, w: number, h: number, r: number, red: boolean): void {
  rounded(c, 1, 1, w - 2, h - 2, r - 1);
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, red ? "#52162ceb" : "#112c50e6");
  g.addColorStop(.6, "#061c32e0"); g.addColorStop(1, "#093658e6");
  c.fillStyle = g; c.fill();
  const rim = c.createLinearGradient(0, 0, w, 0);
  rim.addColorStop(0, red ? PEACH : GLASS); rim.addColorStop(.55, red ? RED : BLUE); rim.addColorStop(1, red ? PEACH : ICE);
  c.strokeStyle = rim; c.lineWidth = 1.2; c.stroke();
}

/** The drone's eye, in a ring that fills with the job. Without a count to show, his two fins stand there. */
function eye(c: Pen, x: number, y: number, red: boolean, done: number): void {
  c.lineWidth = 2.4;
  if (done >= 0) {
    c.beginPath(); c.arc(x, y, 10.4, 0, 4 * HALF);
    c.strokeStyle = "#b2efff2e"; c.stroke();
    if (done > 0) {
      c.beginPath(); c.arc(x, y, 10.4, -HALF, -HALF + 4 * HALF * done);
      c.strokeStyle = red ? PEACH : GLASS; c.stroke();
    }
  } else for (const side of [0, Math.PI]) {
    c.beginPath(); c.arc(x, y, 10, side - .84, side + .84);
    c.strokeStyle = red ? PEACH : side ? GLASS : BLUE; c.stroke();
  }
  c.beginPath(); c.arc(x, y, 6.2, 0, 4 * HALF);
  c.fillStyle = "#060d21"; c.fill();
  c.lineWidth = 1; c.strokeStyle = "#c6dfff"; c.stroke();
  c.beginPath(); c.arc(x, y, 3.1, 0, 4 * HALF);
  c.fillStyle = GLASS; c.fill();
  c.beginPath(); c.arc(x - 1, y - 1, 1.1, 0, 4 * HALF);
  c.fillStyle = "#fff"; c.fill();
}

function chip(c: Pen, w: number, h: number, red: boolean, stop: boolean, done: number): void {
  const r = Math.min(h / 2, CHIP / 2);
  glass(c, w, h, r, red);
  eye(c, r, h / 2, red, done);
  if (!stop) return;
  c.beginPath(); c.arc(w - r, h / 2, r - 4.5, 0, 4 * HALF);
  c.fillStyle = "#b2efff21"; c.fill();
  c.strokeStyle = "#b2efff66"; c.lineWidth = 1; c.stroke();
  rounded(c, w - r - 4, h / 2 - 4, 8, 8, 1.5);
  c.fillStyle = "#e6faff"; c.fill();
}

interface Painting extends UiImage { red: boolean; stop: boolean; done: number }
const empty = new Uint8ClampedArray(0);

function picture(f: UiFrame, key: number, slot: number, x: number, y: number, w: number, h: number, red: boolean, stop = false, done = -1): UiNode {
  const scale = slot >= IMAGE_CHIP ? 2 : 1;
  const width = Math.ceil(w * scale), height = Math.ceil(h * scale);
  let image = f.images[slot] as Painting | undefined;
  if (!image || image.width !== width || image.height !== height || image.red !== red || image.stop !== stop || image.done !== done) {
    image = {
      width, height, red, stop, done, data: empty, version: 1, smooth: true,
      paint(c) {
        c.scale(scale, scale);
        if (slot === IMAGE_CHIP) chip(c, w, h, red, stop, done);
        else if (slot === IMAGE_CARD) glass(c, w, h, 12, red);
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

/** Height of the chip with one line, in units. */
export const CHIP = 32;

/** `done`: how far the job is, 0 to 1, or -1 for none. It moves in steps, so the chip is painted again a few times a job. */
export function controlChip(f: UiFrame, key: number, x: number, y: number, w: number, h: number, red: boolean, stop: boolean, done: number): void {
  picture(f, key, IMAGE_CHIP, x, y, w, h, red, stop, done < 0 ? -1 : Math.round(Math.min(1, done) * 32) / 32);
}

export function controlCard(f: UiFrame, key: number, x: number, y: number, w: number, h: number): void {
  picture(f, key, IMAGE_CARD, x, y, w, h, false);
}
