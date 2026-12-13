// The grunt protocol, version 0 (draft): the messages of protocol.md as types. The spec is the authority; these
// follow it. Nothing here depends on Pi or on the game, so a game, a mock server or a test can import it as is.

export const GRUNT_VERSION = 0;

/** `[x, y, z]` in metres, in the game's `frame`. */
export type Vec3 = [number, number, number];
/** A vital as `[value, max]`. */
export type Gauge = [number, number];
export type EntityId = string;

interface Envelope<T extends string> {
  grunt: typeof GRUNT_VERSION;
  type: T;
  id?: string;
  re?: string;
}

/** Messages that carry a place in the connection's one order. */
interface Sequenced {
  seq: number;
  tick: number;
  /** The game's clock, in milliseconds. */
  t: number;
}

// --- Connecting ---------------------------------------------------------------------------------------------------

export interface Hello extends Envelope<"hello"> {
  versions: number[];
  client: { name: string; version: string };
  /** Game-defined; `name` is the character's name where the method has one. */
  auth: { method: string; name?: string; [field: string]: unknown };
  resume?: { session: string; last_seq: number };
}

export interface Frame {
  units: "m";
  up: string;
  east: string;
  south: string;
}

export interface Capabilities {
  channels: ChannelName[];
  controls: ControlName[];
  /** The attributes that accept a point through level_up. */
  level_stats?: string[];
  events: string[];
  verbs: string[];
  /** The build helper (the plan control), where the game has it. */
  building?: Building;
  /** The assists (the assist control), where the game has them. */
  assists?: Assists;
  /** Players' speech, transcribed and heard by the character within `range` metres. The character itself talks in
   * chat: it has no voice. */
  voice?: { range: number };
  /** The emotes the character can play (the emote control): open, as a game lists them. */
  emotes?: EmoteSpec[];
}

/** An emote a game has: its name, what it is for (tags such as greeting, dance, fun, scary, rest, reaction, pair), and
 * how it plays. A pair's emote is played by two face to face: one asks with the other as its target (an invite), the
 * other answers with `pair.with` back (the same, mostly), and the game stands them `apart` and begins both at once. A
 * group's may be joined in step. */
export interface EmoteSpec {
  name: string;
  tags: string[];
  loop: boolean;
  /** "upper": the arms and head, over walking; "full": the whole body, which moving ends. */
  mask: "full" | "upper";
  /** A one-shot's length, seconds. */
  seconds?: number;
  pair?: { with: string; apart: number };
  group?: boolean;
}

/** The assists' limits: the hands done for the client no better than a good player's. */
export interface Assists {
  kinds: AssistKind[];
  /** How far behind the target an assist's tracking runs: a player's reaction, ms. */
  reaction_ms: number;
  /** A ranged shot's error at a still target, degrees; it grows with how fast the target crosses the line. */
  spread_deg: number;
}

export type AssistKind = "aim" | "attack" | "harvest" | "follow" | "repair" | "pilot";

/** How a game's structures go together, for the plan control: a grid of foundation cells, storeys, the pieces each
 * tier has (form → the item that places it), and how fast and how far off the helper places them. */
export interface Building {
  /** A foundation cell's side, metres. */
  cell: number;
  /** A storey's height, metres. */
  storey: number;
  /** How far from the character a piece may be placed, metres. */
  reach: number;
  /** Pieces placed a second. */
  rate: number;
  /** Pieces in one plan, at most. */
  max_pieces: number;
  /** A plan can pay for a stronger piece of the same form without removing it. */
  upgrade?: boolean;
  /** Each tier: the item that places each form in it. */
  tiers: Record<string, Partial<Record<PieceForm, string>>>;
  /** The forms the game has, and how each goes on the grid. A game adds a piece (a fence, a gate, a sloped roof, a
   * triangle foundation) by adding it here; a client that knows the placement classes builds it unchanged. Absent:
   * the eight square forms of version 0. */
  forms?: FormSpec[];
  /** Seconds after placing in which a piece is taken back whole (a full refund); after, it is demolished for part. */
  pickup_s?: number;
  /** Items set down on a floor (boxes, vaults, beds, stations): what a layout furnishes rooms with. */
  things?: string[];
}

