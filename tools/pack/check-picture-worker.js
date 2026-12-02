import { fastBlocks } from "../../shared/pack/fastblocks.ts";

let samples;
let pictures;
async function decode(bytes, width, height, grey) {
  const decoder = new ImageDecoder({ data: bytes, type: "image/avif", colorSpaceConversion: "none" });
  try {
    const { image } = await decoder.decode();
    try {
      if (width !== image.codedWidth || height !== image.codedHeight) throw new Error("AVIF dimensions differ from its step");
      const rgb = new Uint8Array(width * height * 4);
      // A grey BGRX frame already repeats its sample in all three colour channels.
      if (grey && ["BGRX", "RGBX", "BGRA", "RGBA"].includes(image.format)) {
        await image.copyTo(rgb, { layout: [{ offset: 0, stride: width * 4 }] });
      } else {
        await image.copyTo(rgb, { format: "RGBA", colorSpace: "srgb" });
      }
      return rgb;
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.samples) {
      if (!globalThis.ImageDecoder || !await ImageDecoder.isTypeSupported("image/avif")) throw new Error("AVIF ImageDecoder is unavailable in this worker");
      samples = data.samples;
      pictures = data.pictures;
      self.postMessage({});
      return;
    }
    const start = performance.now();
    const { side, role, alpha } = samples[data.i];
    const [image, grey] = pictures[data.i];
    const normal = role === "normal";
    const decoded = await decode(image, normal ? side * 2 : side, side, normal);
    let rgba = decoded;
    if (normal) {
      rgba = new Uint8Array(side * side * 4);
      for (let y = 0, to = 0; y < side; y++) {
        for (let x = 0, at = y * side * 8; x < side; x++, at += 4, to += 4) {
          rgba[to] = decoded[at];
          rgba[to + 1] = decoded[at + side * 4];
        }
      }
    }
    if (alpha) {
      const channel = await decode(grey, side, side, true);
      for (let at = 0; at < rgba.length; at += 4) rgba[at + 3] = channel[at];
    }
    const decodedAt = performance.now();
    const blocks = fastBlocks(rgba, side, side, normal ? "bc5" : "bc7");
    self.postMessage({ blocks: blocks.buffer, decodeMs: decodedAt - start, encodeMs: performance.now() - decodedAt }, [blocks.buffer]);
  } catch (e) {
    self.postMessage({ error: String(e.stack ?? e) });
  }
};
