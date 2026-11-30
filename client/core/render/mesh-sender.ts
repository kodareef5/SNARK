// Hands meshes made on the page to the GPU a part at a time. A far city level is megabytes, and several came in one
// frame: flying over Las Vegas, frames handed the GPU up to 8 MB, and the call that copies it blocked the page 40 to 90
// ms while the GPU was busy (planning/workstreams/frame.md, frame-8). A mesh is drawn once its last part has gone.

import type { AssetUpload } from "../assets/residency.ts";
import type { FramePacket } from "./packet.ts";

/** Bytes of meshes one sender hands the GPU a frame. */
export const SEND_BYTES = 1 << 20;

export class MeshSender<T> {
  /** Bytes a frame at most. */
  frameBytes: number;
  private readonly queue: { upload: AssetUpload; sent: number; tag: T }[] = [];

  constructor(frameBytes = SEND_BYTES) {
    this.frameBytes = frameBytes;
  }

  /** Meshes waiting, the one part sent among them. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Queues `upload`, whole. `tag` comes back from `step` once its last part has gone. */
  add(upload: AssetUpload, tag: T): void {
    this.queue.push({ upload, sent: 0, tag });
  }

  /**
   * Puts this frame's parts in the packet, the oldest mesh first, and calls `done` for each mesh whose last part is among
   * them: it can be drawn this frame. Returns the bytes.
   */
  step(p: FramePacket, done: (tag: T) => void, limit = this.frameBytes): number {
    let room = Math.min(this.frameBytes, limit), bytes = 0;
    while (room > 0 && this.queue.length > 0) {
      const s = this.queue[0]!, whole = s.upload.data.length;
      // The shell takes all the vertex keys with the first part of a mesh.
      const keys = s.sent === 0 ? (s.upload.piece?.byteLength ?? 0) : 0;
      if (keys >= room && bytes > 0) break;
      const n = Math.min(Math.max(1, room - keys), whole - s.sent);
      p.assetUploads.push(s.sent === 0 && n === whole ? s.upload : { ...s.upload, data: s.upload.data.subarray(s.sent, s.sent + n), at: s.sent, whole });
      s.sent += n;
      room -= n + keys;
      bytes += n + keys;
      if (s.sent < whole) break;
      this.queue.shift();
      done(s.tag);
    }
    return bytes;
  }

  /** Stops sending the uploads of one object when its mesh changes before it can draw. */
  cancel(tag: T): void {
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i]!.tag === tag) this.queue.splice(i, 1);
  }

  /** Lets go of every mesh queued, as after a lost graphics context, and calls `each` for it. A mesh part sent is lost with the context. */
  clear(each: (tag: T) => void): void {
    for (const s of this.queue.splice(0)) each(s.tag);
  }
}
