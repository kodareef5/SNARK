import { CLASS_STRETCH_MOST } from "./frame.ts";
import type { Found, StructureStore } from "./structures.ts";

/** Replacements local to a single moving body's timeline. Native chunk tables keep the authoritative kind. */
export class VehicleForms extends Map<number, { from: number; into: number; tick: number }> {
  kind(ref: number, native: number): number {
    const pending = this.get(ref);
    return pending?.from === native ? pending.into : native;
  }

  /** A fallen piece can reach cells that never held its upright form. */
  include(store: StructureStore, found: Found, count: number, minX: number, minZ: number, maxX: number, maxZ: number): number {
    for (const [ref, form] of this) {
      const row = store.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
      if (row?.kind[slot] !== form.from) continue;
      const reach = store.spread[form.into]! * CLASS_STRETCH_MOST, x = row.x[slot]!, z = row.z[slot]!;
      if (x + reach < minX || x - reach > maxX || z + reach < minZ || z - reach > maxZ) continue;
      let i = 0;
      while (i < count && found.refs[i] !== ref) i++;
      if (i < count) continue;
      if (count === found.refs.length) {
        const refs = new Uint32Array(Math.max(1, count * 2));
        refs.set(found.refs); found.refs = refs;
      }
      found.refs[count++] = ref;
    }
    return count;
  }
}