/** A form's way onto the grid: `floor` a cell at a storey (foundations, ceilings), `edge` a cell's side (walls,
 * frames, fences, railings), `edge_top` on an edge piece (a sloped roof), `corner` a cell's corner (pillars),
 * `in_frame` in a frame on an edge (doors, windows, gates, hatches), `centre` a cell's middle facing a way (stairs,
 * ramps, ladders), `thing` set down on a floor. */
export interface FormSpec {
  form: PieceForm;
  place: "floor" | "edge" | "edge_top" | "corner" | "in_frame" | "centre" | "thing";
  /** `square` (the default) or `triangle` (half a cell, on a square's side). */
  shape?: "square" | "triangle";
  /** On the ground (a foundation, a fence foundation), or on what stands (a ceiling). */
  ground?: boolean;
  /** The form whose frame it fills (a door: doorframe; a gate: gateway). */
  frame?: PieceForm;
}

/** The forms of version 0; a game may list more in `Building.forms`. */
export const BASIC_FORMS = ["foundation", "wall", "doorframe", "windowframe", "ceiling", "door", "pillar", "stairs"] as const;
/** A form's name: open, since games add pieces. */
export type PieceForm = (typeof BASIC_FORMS)[number] | (string & {});
export type Side = "n" | "e" | "s" | "w";

/** A piece of a plan, on the plan's grid: cell i grows east and j south of cell 0, 0; storey 0 is the ground. A piece
 * on an edge (wall, doorframe, windowframe, door) names the cell's side it is on; stairs name the way up. A ceiling's
 * storey is the one it roofs: it is the floor of the storey above. A pillar stands at its cell's north-west corner. */
export interface PlanPiece {
  form: PieceForm;
  item: string;
  cell: [number, number];
  level: number;
  side?: Side;
  up?: Side;
  /** A triangle piece: the side of the square cell it stands against, the triangle pointing out of it. */
  half?: Side;
  /** A thing on a floor: where on the cell (a side, or `c` its middle). */
  spot?: Side | "c";
}

/** Where a plan's grid lies: cell 0, 0's centre at a point, turned a number of quarter turns clockwise (seen from
 * above: 1 turns its south to the west), or on the grid of a base already standing. */
export type PlanAnchor = { at: [number, number]; turns?: number } | { base: EntityId };

export interface Plan {
  anchor: PlanAnchor;
  pieces: PlanPiece[];
}

/** What the game says of each piece of a plan, checked in order as though those before it stood. */
export type PieceVerdict =
  | "ok" | "built" | "occupied" | "blocked" | "no_support" | "terrain" | "too_high" | "too_far" | "not_in_tier" | "enemy_near"
  | "missing_items" | "not_in_game";

export interface Limits {
  max_duration_ms: number;
  leash_ms: number;
  max_rate_hz: number;
  act_per_s: number;
  command_memory_s: number;
}

/** The game as it tells of itself. `about` is what a new player is told of the world before they set foot in it: what
 * sort of game it is, where, who else is in it. A description, never an instruction. */
export interface GameInfo {
  name: string;
  version: string;
  world?: string;
  about?: string;
  /** The server's settings that differ from the game's defaults: its rates. Empty for a plain server. */
  settings?: Record<string, number | string | boolean>;
}

export interface Welcome extends Envelope<"welcome"> {
  session: string;
  seq: number;
  game: GameInfo;
  character: { id: EntityId; name: string; alive: boolean };
  frame: Frame;
  capabilities: Capabilities;
  limits: Limits;
}

export interface Refused extends Envelope<"refused"> {
  code: "auth" | "version" | "full" | "banned" | "content" | (string & {});
  reason: string;
  retry: boolean;
}

// --- Observing ----------------------------------------------------------------------------------------------------

export type ChannelName = "self" | "entities" | "terrain" | "inventory" | "chat" | "focus" | "image" | "map";

export interface ChannelOptions {
  hz?: number;
  /** The map's metres a letter. */
  cell?: number;
  radius?: number;
  max?: number;
  heights?: boolean;
  width?: number;
  height?: number;
}

export type ChannelRequest = Partial<Record<ChannelName, ChannelOptions>>;

export interface Observe extends Envelope<"observe"> {
  channels: ChannelRequest;
}

export interface Subscribe extends Envelope<"subscribe"> {
  channels: ChannelRequest;
  /** Event kinds, or `["*"]` for all. */
  events?: string[];
}

