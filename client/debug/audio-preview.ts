import type { AudioPreview, PreviewTake } from "../core/debug/audio-preview.ts";

interface Device {
  preview(buffer: number, bus: number): { context: AudioContext; bus: GainNode; buffer: AudioBuffer | null } | null;
}

/** An evicted take costs one verified range and a short-lived decoder. It never enters the game cache. */
async function load(context: AudioContext, t: PreviewTake, name: string, signal: AbortSignal): Promise<AudioBuffer> {
  const end = t.at + t.bytes - 1;
  const response = await fetch("assets/" + name, { signal, headers: { Range: `bytes=${t.at}-${end}` } });
  if (response.status !== 206 || !response.headers.get("Content-Range")?.startsWith(`bytes ${t.at}-${end}/`)) {
    await response.body?.cancel();
    throw new Error("Take unavailable");
  }
  const data = new Uint8Array(await response.arrayBuffer());
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hash = Array.from(sum.subarray(0, 8), b => b.toString(16).padStart(2, "0")).join("");
  if (data.length !== t.bytes || hash !== t.hash) throw new Error("Take hash mismatch");
  signal.throwIfAborted();
  const worker = new Worker("decode-worker.js", { type: "module" });
  try {
    const samples = await new Promise<Float32Array<ArrayBuffer>>((resolve, reject) => {
      const failed = () => reject(new Error("Cannot decode this take"));
      signal.addEventListener("abort", failed, { once: true });
      worker.onerror = failed;
      worker.onmessage = ({ data }) => data.takes?.[0]?.length === t.samples ? resolve(data.takes[0]) : failed();
      worker.postMessage({ s: 0, data, takes: [{ samples: t.samples, bytes: t.bytes }] }, [data.buffer]);
    });
    const buffer = context.createBuffer(1, t.samples, t.sampleRate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  } finally {
    worker.terminate();
  }
}

export function audioPreview(device: Device, file: (i: number) => string): AudioPreview {
  let current: AbortController | null = null;
  const stop = () => current?.abort();
  return {
    stop,
    async play(t, started) {
      stop();
      const out = device.preview(t.buffer, t.bus);
      if (!out || out.context.state !== "running" || document.hidden) throw new Error("Audio is suspended");
      const controller = current = new AbortController(), { signal } = controller;
      const { context, bus } = out;
      const hidden = () => { if (document.hidden || context.state !== "running") controller.abort(); };
      document.addEventListener("visibilitychange", hidden);
      context.addEventListener("statechange", hidden);
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const buffer = out.buffer ?? await load(context, t, file(t.file), signal);
        clearTimeout(timer);
        signal.throwIfAborted();
        const source = context.createBufferSource(), gain = context.createGain();
        source.buffer = buffer;
        source.playbackRate.value = t.speed;
        source.connect(gain).connect(bus);
        try {
          await new Promise<void>((resolve) => {
            source.onended = () => resolve();
            signal.addEventListener("abort", () => {
              const now = context.currentTime;
              gain.gain.linearRampToValueAtTime(0, now + 0.01);
              source.stop(now + 0.01);
              if (context.state !== "running") resolve();
            }, { once: true });
            source.start();
            started();
          });
        } finally {
          source.disconnect();
          gain.disconnect();
        }
      } finally {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", hidden);
        context.removeEventListener("statechange", hidden);
        if (current === controller) current = null;
      }
    },
  };
}
