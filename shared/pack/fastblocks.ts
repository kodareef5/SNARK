// Picture workers fit one line through a block's colours and keep a separate line for an independent channel.
type Pixels = Uint8Array | Uint8ClampedArray;

const WEIGHTS = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];
const SHORT_WEIGHTS = [0, 21, 43, 64];
const BC4_CODE = [0, 2, 3, 4, 5, 6, 7, 1];
// A block within two levels RMS gains little from trying a second line.
const MODE6_ERROR = 16 * 4 * 2 ** 2;

class Block {
  channel = Array.from({ length: 4 }, () => new Uint8Array(16));
  low = new Uint8Array(4);
  high = new Uint8Array(4);

  read(rgba: Pixels, width: number, height: number, x: number, y: number): void {
    let minR = 255, minG = 255, minB = 255, minA = 255;
    let maxR = 0, maxG = 0, maxB = 0, maxA = 0;
    const red = this.channel[0], green = this.channel[1], blue = this.channel[2], alpha = this.channel[3];
    const last = Math.min(3, width - x - 1);
    for (let row = 0; row < 4; row++) {
      const start = (Math.min(y + row, height - 1) * width + x) * 4;
      for (let col = 0; col < 4; col++) {
        const at = start + Math.min(last, col) * 4;
        const i = row * 4 + col;
        const r = red[i] = rgba[at];
        const g = green[i] = rgba[at + 1];
        const b = blue[i] = rgba[at + 2];
        const a = alpha[i] = rgba[at + 3];
        minR = Math.min(minR, r);
        minG = Math.min(minG, g);
        minB = Math.min(minB, b);
        minA = Math.min(minA, a);
        maxR = Math.max(maxR, r);
        maxG = Math.max(maxG, g);
        maxB = Math.max(maxB, b);
        maxA = Math.max(maxA, a);
      }
    }
    this.low[0] = minR;
    this.low[1] = minG;
    this.low[2] = minB;
    this.low[3] = minA;
    this.high[0] = maxR;
    this.high[1] = maxG;
    this.high[2] = maxB;
    this.high[3] = maxA;
  }

  widest(separate: number): number {
    let widest = separate === 0 ? 1 : 0;
    for (let c = 1; c < 4; c++) {
      if (c !== separate && this.high[c] - this.low[c] > this.high[widest] - this.low[widest]) widest = c;
    }
    return widest;
  }
}

function bc4(block: Block, channel: number, out: Uint8Array, at: number): void {
  const lo = block.low[channel];
  const hi = block.high[channel];
  const values = block.channel[channel];
  const scale = hi === lo ? 0 : 7 / (hi - lo);
  out[at] = hi;
  out[at + 1] = lo;
  for (let start = 0; start < 16; start += 8) {
    let bits = 0;
    for (let i = 0; i < 8; i++) {
      const step = Math.round((hi - values[start + i]) * scale);
      bits |= BC4_CODE[step] << (i * 3);
    }
    const offset = at + 2 + (start === 0 ? 0 : 3);
    out[offset] = bits;
    out[offset + 1] = bits >> 8;
    out[offset + 2] = bits >> 16;
  }
}

function byte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

class Fit {
  lo = new Uint8Array(4);
  hi = new Uint8Array(4);
  indices = new Uint8Array(16);
  singles = new Uint8Array(16);
  delta = new Int32Array(4);
  misses = new Int32Array(4);