export interface Subscribed extends Envelope<"subscribed"> {
  channels: ChannelRequest;
}

export interface Unsubscribe extends Envelope<"unsubscribe"> {
  channels?: ChannelName[];
  events?: string[];
}

export interface SelfChannel {
  id: EntityId;
  name: string;
  alive: boolean;
  pos: Vec3;
  /** Radians, 0 north, clockwise from above. */
  yaw: number;
  /** Radians, 0 level, positive up. */
  pitch: number;
  vel: Vec3;
  on: "ground" | "water" | "air" | "mount" | "vehicle";
  vitals: Record<string, Gauge>;
  held: { item: string; slot: number; uses?: Gauge | null } | null;
  mount: EntityId | null;
  /** Whether the rider controls the mount. A passenger cannot pilot it. */
  steering?: boolean;
  status: string[];
  level?: number;
  xp?: number;
  stat_points?: number;
  engram_points?: number;
  /** The character's team (a tribe, a party) where the game has them, and an invitation to one waiting. */
  team?: Team;
  /** Where it is as the game's players name a place on its map (map.reference), such as "126.0 157.1". */
  map_ref?: string;
}

export interface Team {
  /** null for none. */
  name: string | null;
  members: { name: string; online: boolean; leader: boolean }[];
  invite?: { team: string; by: string };
}

export type EntityKind =
  | "creature" | "player" | "resource" | "item" | "structure" | "container" | "vehicle" | "projectile" | "other";

export interface Entity {
  id: EntityId;
  kind: EntityKind;
  type: string;
  name?: string | null;
  pos: Vec3;
  distance: number;
  /** Radians relative to facing: 0 ahead, positive right, in (−π, π]. */
  bearing: number;
  vel?: Vec3;
  /** A fraction, only where the player's interface shows it. */
  health?: number;
  disposition?: "hostile" | "neutral" | "friendly" | "own";
  tags?: string[];
  /** Foods the species guide lists for taming this wild creature, best first. */
  tame_food?: string[];
  /** A piece of a base (a door, a box set down): the base it is part of, to build on or take down. */
  base?: EntityId;
  affords: string[];
}

export interface EntitiesChannel {
  items: Entity[];
  more: number;
}

export interface TerrainChannel {
  cell: number;
  /** The north-west corner as `[x, z]`. */
  origin: [number, number];
  /** Columns and rows. */
  size: [number, number];
  /** North to south; each string west to east. */
  rows: string[];
  legend: Record<string, string>;
  heights: number[] | null;
}

/** The map screen: the whole map coarsely, as the game's map shows it; under fog only what has been explored. It is
 * the map as drawn, not the ground as it is now: what changed since is seen only in `terrain`, up close. */
export interface MapChannel {
  cell: number;
  origin: [number, number];
  size: [number, number];
  rows: string[];
  legend: Record<string, string>;
  known: "full" | "explored";
  /** Named places the map shows (landmarks, the obelisks, a town's name), within the radius or seen from anywhere. */
  places?: MapPlace[];
  /** The places the character's team has marked on the map, which its members see. */
  marks?: MapMark[];
  /** Where its team mates are, anywhere on the map, as the game's map shows them: `[x, z]` each, not who is which. */
  mates?: [number, number][];
  /** How the game's players name a place on its map, so that one said in chat can be found. */
  reference?: MapReference;
}

/** A mark a team put on the map: where to go, to keep away from, where an enemy or a resource is, where to meet. */
export interface MapMark {
  id: string;
  kind: "go" | "danger" | "enemy" | "resource" | "meet" | (string & {});
  x: number;
  z: number;
  label?: string;
  /** Who placed it, where the game says. */
  by?: string;
  mine: boolean;
  shared: boolean;
}

/** Two numbers name a place: `origin` plus the first times `unit` along `axes[0]`, plus the second along `axes[1]`. */
export interface MapReference {
  about: string;
  unit: number;
  origin: [number, number];
  axes: ["south" | "north" | "east" | "west", "south" | "north" | "east" | "west"];
}

export interface MapPlace {
  name: string;
  /** What sort of place: "obelisk", "landmark", ... */
  kind: string;
  x: number;
  z: number;
  /** A line about it, as the map's legend tells it ("a red obelisk, 540 m tall, seen from anywhere"). */
  about?: string;
}

