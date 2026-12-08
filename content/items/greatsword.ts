import type { Def } from "../../shared/content/defs.ts";

// The greatsword (planning/workstreams/greatsword.md): a blade about 8.5 m long that lies in the world and is dragged,
// never carried. An admin spawns it; nothing makes it and nothing drops it. Its frame is the art's: the grip's centre at
// the origin, the blade along +Z, the notched spine +Y, the flats facing ±X.

export const GREATSWORD: readonly Def[] = [
  {
    type: "item",
    class: "heavy",
    id: "core:greatsword",
    stack: 1,
    label: "greatsword",
    color: 2,
    heavy: {
      // Chosen: heavy enough to land hard and lie still. Real steel of this size would weigh tonnes.
      mass: 400,
      // The pommel's end is at -1.56 and the tip at 6.95; the capsule's ends are a radius in. The radius is about half the
      // blade's thickness, so it lies on a flat face that high.
      capsule: { from: -1.42, to: 6.81, radius: 0.14 },
      // A hand takes the pommel alone, so the blade trails behind it. A mouth takes the grip by its end or its middle: a Rex lifts by the middle and drags by the end.
      hand: [[0, 0, -1.15]],
      mouth: [[0, 0, -0.6], [0, 0, 0]],
      // A wielder's blows land from the crossguard to the tip. A Rex lifts it (content/creatures/rex.ts).
      blade: { from: 1.3, to: 6.95 },
      prop: "core:greatsword_lying",
    },
  },
  // The use key finds it along its capsule. Its box, about its grip, is for what asks a prop for one.
  { type: "prop", class: "heavy", id: "core:greatsword_lying", mesh: "core:greatsword", color: 2, radius: 1, height: 0.5 },
];
