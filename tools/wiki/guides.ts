import type { Ref } from "./catalogue.ts";
import { BASE } from "./html.ts";

export type GuidePart = string | Ref | { text: string; href: string };

export interface Guide {
  slug: string;
  title: string;
  summary: string;
  sections: readonly { id: string; title: string; steps: readonly (readonly GuidePart[])[] }[];
}

export const guidePath = (slug: string): string => `${BASE}guides/${slug}/`;

const ref = (name: string): Ref => ({ id: `core:${name}` });
const link = (text: string, path: string): GuidePart => ({ text, href: `${BASE}${path}` });
const guide = (text: string, slug: string): GuidePart => ({ text, href: guidePath(slug) });
/** The hosting guide in the repository, which covers more than a wiki page should. */
export const HOSTING_GUIDE = "https://github.com/kodareef5/SNARK/blob/main/deploy/README.md";

export const GUIDES: readonly Guide[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    summary: "Find water, craft a stone pick and set a respawn point.",
    sections: [
      { id: "choose-a-world", title: "Choose a world", steps: [
        ["Open ", link("Maps", "maps/"), " to see the cities and their running worlds. On a city map, enable survivor spawns and nearby resources to see what is close to each spawn."],
        ["The controls below use keyboard and mouse. See ", link("Controls", "controls/"), " for gamepad bindings."],
      ] },
      { id: "food-and-water", title: "Find food and water", steps: [
        ["Look at a ", ref("bush"), " and press E to pick berries and fiber. Open Inventory with I and right-click a stack of ", ref("berry"), " to eat."],
        ["Walk into water and press E with no object in reach to drink. Later, use a ", ref("waterskin"), " while standing in shallow water to fill it."],
      ] },
      { id: "first-tools-and-shelter", title: "Make your first tools and shelter", steps: [
        ["Hit a tree and a rock by hand for the first materials. Press P, open Make and select the recipe for a ", ref("pick"), ". Assign the tool to a hotbar slot in Inventory and press its number to equip it."],
        ["Spend your first level-up point in Stats. Use Engrams to unlock more recipes. Follow ", guide("Gathering and crafting", "gathering-and-crafting"), " for the next tools, and ", guide("Building a base", "building-a-base"), " to set a respawn point."],
      ] },
    ],
  },
  {
    slug: "gathering-and-crafting",
    title: "Gathering and crafting",
    summary: "Choose the right gathering tool and work up to a crafting station.",
    sections: [
      { id: "pick-and-chop", title: "Use the right tool", steps: [
        ["Pick plants with E for materials such as ", ref("fiber"), ". Use a ", ref("pick"), " on a ", ref("rock"), " for stone and flint. A ", ref("hatchet"), " harvests wood and thatch from trees more efficiently than bare hands."],
        ["Open the ", link("resource directory", "resources/"), " to look up which tools work on a node and what each hit gives. Follow its map links to find it in your city."],
      ] },
      { id: "learn-and-make", title: "Learn a recipe and craft it", steps: [
        ["Open Character with P. Spend your engram points in Engrams, then open Make. An ", link("engram's level and cost", "engrams/"), " tell you when you can learn it. Its item page lists the ingredients and, where needed, the crafting station."],
        ["Bring ingredients to the station named in the recipe and transfer them into its inventory. Select the recipe at the station. If the recipe says the fire makes it, add fuel and light the station to start it."],
      ] },
      { id: "cook-and-smelt", title: "Cook food and smelt metal", steps: [
        ["Put ", ref("meat"), " and a fuel such as ", ref("wood"), " into a ", ref("piece_campfire"), ". Light the fire and leave it running until the meat cooks."],
        ["Gather ore with a pick from a ", ref("metal_rock"), ", smelt it in a ", ref("piece_forge"), " and use the ingots for recipes at a ", ref("piece_smithy"), "."],
      ] },
    ],
  },
  {
    slug: "building-a-base",
    title: "Building a base",
    summary: "Snap together a first shelter and place storage and a bed.",
    sections: [
      { id: "start-with-a-foundation", title: "Start with a foundation", steps: [
        ["Find clear ground near resources. Learn and make a ", ref("piece_foundation_thatch"), ", put it on your hotbar and select it to open the building preview. Aim at the ground, rotate with E and click to place."],
        ["Aim near an edge of the existing foundation to snap the next piece alongside it. Tap Q to cycle snap points or hold Q to toggle free placement. The ", link("building controls", "controls/#build"), " list the other preview controls."],
      ] },
      { id: "close-off-the-shelter", title: "Close off the shelter", steps: [
        ["Snap ", ref("piece_wall_thatch"), " pieces to the foundation. While previewing a wall, press R to cycle its variants and choose a doorway. Fit a ", ref("piece_door_thatch"), " in the doorway and place ", ref("piece_ceiling_thatch"), " above the walls."],
        ["Hold E on one of your structures to see its actions. Pieces need support. Taking out the base of a wall can bring the pieces it supports down with it."],
      ] },
      { id: "hang-a-tv", title: "Hang and tune a TV", steps: [
        ["Craft a ", ref("piece_tv_wall"), " at a fabricator. Aim at either solid face of your tribe's wall where the whole set fits. A phase wall cannot hold a TV. Taking down the wall returns the set if you could pick it up, or half its materials otherwise. Breaking the wall destroys it."],
        ["Use Tune to choose a channel. Visitors can tune an unlocked set or enter its PIN. Only its tribe can rename it or switch the power. Choose Show the server's channel to follow the programme set on the Screens page."],
      ] },
      { id: "store-and-respawn", title: "Store supplies and choose where to respawn", steps: [
        ["Place a ", ref("piece_storage_box"), " for supplies. A ", ref("piece_sleeping_bag"), " gives the survivor who placed it a single respawn. Place a ", ref("piece_bed"), " on a floor for a reusable respawn point with a cooldown."],
      ] },
    ],
  },
  {
    slug: "taming-and-riding",
    title: "Taming and riding",
    summary: "Knock out a creature, keep it down and fit it with a saddle.",
    sections: [
      { id: "prepare", title: "Prepare food and equipment", steps: [
        ["Start with a passive creature such as the ", ref("dodo"), ". On its page, check where it lives and enter its wild level under Taming to estimate the food, time and doses your server requires."],
        ["Bring the food listed for that species, and pack ", ref("narcoberry"), " or ", ref("narcotic"), " if you need to keep it down. A ", ref("slingshot"), " works at a distance. A ", ref("club"), " builds torpor up close."],
      ] },
      { id: "knock-out-and-feed", title: "Knock it out and feed it", steps: [
        ["Stop hitting when the creature falls unconscious. Look at it, press F to open its inventory and transfer the food. It eats from its inventory as it gets hungry."],
        ["Watch the torpor in its inventory. To keep the creature unconscious, transfer a dose into its inventory and right-click the dose there to use it on the creature."],
      ] },
      { id: "fit-a-saddle", title: "Fit a saddle and mount up", steps: [
        ["For a rideable tame, make its matching saddle, such as a ", ref("saddle_raptor"), " for a ", ref("raptor"), ". Transfer the saddle into the grown creature's inventory and use it there to equip it. Press E while looking at the saddled creature to mount."],
        ["Use the creature inventory to set Follow, Stay or a combat stance. See ", link("flight controls", "controls/#flight"), " if you ride a ", ref("pteranodon"), "."],
      ] },
    ],
  },
  {
    slug: "breeding",
    title: "Breeding",
    summary: "Pair two adults, hatch a fertilized egg and feed the young.",
    sections: [
      { id: "choose-a-pair", title: "Pair two adults", steps: [
        ["Bring an adult male and an adult female of the same species and tribe close together. Check that the species breeds, then open each creature's inventory and turn on Mating. Set both to stay and keep them close until mating finishes."],
        ["The mother rests between matings. The creature's page shows incubation and maturation times for the world you're reading about."],
      ] },
      { id: "hatch-the-egg", title: "Hatch the egg", steps: [
        ["A fertilized egg begins incubating on the ground. Leave it there to hatch. Picking it up pauses incubation. Select it in Inventory and use Drop to set it down again."],
        ["Look at the hatchling and press E to claim it. Give it a name and put suitable food in its inventory."],
      ] },
      { id: "raise-the-young", title: "Raise and feed the young", steps: [
        ["Check the young creature's food and growth in its inventory until it matures. Keep food on hand while it's growing. A young creature can't wear a saddle."],
        ["The young inherits its base stats from its parents. Mutations can change stats and colors. Levels spent on a parent after taming don't pass down."],
      ] },
    ],
  },
  {
    slug: "tek-uplink",
    title: "Tek Uplink",
    summary: "Light a dish for signal, look down from the sky, search for creatures and call an ion strike.",
    sections: [
      { id: "light-the-dish", title: "Light the dish", steps: [
        ["Make a ", ref("piece_uplink"), " at a fabricator and set it down where nothing is over it: a roof or a tree's canopy shuts its sky. Put element in its slots and light it. A piece burns six hours."],
        ["A lit dish that sees the sky gives its tribe signal within 300 m along the ground. Four bars beside the minimap show it, crossed out when you walk out of reach. A tribe may have three dishes."],
        ["Its panel says when it cannot see the sky. Only the tribe's owner can share it with allies and choose the lowest rank that may look and fire through it."],
      ] },
      { id: "look-from-the-sky", title: "Look from the sky with the helmet", steps: [
        ["Wear a ", ref("meridian_hat"), ", hold the middle mouse button to raise the visor and press N until it reads SAT. The view opens straight down over you."],
        ["The wheel sets how much ground the picture holds, from 40 m to the whole map. Past 448 m drag to pan and press H to come back over yourself. V changes the look: plain, night or heat. A right click places, moves or deletes a pin. Esc or N closes it."],
        ["You keep walking while it is open. Strangers seen from the sky show no names, and anyone under a roof or inside a stranger's shield is hidden."],
      ] },
      { id: "sit-at-the-desk", title: "Sit at the desk", steps: [
        ["Press E on a ", ref("piece_workstation"), " to sit in its chair. The Tek terminal comes up with four apps down the left, keys 1 to 4. STAND UP or Esc gets you up; so does moving or being hurt."],
        ["Fabricate makes the workstation's recipes and the smithy's, the fabricator's and the mortar's, with a filter, a search and the queue."],
        ["Satellite moves the tribe's sky eye anywhere on the map while the desk has signal. It sees what is there, not only what is near your body."],
      ] },
      { id: "search-for-creatures", title: "Search for creatures", steps: [
        ["Tracker at the desk, or SCAN in the helmet's view, searches by species, levels, sex and whose: wild, yours, an ally's. The serving dish then waits a minute before the next search."],
        ["A row pressed moves the view over the creature, and a find can be spotted on the map for your tribe. The tame list shows your tribe's tames, nearest first."],
      ] },
      { id: "call-an-ion-strike", title: "Call an ion strike", steps: [
        ["The ion cannon is off unless the server turns it on and gives you the right to fire. Strike says OFFLINE until then."],
        ["Load the lit dish with ", ref("ion_charge"), ". A strike spends one by default. In Strike, click the target, press ARM and then CONFIRM within five seconds."],
        ["By default, anyone within a kilometre sees the target glow for twelve seconds. The beam deals up to 15,000 damage within 10 m. A roof or a stranger's shield over the target takes it first. The dish then waits an hour."],
      ] },
    ],
  },
  {
    slug: "hosting-a-world",
    title: "Hosting a world",
    summary: "Run a world on your own machine and give friends its address.",
    sections: [
      { id: "what-it-takes", title: "What it takes", steps: [
        ["A Mac or Linux machine with Bun, Python 3 and zstd, and about 15 GB of disk for the art, the built game and one city. Windows runs worlds too, with maps built elsewhere."],
        ["Others reach it through a tunnel or a proxy. A quick tunnel needs no account and suits a first try. A lasting address needs a tunnel, certificate or proxy of your own."],
      ] },
      { id: "start-it", title: "Start it", steps: [
        ["In a copy of the repository, run TUNNEL=quick deploy/host.sh miami. It downloads and builds what is missing, then starts the world and prints its address."],
        ["Add LIST=1 to put the world on the server list. The ", { text: "hosting guide", href: HOSTING_GUIDE }, " covers addresses, lists, several cities and keeping it running."],
      ] },
    ],
  },
];