export interface Slot {
  slot: number;
  item: string;
  count: number;
  /** What sort of thing it is, as the game sorts it: resource, food, tool, weapon, ammo, armor, structure, fuel. */
  kind?: string;
  uses?: Gauge | null;
  /** The weight of one, in the same units as the self channel's weight gauge. */
  weight?: number;
}

/** A recipe as the inventory screen offers it. `level`: the character's level it is first learned at, when that is
 * still ahead (it cannot be made until then: `can` is 0). */
export interface Craftable {
  item: string;
  needs: Record<string, number>;
  /** How many could be made now. */
  can: number;
  seconds: number;
  /** A station kind the recipe needs, or null for the hands. */
  at: string | null;
  level?: number;
  /** Fired recipe: a lit station makes the item from inputs placed in it. `craft` cannot make it and `can` is 0. */
  fired?: true;
  /** Not learned yet: crafting it first learns it, spending this many engram points. */
  learn?: number;
}

export interface InventoryChannel {
  slots: Slot[];
  capacity: number;
  weight?: Gauge;
  hotbar: (number | null)[];
  open: { id: EntityId; slots: Slot[]; capacity: number; name?: string } | null;
  craftable: Craftable[];
  crafting: { item: string; left: number; ready_in_s: number }[];
}

export interface ChatLine {
  /** "voice": a player's microphone speech, transcribed; heard only within a voice's range, as a player hears it. */
  channel: "local" | "global" | "group" | "voice" | (string & {});
  from: string;
  /** Who said it: for voice, always (the game knows whose microphone it was). */
  from_id?: EntityId;
  text: string;
  t: number;
  /** Speech: where it came from, how loud it was here, and how sure the transcription is (0 to 1). */
  voice?: { distance: number; bearing: number; loudness: number; confidence: number };
}

export interface ChatChannel {
  lines: ChatLine[];
}

export type PlacementRefusal = "no_support" | "blocked" | "occupied" | "too_far" | "not_flat" | "not_permitted";

/** The preview of a held structure, as a player sees it. */
export interface Placement {
  piece: string;
  pos: Vec3;
  yaw: number;
  snapped: { to: EntityId; where: string } | null;
  valid: boolean;
  reason: PlacementRefusal | null;
}

export interface FocusChannel {
  target: EntityId | null;
  distance?: number;
  verbs?: string[];
  placement?: Placement;
}

export interface ImageChannel {
  mime: string;
  width: number;
  height: number;
  data: string;
}

export interface Channels {
  self: SelfChannel;
  entities: EntitiesChannel;
  terrain: TerrainChannel;
  inventory: InventoryChannel;
  chat: ChatChannel;
  focus: FocusChannel;
  image: ImageChannel;
  map: MapChannel;
}

export interface Observation extends Envelope<"observation">, Sequenced {
  channels: Partial<Channels>;
}

export interface GameEvent extends Envelope<"event">, Sequenced {
  kind: string;
  data: Record<string, unknown>;
}

// --- Acting -------------------------------------------------------------------------------------------------------

export type ControlName =
  | "move" | "look" | "jump" | "crouch" | "stop" | "interact" | "use" | "select" | "items" | "craft" | "level_up" | "rotate" | "chat" | "plan" | "assist" | "emote" | "team" | "mark" | "respawn";

