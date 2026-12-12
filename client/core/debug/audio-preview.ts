import type { Sounds, SoundEvent } from "../sound/sounds.ts";

export interface PreviewTake {
  file: number;
  at: number;
  bytes: number;
  samples: number;
  sampleRate: number;
  hash: string;
  buffer: number;
  bus: number;
  speed: number;
}

export interface AudioPreview {
  play(take: PreviewTake, started: () => void): Promise<void>;
  stop(): void;
}

/** The packed range belongs to this build only if the captured take still matches. */
export function previewTake(s: Sounds, event: SoundEvent, take: number, speed: number): PreviewTake | null {
  const lib = s.library, index = lib.index.get(event.id);
  if (index === undefined) return null;
  const sound = lib.sounds[index]!, t = sound.takes[take];
  if (!t || (event.take >= 0 && sound.takes[event.take]?.hash !== event.hash)) return null;
  let at = sound.at;
  for (let i = 0; i < take; i++) at += sound.takes[i]!.bytes;
  return { file: sound.file, at, bytes: t.bytes, samples: t.samples, sampleRate: sound.rate, hash: t.hash,
    buffer: lib.first[index]! + take, bus: event.bus < 0 ? 0 : event.bus, speed };
}
