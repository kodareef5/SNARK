// A settled frame, read once outside the timing window. Material runs can repeat the same instances.
import { FAR_BUFFER } from "../../client/core/render/far.ts";
import { LAKE_BUFFER } from "../../client/core/render/lakes.ts";
import { storeOf } from "../../client/core/debug/census.ts";
import { DRAW_CUTOUT, DRAW_DETAILS, DRAW_NEAR, DRAW_PULLED, DRAW_RANGED, DRAW_SCREENS, DRAW_SKINNED, DRAW_TEXTURED, TILE_CASTS, TILE_QUADS } from "../../client/core/render/packet.ts";

export interface Bill { mesh: string; level: number; group: string; colour: number; shadow: number; fading: number; draws: number; instances: number }

export const READ_FRAME = `(() => {
  const s = snarkTrip.app.scene, p = s.packet, t = s.assets.table;
  const groups = new Map(), generated = new Map();
  for (const tile of s.waters?.lakes?.tiles ?? []) if (tile && tile.slot >= 0) generated.set(tile.slot,tile.indexCount);
  for (const tile of s.layers?.far?.tiles.values() ?? []) if (tile.slot >= 0) generated.set(tile.slot,tile.indexCount);
  const row = (mesh, level, group, buffer) => {
    const key = [mesh,level,group,buffer].join("/");
    if (!groups.has(key)) groups.set(key, {mesh,level,group,buffer,colour:0,shadow:0,fading:0,draws:0,instances:0});
    return groups.get(key);
  };
  const copies = n => (n&1)+((n>>1)&1)+((n>>2)&1)+((n>>3)&1);
  const land = row("terrain", 0, "terrain", -1);
  for (let i=0;i<p.tileCount;i++) {
    const bits=p.tilePass[i];
    if (bits & ${TILE_CASTS - 1}) land.colour += ${2 * TILE_QUADS ** 2};
    land.shadow += copies(Math.floor(bits / ${TILE_CASTS})) * ${2 * TILE_QUADS ** 2};
  }
  for (const k of ["draw","caster"]) for (let i=0; i<p[k+"Count"]; i++) {
    const flags=p[k+"Flags"][i], m=p[k+"Mesh"][i], l=p[k+"Lod"][i], mat=p[k+"Material"][i];
    const quad=flags & ${DRAW_DETAILS | DRAW_SCREENS}, n=Math.max(1,p[k+"Instances"][i]);
    const part=flags & ${DRAW_TEXTURED | DRAW_RANGED | DRAW_PULLED};
    const buffer=p[k+"Buffer"][i];
    const made=buffer===${FAR_BUFFER} || buffer===${LAKE_BUFFER} ? generated.get(p[k+"Slot"][i]) : undefined;
    const cost=n*(quad ? 2 : made !== undefined ? made/3 : part ? p[k+"IndexCount"][i]/3 : t.tris[m][l]);
    const group=flags & ${DRAW_PULLED} ? "far nodes" : quad ? "quads" : flags & ${DRAW_NEAR} ? "own" : flags & ${DRAW_SKINNED} ? "bodies" :
      !s.treeOf[m] ? "" : !part ? "flat tree" : s.barkOf[mat] ? "wood" : s.materialFlags[mat] & ${DRAW_CUTOUT} ? "leaves" : "core";
    const r=row(flags & ${DRAW_PULLED} ? "atlas" : quad ? "quads" : t.manifest.meshes[m].id, quad ? 0 : l, group, p[k+"Buffer"][i]);
    if (k==="caster") r.shadow+=cost*copies(p.casterCascades[i]);
    else {
      r.colour+=cost;
      r.instances+=n;
      r.draws++;
      if (p.drawSwap[i]<0) r.fading+=cost;
    }
  }
  return {colour:p.triangles,shadow:p.castTriangles,rows:[...groups.values()]};
})()`;

export function groupCosts(data: { colour: number; shadow: number; rows: (Bill & { buffer: number })[] }) {
  const groups: Record<string, number> = {};
  let colour = 0, shadow = 0;
  for (const r of data.rows) {
    r.group ||= storeOf(r.buffer);
    groups[r.group] = (groups[r.group] ?? 0) + r.colour;
    colour += r.colour;
    shadow += r.shadow;
  }
  return { ...data, groups, missing: { colour: data.colour - colour, shadow: data.shadow - shadow } };
}