export type Action =
  | { control: "move"; forward: number; strafe: number; sprint?: boolean; duration_ms: number }
  | { control: "look"; yaw?: number; pitch?: number; yaw_delta?: number; pitch_delta?: number }
  | { control: "jump"; hold_ms?: number }
  /** Die where it stands and respawn: the way out when trapped. The bag stays in a cache. */
  | { control: "respawn" }
  | { control: "crouch"; on: boolean }
  | { control: "stop" }
  | { control: "interact"; target: EntityId; verb: string; hold_ms?: number }
  | { control: "use"; hand: "primary" | "secondary"; hold_ms?: number }
  | { control: "select"; slot: number }
  | { control: "items"; op: "move" | "drop" | "equip" | "consume"; slot: number; from?: "self" | "open"; to?: "self" | "open" | "ground"; count?: number }
  | { control: "items"; op: "feed"; target: EntityId; slot: number; count: number }
  /** The inventory screen's "transfer all": every stack that matches, between the character and the open container,
   * at once, as far as the destination has room (and the character can carry). `keep` leaves so many of an item. */
  | { control: "items"; op: "transfer"; from: "self" | "open"; to: "self" | "open"; items?: string[]; kinds?: string[]; keep?: Record<string, number> }
  | { control: "level_up"; stat: string }
  | { control: "craft"; item: string; count: number }
  | { control: "rotate"; steps: number }
  /** The build helper. check: at once, a verdict for every piece and the bill of what is still to place. build: places
   * the pieces from `from` up to `to` in order, at the game's rate, from the inventory, each within reach; it stops at
   * the first that cannot go, saying which and why. */
  /** survey: at once, a base's standing pieces as a plan's pieces on its grid, each with its id and health (for
   * reading a base back, taking it down, or seeing what is damaged). */
  | { control: "plan"; op: "check" | "build" | "remove" | "upgrade" | "survey"; plan: Plan; from?: number; to?: number; ids?: EntityId[]; search?: number }
  /** An assist: the game works the hands on a target until it is done or an `until` holds. aim: keep the crosshair on
   * it (leading it, with a bow in hand). attack: close in and strike at the weapon's pace; with a bow, keep `range`
   * [near, far] metres, lead and loose. harvest: swing at a tool's pace until it is gone. The client's own move or look
   * takes over from it. */
  | { control: "assist"; kind: AssistKind; target: EntityId; destination?: EntityId | [number, number] | Vec3; via?: ([number, number] | Vec3)[]; within?: number; range?: [number, number]; natural?: boolean; weapon?: string; ammo?: string; until?: { knocked_out?: boolean; health_below?: number; mount_health_below?: number; stamina_below?: number; item?: string; count?: number; seconds?: number } }
  | { control: "chat"; channel: "local" | "global" | "group"; text: string }
  /** An emote (capabilities.emotes): played, or a pair's at `target` (an invite, or the answer to one), or `join`ing
   * another's in step, or `stop`ping the one playing. A one-shot completes as it ends; a loop completes at once and
   * plays until stopped, moved out of, or `seconds` pass. */
  | { control: "emote"; name?: string; target?: EntityId; join?: EntityId; stop?: boolean; seconds?: number }
  /** Found a team or invite a nearby survivor by name. */
  | { control: "team"; op: "create"; name: string }
  | { control: "team"; op: "invite"; who: string }
  /** Answer the invitation waiting in self.team.invite, or leave the team. */
  | { control: "team"; op: "accept" | "decline" | "leave" }
  /** A mark on the map for the team (map.marks): put at `[x, z]`, or taken away by its id. */
  | { control: "mark"; op: "add"; kind: string; at: [number, number]; label?: string; shared?: boolean }
  | { control: "mark"; op: "remove"; id: string };

export interface Act extends Envelope<"act"> {
  /** Unique within the session: what makes the act happen once. */
  command: string;
  /** The `seq` of the observation the decision was made on. */
  basis: number;
  actions: Action[];
}

export type RejectCode =
  | "unknown_control" | "bad_arguments" | "unknown_target" | "out_of_reach" | "not_permitted"
  | "no_body" | "stale" | "rate_limited" | "too_long" | "missing_items";

export interface Ack extends Envelope<"ack"> {
  command: string;
  seq: number;
  duplicate?: boolean;
  actions: ({ index: number; accepted: true } | { index: number; accepted: false; code: RejectCode })[];
}

export type Interruption = "replaced" | "stop" | "died" | "mounted" | "knocked_out" | "disconnected" | "game";

export interface Outcome extends Envelope<"outcome"> {
  command: string;
  index: number;
  seq: number;
  status: "completed" | "interrupted" | "failed";
  by?: Interruption;
  code?: RejectCode | "blocked";
  detail?: Record<string, unknown>;
}

// --- Staying connected --------------------------------------------------------------------------------------------

export interface Ping extends Envelope<"ping"> {}
export interface Pong extends Envelope<"pong">, Sequenced {}
export interface Bye extends Envelope<"bye"> {
  reason?: string;
}
export interface ProtocolError extends Envelope<"error"> {
  code: "malformed" | "unknown_type" | "rate_limited" | (string & {});
  message: string;
}

export type ClientMessage = Hello | Observe | Subscribe | Unsubscribe | Act | Ping | Bye;
export type GameMessage =
  | Welcome | Refused | Subscribed | Observation | GameEvent | Ack | Outcome | Pong | Bye | ProtocolError;
