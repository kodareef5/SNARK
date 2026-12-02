// The browser decodes AVIF off the page. A normal's x and y are grey planes placed side by side.
import { fastBlocks } from "../../shared/pack/fastblocks.ts";
import type { PictureReply, PictureWork } from "../core/assets/pictures.ts";

type Bytes = Uint8Array<ArrayBuffer>;
let canvas: OffscreenCanvas | undefined;
const native = globalThis.ImageDecoder ? ImageDecoder.isTypeSupported("image/avif").catch(() => false) : false;

async function framePixels(bytes: Bytes, width: number, height: number, grey: boolean): Promise<Bytes> {
  const decoder = new ImageDecoder({ data: bytes, type: "image/avif", colorSpaceConversion: "none" });
  try {
    const { image } = await decoder.decode();
    try {
      if (image.codedWidth !== width || image.codedHeight !== height) throw new Error("AVIF dimensions differ from its step");
      const out = new Uint8Array(width * height * 4);
      const rgb = grey && (image.format === "BGRX" || image.format === "RGBX" || image.format === "BGRA" || image.format === "RGBA");
      await image.copyTo(out, rgb ? { layout: [{ offset: 0, stride: width * 4 }] } : { format: "RGBA", colorSpace: "srgb" });
      return out;
    } finally { image.close(); }
  } finally { decoder.close(); }
}

async function pixels(bytes: Bytes, width: number, height: number, grey: boolean): Promise<Bytes> {
  if (await native) {
    try { return await framePixels(bytes, width, height, grey); } catch { /* The bitmap decoder can read some pictures the frame API refuses. */ }
  }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/avif" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  try {
    if (width !== bitmap.width || height !== bitmap.height) throw new Error("AVIF dimensions differ from its step");
    canvas ??= new OffscreenCanvas(width, height);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
    if (!context) throw new Error("AVIF pixels are unavailable");
    context.drawImage(bitmap, 0, 0);
    return new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);
  } finally { bitmap.close(); }
}

async function pictureBlocks({ image, alpha, normal, side }: PictureWork): Promise<Uint8Array> {
  const primary = await pixels(image, normal ? side * 2 : side, side, normal);
  let rgba = primary;
  if (normal) {
    rgba = new Uint8Array(side * side * 4);
    for (let y = 0, to = 0; y < side; y++) {
      for (let x = 0, at = y * side * 8; x < side; x++, at += 4, to += 4) {
        rgba[to] = primary[at]!;
        rgba[to + 1] = primary[at + side * 4]!;
      }
    }
  }
  if (alpha) {
    const channel = await pixels(alpha, side, side, true);
    for (let at = 0; at < rgba.length; at += 4) rgba[at + 3] = channel[at]!;
  }
  return fastBlocks(rgba, side, side, normal ? "bc5" : "bc7");
}

// A 4 by 4 opaque grey AVIF. Only a second failure in a new worker asks for it.
const probe = "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAEgAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAABAAAAAQAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAGm1kYXQSAAoFGAR9gQgyBxGAAABABUg=";

self.onmessage = async ({ data }: MessageEvent<PictureWork>) => {
  try {
    const blocks = await pictureBlocks(data) as Bytes;
    self.postMessage({ blocks } satisfies PictureReply, { transfer: [blocks.buffer] });
  } catch (e) {
    let unsupported = false;
    if (data.retry) {
      try { await pixels(Uint8Array.from(atob(probe), c => c.charCodeAt(0)), 4, 4, false); }
      catch { unsupported = true; }
    }
    self.postMessage({ error: String(e), unsupported } satisfies PictureReply);
  }
};