  // Regress each channel on the widest one, then project each texel onto that line.
  endpoints(block: Block, axis: number, separate: number): void {
    const along = block.channel[axis];
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < 16; i++) {
      sum += along[i];
      squares += along[i] * along[i];
    }
    const variance = 16 * squares - sum * sum;
    for (let c = 0; c < 4; c++) {
      this.lo[c] = block.low[c];
      this.hi[c] = block.high[c];
      if (c === axis || c === separate || variance === 0 || this.lo[c] === this.hi[c]) continue;
      const values = block.channel[c];
      let total = 0;
      let product = 0;
      for (let i = 0; i < 16; i++) {
        total += values[i];
        product += values[i] * along[i];
      }
      const slope = (16 * product - total * sum) / variance;
      this.lo[c] = byte((total + (16 * block.low[axis] - sum) * slope) / 16);
      this.hi[c] = byte((total + (16 * block.high[axis] - sum) * slope) / 16);
    }
  }

  encode(block: Block, axis: number, separate: number): number {
    this.endpoints(block, axis, separate);
    const mode6 = separate < 0;
    const top = mode6 ? 15 : 3;
    const weights = mode6 ? WEIGHTS : SHORT_WEIGHTS;
    const channels = block.channel;
    const lo = this.lo;
    const hi = this.hi;
    const delta = this.delta;
    let length = 0;
    for (let c = 0; c < 4; c++) {
      if (c === separate) {
        delta[c] = 0;
        continue;
      }
      // Mode 6 shares the low bit of alpha with every endpoint channel.
      lo[c] = (lo[c] & 254) | (mode6 ? lo[3] & 1 : lo[c] >>> 7);
      hi[c] = (hi[c] & 254) | (mode6 ? hi[3] & 1 : hi[c] >>> 7);
      delta[c] = hi[c] - lo[c];
      length += delta[c] * delta[c];
    }
    const dr = delta[0], dg = delta[1], db = delta[2], da = delta[3];
    const scale = length ? top / length : 0;
    const start = dr * lo[0] + dg * lo[1] + db * lo[2] + da * lo[3];
    const red = channels[0], green = channels[1], blue = channels[2], alpha = channels[3];
    let redMiss = 0, greenMiss = 0, blueMiss = 0, alphaMiss = 0;
    for (let i = 0; i < 16; i++) {
      const dot = red[i] * dr + green[i] * dg + blue[i] * db + alpha[i] * da;
      const index = Math.max(0, Math.min(top, Math.round((dot - start) * scale)));
      this.indices[i] = index;
      const weight = weights[index];
      const r = red[i] - (lo[0] + ((weight * dr + 32) >> 6));
      const g = green[i] - (lo[1] + ((weight * dg + 32) >> 6));
      const b = blue[i] - (lo[2] + ((weight * db + 32) >> 6));
      const a = alpha[i] - (lo[3] + ((weight * da + 32) >> 6));
      redMiss += r * r;
      greenMiss += g * g;
      blueMiss += b * b;
      alphaMiss += a * a;
    }
    this.misses[0] = redMiss;
    this.misses[1] = greenMiss;
    this.misses[2] = blueMiss;
    this.misses[3] = alphaMiss;
    if (!mode6) {
      this.misses[separate] = 0;
      const span = hi[separate] - lo[separate];
      const singleScale = span ? 3 / span : 0;
      for (let i = 0; i < 16; i++) {
        const value = channels[separate][i];
        const index = Math.round((value - lo[separate]) * singleScale);
        this.singles[i] = index;
        const error = value - (lo[separate] + ((SHORT_WEIGHTS[index] * span + 32) >> 6));
        this.misses[separate] += error * error;
      }
    }
    return this.misses[0] + this.misses[1] + this.misses[2] + this.misses[3];
  }

  pair7(c: number): number {
    return (this.lo[c] >> 1) | ((this.hi[c] >> 1) << 7);
  }

  // Texel zero has one fewer index bit. Reversing a line puts it in the lower half.
  write(out: DataView, at: number, separate: number): void {
    const mode6 = separate < 0;
    const last = mode6 ? 15 : 3;
    const flip = this.indices[0] > last / 2 ? last : 0;
    const singleFlip = this.singles[0] >= 2 ? 3 : 0;
    for (let c = 0; c < 4; c++) {
      if (c === separate ? singleFlip : flip) {
        const before = this.lo[c];
        this.lo[c] = this.hi[c];
        this.hi[c] = before;
      }
    }
    const red = this.pair7(separate === 0 ? 3 : 0);
    const green = this.pair7(separate === 1 ? 3 : 1);
    const blue = this.pair7(separate === 2 ? 3 : 2);
    if (mode6) {
      const alpha = this.pair7(3);
      const p0 = this.lo[3] & 1;
      const p1 = this.hi[3] & 1;
      out.setUint32(at, 64 | red << 7 | green << 21, true);
      out.setUint32(at + 4, green >>> 11 | blue << 3 | alpha << 17 | p0 << 31, true);
      let first = p1 | (this.indices[0] ^ flip) << 1;
      let second = 0;
      for (let i = 1; i < 8; i++) first |= (this.indices[i] ^ flip) << (i * 4);
      for (let i = 8; i < 16; i++) second |= (this.indices[i] ^ flip) << ((i - 8) * 4);
      out.setUint32(at + 8, first, true);
      out.setUint32(at + 12, second, true);
      return;
    }
    const alpha = this.lo[separate] | this.hi[separate] << 8;
    const rotation = (separate + 1) & 3;
    out.setUint32(at, 32 | rotation << 6 | red << 8 | green << 22, true);
    out.setUint32(at + 4, green >>> 10 | blue << 4 | alpha << 18, true);
    let first = alpha >>> 14 | (this.indices[0] ^ flip) << 2;
    let second = this.singles[0] ^ singleFlip;
    for (let i = 1; i < 15; i++) first |= (this.indices[i] ^ flip) << (2 * i + 1);
    first |= (this.indices[15] ^ flip) << 31;
    for (let i = 1; i < 16; i++) second |= (this.singles[i] ^ singleFlip) << (2 * i - 1);
    out.setUint32(at + 8, first, true);
    out.setUint32(at + 12, (this.indices[15] ^ flip) >> 1 | second << 1, true);
  }
}

/** Returns 16 bytes per 4 by 4 block, with partial rows and columns extended at the edge. */
export function fastBlocks(rgba: Pixels, width: number, height: number, format: "bc5" | "bc7"): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) {
    throw new RangeError("Expected an RGBA picture with these dimensions");
  }
  const out = new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * 16);
  const words = new DataView(out.buffer);
  const block = new Block();
  const fit = new Fit();
  let at = 0;
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4, at += 16) {
      block.read(rgba, width, height, x, y);
      if (format === "bc5") {
        bc4(block, 0, out, at);
        bc4(block, 1, out, at + 8);
        continue;
      }
      const axis = block.widest(-1);
      if (block.high[axis] === block.low[axis]) {
        fit.lo.set(block.low);
        fit.hi.set(block.low);
        fit.indices.fill(0);
        fit.write(words, at, -1);
        continue;
      }
      let error = fit.encode(block, axis, -1);
      let worst = 0;
      for (let c = 1; c < 4; c++) if (fit.misses[c] > fit.misses[worst]) worst = c;
      fit.write(words, at, -1);
      if (error <= MODE6_ERROR) continue;
      for (let c = 0; c < 4; c++) {
        if ((c !== axis && c !== worst) || block.high[c] === block.low[c]) continue;
        const candidate = fit.encode(block, block.widest(c), c);
        if (candidate < error) {
          error = candidate;
          fit.write(words, at, c);
        }
      }
    }
  }
  return out;
}
