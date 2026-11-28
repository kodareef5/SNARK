// Encodes the debug bar's pictures off the game's thread (debug-port.ts): each the canvas's pixels as the GPU read them
// back, the bottom row first, put on a canvas of this worker's own, scaled to the picture's size and written as JPEG.
// Both canvases are kept off the GPU, so encoding never queues behind the game's frames there.

interface Asked { id: number; pixels: ArrayBuffer; pw: number; ph: number; w: number; h: number; quality: number }

const answer = (message: unknown): void => (self as unknown as { postMessage(m: unknown): void }).postMessage(message);

self.onmessage = async (e: MessageEvent<Asked>) => {
  const { id, pixels, pw, ph, w, h, quality } = e.data;
  try {
    // Rows turned top first, and every pixel opaque: the canvas has no see-through, whatever its alpha bytes say.
    const from = new Uint8Array(pixels), image = new ImageData(pw, ph), to = image.data, row = pw * 4;
    for (let y = 0; y < ph; y++) to.set(from.subarray((ph - 1 - y) * row, (ph - y) * row), y * row);
    for (let k = 3; k < to.length; k += 4) to[k] = 255;
    const whole = new OffscreenCanvas(pw, ph);
    whole.getContext("2d", { willReadFrequently: true })!.putImageData(image, 0, 0);
    let canvas = whole;
    if (pw !== w || ph !== h) {
      canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(whole, 0, 0, w, h);
    }
    answer({ id, jpeg: await canvas.convertToBlob({ type: "image/jpeg", quality }), why: "" });
  } catch (err) {
    answer({ id, jpeg: null, why: err instanceof Error ? err.message : String(err) });
  }
};
