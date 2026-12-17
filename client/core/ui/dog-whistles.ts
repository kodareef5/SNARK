import { DOG_TRICK_PAW, DOG_TRICK_PLAY_DEAD, DOG_TRICK_ROLL_OVER, DOG_TRICK_STAND } from "../../../shared/pitbull.ts";
import { dog, DOG_ORDERS, dogWhistles, type Leaf } from "./field-dock.ts";

const tricks = [
  dog("dog-paw", "Shake a paw", DOG_TRICK_PAW),
  dog("dog-stand", "Stand up", DOG_TRICK_STAND),
  dog("dog-play-dead", "Play dead", DOG_TRICK_PLAY_DEAD),
  dog("dog-roll-over", "Roll over", DOG_TRICK_ROLL_OVER),
];
const group: Leaf = { id: "tricks", page: "tricks", label: "Tricks", art: "whistles" };

// The touch fan has room for one level beneath each family.
export const DOG_WHISTLES = { desktop: [...DOG_ORDERS, group], touch: [...DOG_ORDERS, ...tricks], tricks };
dogWhistles.code = DOG_WHISTLES;
