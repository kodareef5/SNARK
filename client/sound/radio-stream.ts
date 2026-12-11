// The radio's songs in a browser: carries out each frame's RadioPlan (client/core/sound/radio.ts) and decides nothing.
// A song streams through a media element, as the music does, so no song is ever decoded whole. It goes through a
// low-pass and then two gains: one straight to the radio's bus, heard at the ear in the car, and one through a panner,
// heard placed from outside; the plan fades one up and the other down. A new play crosses the old, which is let go once
// faded. The element is kept on the schedule's second, and moved only when it strays.

import type { RadioPlan } from "../core/sound/radio.ts";

/** Seconds a song fades in or out over, and a change of gain, place or dullness glides over. */
const CROSS = 0.6;
const GLIDE = 0.05;
/** Seconds a playing song may stray from the schedule before it is moved. */
const STRAY = 0.5;
/** A change too small to hear is not sent: in gain, a share of the low-pass, and metres of place. */
const HEARD_GAIN = 0.01;
const HEARD_LOW = 0.05;
const HEARD_PLACE = 0.25;

interface Play {
  item: number;
  /** What the nodes were last set to: gain, low-pass, heard at the ear, and place. */
  sent: { gain: number; low: number; flat: boolean; x: number; y: number; z: number };
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  low: BiquadFilterNode;
  flat: GainNode;
  placed: GainNode;
  pan: PannerNode;
}

export class RadioStream {
  private play: Play | null = null;
  private readonly ctx: AudioContext;
  private readonly bus: GainNode;
  private readonly model: PanningModelType;

  constructor(ctx: AudioContext, bus: GainNode, model: PanningModelType) {
    this.ctx = ctx;
    this.bus = bus;
    this.model = model;
  }

  apply(plan: RadioPlan, now: number): void {
    const p = this.play;
    if (p && (plan.song === "" || plan.item !== p.item)) this.letGo(p, now);
    if (plan.song === "") return;
    const q = this.play ?? (this.play = this.start(plan, now));
    const sent = q.sent;
    if (Math.abs(plan.low - sent.low) > sent.low * HEARD_LOW) {
      sent.low = plan.low;
      q.low.frequency.setTargetAtTime(plan.low, now, GLIDE);
    }
    if (plan.flat !== sent.flat || Math.abs(plan.gain - sent.gain) > HEARD_GAIN || (plan.gain === 0 && sent.gain !== 0)) {
      sent.flat = plan.flat;
      sent.gain = plan.gain;
      q.flat.gain.setTargetAtTime(plan.flat ? plan.gain : 0, now, GLIDE);
      q.placed.gain.setTargetAtTime(plan.flat ? 0 : plan.gain, now, GLIDE);
    }
    if (!plan.flat && Math.hypot(plan.x - sent.x, plan.y - sent.y, plan.z - sent.z) > HEARD_PLACE) {
      sent.x = plan.x;
      sent.y = plan.y;
      sent.z = plan.z;
      q.pan.positionX.setTargetAtTime(plan.x, now, GLIDE);
      q.pan.positionY.setTargetAtTime(plan.y, now, GLIDE);
      q.pan.positionZ.setTargetAtTime(plan.z, now, GLIDE);
    }
    // Two radios on one station keep one second: a song that has strayed is moved back.
    if (!q.el.paused && q.el.readyState >= 3 && Math.abs(q.el.currentTime - plan.offset) > STRAY) q.el.currentTime = plan.offset;
  }

  /** Lets the song go at once, as when the session ends. */
  stop(now: number): void {
    if (this.play) this.letGo(this.play, now);
  }

  private start(plan: RadioPlan, now: number): Play {
    const ctx = this.ctx;
    // The fragment starts it where the schedule is, so a song tuned in late does not first play from its top.
    const el = Object.assign(new Audio(`assets/radio/songs/${plan.song}.opus#t=${plan.offset.toFixed(2)}`), { preload: "auto" });
    const source = ctx.createMediaElementSource(el);
    const low = new BiquadFilterNode(ctx, { type: "lowpass", frequency: plan.low });
    const flat = new GainNode(ctx, { gain: 0 });
    const placed = new GainNode(ctx, { gain: 0 });
    const pan = new PannerNode(ctx, { panningModel: this.model, distanceModel: "linear", rolloffFactor: 0, positionX: plan.x, positionY: plan.y, positionZ: plan.z });
    source.connect(low);
    low.connect(flat).connect(this.bus);
    low.connect(placed).connect(pan).connect(this.bus);
    const at = (plan.flat ? flat : placed).gain;
    at.setValueAtTime(0, now);
    at.setTargetAtTime(plan.gain, now, CROSS / 3);
    void el.play().catch(() => {});
    return { item: plan.item, sent: { gain: plan.gain, low: plan.low, flat: plan.flat, x: plan.x, y: plan.y, z: plan.z }, el, source, low, flat, placed, pan };
  }

  private letGo(p: Play, now: number): void {
    if (this.play === p) this.play = null;
    p.flat.gain.setTargetAtTime(0, now, CROSS / 3);
    p.placed.gain.setTargetAtTime(0, now, CROSS / 3);
    // Loading nothing pauses the element and lets its stream go.
    setTimeout(() => {
      p.el.removeAttribute("src");
      p.el.load();
      p.source.disconnect();
      p.pan.disconnect();
      p.flat.disconnect();
    }, CROSS * 1500);
  }
}

/** Plays `url` once on `bus` at `gain`, and lets it go when it ends: a stinger over the music. */
export function playOnce(ctx: AudioContext, url: string, bus: GainNode, gain: number): void {
  const el = Object.assign(new Audio(url), { preload: "auto" });
  const source = ctx.createMediaElementSource(el);
  const g = new GainNode(ctx, { gain });
  source.connect(g).connect(bus);
  el.onended = () => {
    el.removeAttribute("src");
    el.load();
    source.disconnect();
    g.disconnect();
  };
  void el.play().catch(() => el.onended?.(new Event("ended")));
}
