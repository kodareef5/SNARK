// Four confirmed contacts can arrive between frames.
export interface NodeStrike {
  tick: number;
  node: number;
  x: number;
  y: number;
  z: number;
  health: number;
  refused: boolean;
  picked: boolean;
}

export class StrikeRing {
  private readonly rows: NodeStrike[] = Array.from({ length: 4 }, () => ({
    tick: 0, node: 0, x: 0, y: 0, z: 0, health: 0, refused: false, picked: false,
  }));
  private head = 0;
  count = 0;

  push(tick: number, node: number, x: number, y: number, z: number, health: number, refused: boolean, picked: boolean): void {
    if (this.count === this.rows.length) this.shift();
    const r = this.rows[(this.head + this.count++) % this.rows.length]!;
    r.tick = tick; r.node = node; r.x = x; r.y = y; r.z = z;
    r.health = health; r.refused = refused; r.picked = picked;
  }

  peek(): NodeStrike | null { return this.count ? this.rows[this.head]! : null; }

  shift(): NodeStrike | null {
    const row = this.peek();
    if (row) {
      this.head = (this.head + 1) % this.rows.length;
      this.count--;
    }
    return row;
  }
}
