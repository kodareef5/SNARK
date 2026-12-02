// What a learner trains on: an environment a rollout worker (rollout.ts) steps a decision at a time. The policy is one
// network (shared/learn/net.ts) whose outputs are the means of the continuous actions, then the logits of each choice;
// a choice may be barred now (its mask). The critic reads the actor's inputs and more besides, for training only.

import type { Layout } from "../../shared/learn/net.ts";
import type { Rng } from "../../shared/rng.ts";

export interface Spec {
  /** The actor's network: its inputs are `obs` numbers, its outputs `cont` means then the logits of `heads`. */
  layout: Layout;
  /** Use the same inference implementation as the live player. */
  fast?: boolean;
  obs: number;
  cont: number;
  heads: readonly number[];
  /** Numbers only the critic reads, beside the actor's. */
  critic: number;
}

/** What a decision ended in. */
export interface Stepped {
  reward: number;
  done: boolean;
}

/** A finished episode, as the learner logs it: its return, decisions, and its own counts by name. */
export interface Episode {
  stage: string;
  ret: number;
  n: number;
  end: string;
  counts?: Record<string, number>;
}

export interface Env {
  readonly spec: Spec;
  /** A new episode. A course can take an explicit review seed outside its training pool. */
  reset(rng: Rng, seed?: number): void;
  /** The actor's inputs, the critic's own, and the choices allowed now (1 allowed), heads one after another. */
  observe(obs: Float32Array, critic: Float32Array, mask: Uint8Array): void;
  /** One decision: the continuous actions as sampled (unclamped) and each head's choice. */
  act(cont: Float32Array, picks: Int32Array): Stepped;
  /** The episode just ended, for the log. */
  episode(): Episode;
  /** A teacher's decision at the last observation, where there is one: the continuous actions then each head's choice. */
  target?(out: Float32Array): void;
  /** The learner's say for the episodes to come (a curriculum's mix of stages), sent with each batch. */
  configure?(config: Record<string, unknown>): void;
}

export const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);

/** Every head's mask width together. */
export const maskWidth = (s: Spec): number => sum(s.heads);

/** Width of the network's outputs. */
export const outWidth = (s: Spec): number => s.cont + sum(s.heads);
