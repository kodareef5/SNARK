// Message layouts live here and nowhere else. Every message starts with its type, and each type has a fixed channel. A client's
// type is 4 bits. The server's is a byte, since it has many more kinds of message to tell apart.
//
// No code here is numbered by hand (shared/codes.ts): a kind of message, a command, an own component, an event or a flag
// takes its number from its place among its kind's lines. To add one, add its line after the last of its kind. There is no
// version to raise: PROTOCOL_VERSION is a hash of the source.
//
//   client -> server
//     HELLO     reliable     version u32, content hash u32 (of the definitions as written, untuned), clip hash u32,
//                            name string, flags u8, device key (16 bytes), with HELLO_LOOK a look (72 bytes),
//                            with HELLO_TICKET a travel ticket (32 bytes), password string ("" for none), with HELLO_NEW a 16-byte create request id
//     INPUT     unreliable   ack tick u32, ticks behind it that others are drawn u8 (sixteenths), newest tick u32,
//                            count-1 (3 bits), then inputs newest first. Each after the first is preceded by
//                            one bit: 1 = same as the one before.
//     COMMAND   reliable     sequence u16 (1 to 65,535, then 1 again), op u8, arguments by op
//               CMD_CREATE carries the look and an optional public spawn index (u8).
//   server -> client
//     WELCOME   reliable     version u32, tick u32, own handle u32, species u16, session state 2 bits, admin 1 bit,
//                            day offset u32, map id string, map hash u32, chunksX-1 u8, chunksZ-1 u8, own body,
//                            yaw u16, tuned content hash u32, tuning string (shared/content/tuning.ts), the clock's
//                            cycle, day and night scales (f64 each), MOTD seconds u16, takes the map's statics 1 bit
//     SNAPSHOT  unreliable   tick u32, baseline age u8 (0 = none), input margin s8, ticks given up since the welcome
//                            1 bit and if set u16 (wrapping), buttons carried into this tick from an input that came
//                            after its own 1 bit and if set BUTTON_BITS bits, session state 2 bits, driven entity index + 1
//                            varint (0 = its own body), own stride change bit and if changed 14 bits, that body,
//                            vehicle contact proxies, entity delta (see view.ts)
//     CHUNK     reliable     chunk u16, version u32, final 1 bit, row count 16 bits; to a client that takes statics, for
//                            a chunk that holds map statics, from the map 1 bit, and if set first slot u16 and count
//                            u16 of the slots it takes as the map has them; rows, in ascending slots; then removals:
//                            count u8, and per removal: versions back varint, cause 2 bits (taken, destroyed, fell,
//                            blast), unless taken where it began (3 x f32) and when (tick u32), for a blast its
//                            reach u8 (quarter metres), leaves 1 bit, then runs of slots: count varint, and per
//                            run: first slot minus the end of the run before svarint, length-1 varint. With leaves
//                            set those slots take their heap's kind where they stood (heapAt, at heapHealth) in
//                            place of emptying; 1 bit follows, set if runs of emptied slots follow too. Slots from
//                            the map are set first, then rows, then removals. A removal leaves alone any row newer
//                            than itself. A row for a slot just taken from the map is in place where a piece
//                            still stands in it.
//                            A row is laid out in shared/world/rows.ts: in place with its owner and health alone, an
//                            empty slot, a free row by its pose, or a keyed row by its frame and key, the frame
//                            defined with the first row that names it to the session. Health is 1 bit set for the
//                            kind's most, else f32 for a piece nobody owns and a stage u8 for an owned one
//                            (healthStage). A value named is 0 and its place among those the message
//                            named before (as few bits as their count needs), or 1 and the value; see Named.
//     CHUNK_DROP reliable    chunk u16. The client may keep the chunk's rows aside and say so when near again (CMD_HAVE).
//     REJECT    reliable     reason u8, and for REJECT_TRAVEL why, as a string
//     RESULT    reliable     command sequence u16 (0 when no command asked), code u8
//     TEXT      reliable     channel u8, text string
//     OWN       reliable     component u8, then that component's fields
//     NODES     reliable     chunk u16, version u32, count u16, then per slot: slot u8, state 2 bits (TOLD_), and
//                            after TOLD_CUT the cut's word, 24 bits. With bit 15 of the count clear, every used-up
//                            slot of the chunk. With it set (NODES_CHANGES), only the slots changed since the version
//                            the client was last sent, each as it is now.
//     EVENT     reliable     kind u8, then that kind's fields (see EVENT_*)
//     TRAVEL    reliable     travel ticket (32 bytes), destination's world id u16; the connection then closes
//
// The server never trusts a position or a target. Neither INPUT nor COMMAND has room for a coordinate of the client's own
// body or the identity of something to hit. Commands are applied at most once and never resent after a reconnect. The
// client learns the outcome from the state it is sent, and RESULT only tells the interface why something was refused.

import { SkateState, readSkate, writeSkate } from "../sim/skate-state.ts";
import { BitReader, BitWriter } from "./codec.ts";
import { LOOK_BYTES } from "../anim/look.ts";
import { REACT_BITS } from "../anim/pose.ts";
import { counter, flags } from "../codes.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_PRONE, Body, MODE_SWIM, MODE_WALK, buttonCount } from "../sim/character.ts";

declare const __WIRE__: number;
/**
 * A hash of the source that lays out the wire (shared/net/wire.ts). A hello of another is refused before the rest of it is read.
 * A build gives it to the page; a server or an agent run from source reads its own and calls stampWire. A process that
 * never does holds 0, which is the same on both sides where a client and a server share the process, as in a test.
 */
export let PROTOCOL_VERSION: number = typeof __WIRE__ === "number" ? __WIRE__ : 0;
export function stampWire(version: number): void {
  PROTOCOL_VERSION = version;
}
/** Bits the owner body's spent reserve travels in: JET_CAPACITY (shared/sim/character.ts) must fit, which a test holds. */
export const JET_SPENT_BITS = 16;

// Protocol 16: the flyers' contracts (planning/reference/flyers-plan.md, FL0). Each is read by nothing until the package
// named builds it; the server refuses the new codes until then. Besides these: MODE_FLYER (5) in a body's mode bits, the
// flight layout of a pose's motion bits and CUE_TAKEOFF and CUE_ROLL (shared/anim/pose.ts), and the two flight counters
// at the end of writeBody.
/** CMD_CARRY, FL6: a ridden flyer grabs a body in its feet, named by its entity index u32, as CARRY_PICK_UP names one. */
export const CARRY_GRAB = 3;
/** CMD_CARRY, FL6: a ridden flyer lets go of what it carries, in the air or on the ground. Nothing follows. */
export const CARRY_RELEASE = 4;
/** CMD_ORDER, FL3: a flyer lands where it is, as ARK's whistle lands flyers (ASE 288.113). A whistle may give it. */
export const ORDER_LAND = 11;
/** The flight counters (Body.regenWait, Body.rollWait), 10 bits each after the rest of a body. */
function writeFlight(w: BitWriter, b: Body): void {
  w.bits(b.regenWait, 10);
  w.bits(b.rollWait, 10);
}
function readFlight(r: BitReader, b: Body): void {
  b.regenWait = r.bits(10);
  b.rollWait = r.bits(10);
}
/** Protocol 18: a vehicle's mechanical state and a body's seat, after the flight counters (shared/sim/vehicle-body.ts). */
function writeVehicle(w: BitWriter, b: Body): void {
  w.bool(b.vehicle);
  if (b.vehicle) {
    w.f32(b.vehicleYaw);
    w.f32(b.vehiclePitch);
    w.f32(b.vehicleRoll);
    w.f32(b.steering);
    w.f32(b.wheelAngle);
    w.f32(b.fuel);
    w.f32(b.vehicleYawRate);
    w.f32(b.vehiclePitchRate);
    w.f32(b.vehicleRollRate);
    w.f32(b.vehicleGroundPitch);
    w.f32(b.vehicleGroundRoll);
    w.f32(b.vehicleRideOffset);
    w.f32(b.vehicleRideVelocity);
    w.u8(b.vehicleGear + 1);
    w.f32(b.vehicleRpm);
    w.f32(b.vehicleShiftTime);
    w.f32(b.vehiclePayloadMass);
    const engine = b.vehicleEngineCondition !== 1 || b.vehicleEngineOn || b.vehicleQx !== 0 || b.vehicleQy !== 0 || b.vehicleQz !== 0 || b.vehicleQw !== 1;
    w.bool(engine);
    if (engine) {
      w.f32(b.vehicleEngineCondition);
      w.bool(b.vehicleEngineOn);
      w.f32(b.vehicleQx);
      w.f32(b.vehicleQy);
      w.f32(b.vehicleQz);
      w.f32(b.vehicleQw);
    }
    const rotor = b.vehicleRotorRpm !== 0 || b.vehicleRotorPhase !== 0 || b.vehicleRotorCondition !== 1 || b.vehicleCollective !== 0;
    w.bool(rotor);
    if (rotor) {
      w.f32(b.vehicleRotorRpm);
      w.f32(b.vehicleRotorPhase);
      w.f32(b.vehicleRotorCondition);
      w.f32(b.vehicleCollective);
    }
    const marine = b.vehicleHullCondition !== 1 || b.vehicleFlooding !== 0;
    w.bool(marine);
    if (marine) { w.f32(b.vehicleHullCondition); w.f32(b.vehicleFlooding); }
    const thrust = b.vehicleThrust !== 0 || b.vehicleThrustCool !== 0;
    w.bool(thrust);
    if (thrust) { w.u32(b.vehicleThrust); w.u32(b.vehicleThrustCool); }
    const skate = b.skate;
    w.bool(!!skate);
    if (skate) writeSkate(w, skate);
    // A new vehicle field goes here, in readVehicle at the same place, in Body.copy and equals, and in VEHICLE_FIELDS.
  }
  // A seat costs a body one bit when it has none: the entity it sits on, the seat's place in it from 1, and the entity's generation.
  w.bool(b.seat !== 0);
  if (b.seat !== 0) { w.varint(b.seat - 1); w.u8(b.seatSlot); w.bits(b.seatGen, 12); }
}
function readVehicle(r: BitReader, b: Body): void {
  b.vehicle = r.bool();
  b.vehicleYaw = b.vehicle ? r.f32() : 0;
  b.vehiclePitch = b.vehicle ? r.f32() : 0;
  b.vehicleRoll = b.vehicle ? r.f32() : 0;
  b.steering = b.vehicle ? r.f32() : 0;
  b.wheelAngle = b.vehicle ? r.f32() : 0;
  b.fuel = b.vehicle ? r.f32() : 0;
  b.vehicleYawRate = b.vehicle ? r.f32() : 0;
  b.vehiclePitchRate = b.vehicle ? r.f32() : 0;
  b.vehicleRollRate = b.vehicle ? r.f32() : 0;
  b.vehicleGroundPitch = b.vehicle ? r.f32() : 0;
  b.vehicleGroundRoll = b.vehicle ? r.f32() : 0;
  b.vehicleRideOffset = b.vehicle ? r.f32() : 0;
  b.vehicleRideVelocity = b.vehicle ? r.f32() : 0;
  b.vehicleGear = b.vehicle ? r.u8() - 1 : 0;
  b.vehicleRpm = b.vehicle ? r.f32() : 0;
  b.vehicleShiftTime = b.vehicle ? r.f32() : 0;
  b.vehiclePayloadMass = b.vehicle ? r.f32() : 0;
  const engine = b.vehicle && r.bool();
  b.vehicleEngineCondition = engine ? r.f32() : 1;
  b.vehicleEngineOn = engine && r.bool();
  b.vehicleQx = engine ? r.f32() : 0;
  b.vehicleQy = engine ? r.f32() : 0;
  b.vehicleQz = engine ? r.f32() : 0;
  b.vehicleQw = engine ? r.f32() : 1;
  const rotor = b.vehicle && r.bool();
  b.vehicleRotorRpm = rotor ? r.f32() : 0;
  b.vehicleRotorPhase = rotor ? r.f32() : 0;
  b.vehicleRotorCondition = rotor ? r.f32() : 1;
  b.vehicleCollective = rotor ? r.f32() : 0;
  const marine = b.vehicle && r.bool();
  b.vehicleHullCondition = marine ? r.f32() : 1;
  b.vehicleFlooding = marine ? r.f32() : 0;
  const thrust = b.vehicle && r.bool();
  b.vehicleThrust = thrust ? r.u32() : 0;
  b.vehicleThrustCool = thrust ? r.u32() : 0;
  if (b.vehicle && r.bool()) readSkate(r, b.skate ??= new SkateState());
  else b.skate = null;
  b.seat = r.bool() ? r.varint() + 1 : 0;
  b.seatSlot = b.seat !== 0 ? r.u8() : 0;
  b.seatGen = b.seat !== 0 ? r.bits(12) : 0;
}


/** New kinds go last: HELLO, WELCOME and REJECT then keep their numbers, and a page of another version still reads its refusal. */
const clientKind = counter();
export const C_HELLO = clientKind();
export const C_INPUT = clientKind();
export const C_COMMAND = clientKind();

const serverKind = counter();
export const S_WELCOME = serverKind();
export const S_SNAPSHOT = serverKind();
export const S_CHUNK = serverKind();
export const S_CHUNK_DROP = serverKind();
export const S_REJECT = serverKind();
export const S_RESULT = serverKind();
export const S_TEXT = serverKind();
export const S_OWN = serverKind();
export const S_NODES = serverKind();
/** A slot's state in NODES: it stands again, its short stump is left, nothing is left, or it is a tree cut on a word. */
export const TOLD_STANDS = 0, TOLD_STUMP = 1, TOLD_CRUSHED = 2, TOLD_CUT = 3;
/** Set in NODES' count where the message holds only the slots that changed. */
export const NODES_CHANGES = 0x8000;
export const S_EVENT = serverKind();
/**
 * One chunk's structures as the map shows them (shared/world/tactical.ts). Reliable. chunk u16, level 2 bits (cells of 4, 8, 16
 * or 32 m), team count 3 bits, a varint per team, then runs until the chunk's cells are covered, row by row: length-1 (8 bits,
 * less 2 for each level), filled 1 bit, and if filled: palette colour u8, height band 3 bits, owner 3 bits (an index into the
 * teams, or 7 for a team not among them).
 */
export const S_TACTICAL = serverKind();
/**
 * Tribe mates and tames anywhere on the map, once a second. Unreliable. The receiver's own place in the list u8 (255 for none),
 * the map zoom the server holds for it 2 bits, the players rule 2 bits (off, view, all), count u8, then per mark: kind 3 bits
 * (mate, tame, other), x and z as 14-bit shares of the map, heading 5 bits.
 */
export const S_MARKS = serverKind();
/**
 * Every tribe's structures beyond the view, to draw on the horizon (shared/world/tactical.ts). Reliable. chunk u16, 1 bit
 * set where the map's own pieces are left out (to a session that holds the map's statics and draws those itself), then runs
 * until its 256 cells of 4 m are covered, row by row: length-1 u8, filled 1 bit, and if filled: palette colour u8, top u8
 * (above the ground at the cell's middle to 634 m, tactical.ts farTopByte). No owner or team. A chunk is sent
 * whole, and an emptied one is sent empty. Protocol 9.
 */
export const S_FAR = serverKind();
/**
 * Protocol 14. The survivor has left for another server of the cluster: the travel ticket (TICKET_BYTES) and the destination's
 * world id u16. The page takes the ticket to the destination, whose HELLO carries it, and the server closes this connection.
 */
export const S_TRAVEL = serverKind();
/**
 * Protocol 23. Where statics that move when used stand (StructureDef.motion), every one in as many messages as they take after
 * a welcome, and each again as it is thrown (24): count u8, then per static ref u32, where it left from and goes to u16 (the top bit set when it goes to
 * its second state, the rest the progress it left from in 1/32,767), and the tick it left u32. Its kind and place are the
 * client's map's (shared/sim/motion.ts).
 */
export const S_MOTION = serverKind();
/** Protocol 25. Sparse, generation-qualified corpse motion checkpoint; shared/net/corpse.ts defines its bounded payload. */
export const S_CORPSE = serverKind();
/**
 * Protocol 41. The supply drops that are live on the map, whole, to every session after its welcome and again whenever
 * one is called, lands, is first opened or goes: what each tier and class among them shows, then a row a drop
 * (shared/sim/supply.ts writeSupply). A session works out where each is from its ticks, so nothing more is sent as it flies.
 */
export const S_SUPPLY = serverKind();
/**
 * The server's settings changed its content while it runs: the tuned content's hash u32 and the tuning as a string, as the
 * welcome carries them. A session derives the content again and leaves if its hash is another (shared/content/tuning.ts).
 */
export const S_TUNING = serverKind();
/**
 * The server is stopping, for an update or a restart: seconds until it does, u16. RESTART_GO is "go now": the page
 * leaves for its waiting page while the server still answers. RESTART_OFF takes a stop that was said back.
 */
export const S_RESTART = serverKind();
export const RESTART_GO = 0;
export const RESTART_OFF = 0xffff;
/** The longest a stop may be said ahead, in seconds: a day. */
export const RESTART_MOST = 86400;
export const S_AIR_SUPPORT = serverKind();
/**
 * Which of the map's own pieces no longer stand in one chunk, to a session that holds the map's statics, within GoneRadius
 * and what it asked (shared/world/gone.ts). Reliable. chunk u16, the list's version varint, then 1 bit for its form. Runs
 * (0): count varint, then per run the slots it starts past the last run's end varint, 1 bit for more than one slot, and if so
 * its length less 2 varint. Bits (1): count varint, then a bit a slot from slot 0, set for one gone. A list with no slot
 * says every piece of the chunk stands again.
 */
export const S_GONE = serverKind();

/**
 * The answer to a CMD_PLACE that was judged, sent just before its S_RESULT (shared/net/placed.ts). Reliable. The command's
 * sequence u16; pieces placed, 6 bits, then per piece 1 bit for "the chunk of the piece before" or else its chunk u16, and its
 * slot u16; then 1 bit for "stopped", and if so the RESULT_ code u8 and a detail u8 (PLACED_): nothing, the structure in
 * the way (ref u32), the body in the way (entity index varint), or two varints for a count and cap or a distance and bound.
 * Distances are metres to another tribe and millimetres from a platform. The small count adds its radius in centimetres (varint). Last, 1 bit for a plan's fill, and if set the place in the plan's
 * order to go on from and the pieces passed over as blocked, two varints.
 */
export const S_PLACED = serverKind();
const placedDetail = counter(0);
export const PLACED_NONE = placedDetail();
export const PLACED_STRUCTURE = placedDetail();
export const PLACED_ENTITY = placedDetail();
export const PLACED_COUNTS = placedDetail();
export const PLACED_METRES = placedDetail();
export const PLACED_SMALL = placedDetail();
export const PLACED_CHUNK = placedDetail();
export const PLACED_SLOTS = placedDetail();
export const PLACED_PLATFORMS = placedDetail();
export const PLACED_PLATFORM_PIECES = placedDetail();
export const PLACED_PLATFORM_REACH = placedDetail();
export const PLACED_PLATFORM_DEFENCE = placedDetail();
export const PLACED_PLATFORM_GATES = placedDetail();
export const PLACED_PLATFORM_STOREY = placedDetail();
export const PLACED_PLATFORM_BOUNDS = placedDetail();
/**
 * A plan, to a member of the tribe it belongs to who is near it (shared/net/plan.ts, server/plans.ts). Reliable, and
 * counted in the chunk window. The plan's id varint, then 1 bit: set for the whole record (shared/world/plan.ts
 * writePlan), clear for its filled bits alone, as a blob.
 */
export const S_PLAN = serverKind();
/** A plan the session was told of is gone, or no longer its to see: the plan's id varint. Reliable. */
export const S_PLAN_GONE = serverKind();
/** What became of a CMD_PLAN_COMMIT (shared/net/plan.ts PlanReport). Reliable. */
export const S_PLAN_REPORT = serverKind();
/**
 * A chat line as runs of text (shared/net/chat.ts). Reliable. channel u8, count of runs 4 bits (1 to 8), then per run: 1 bit
 * for an ink, and if set its colour 24 bits (0xRRGGBB), then its text string. The runs' text takes at most
 * MAX_SERVER_TEXT_BYTES. A run with no ink is in its channel's colour. Then 1 bit for a speaker, and if set the handle u32
 * of the body that said a local line aloud, for its bubble. Notices and other plain lines stay on S_TEXT.
 */
export const S_CHAT = serverKind();
/**
 * A secret for this session's eyes alone, such as the staff password its survivor just claimed (claimpassword). Reliable.
 * The text string, at most MAX_SECRET_BYTES. The client shows it once and keeps it out of its log of text.
 */
export const S_SECRET = serverKind();
/**
 * The map events, whole, to every session: a blob of at most MAPEVENT_BYTES holding the feed (shared/mapevent/wire.ts
 * writeMapEvents). Sent when one is called, changes or ends, and to a session that joins; never per tick. Reliable.
 */
export const S_MAPEVENT = serverKind();
/** A teleport's begin, lock, go or cancel, to sessions that see either pad (server/api/teleport.ts). Reliable. */
export const S_TELEPORT = serverKind();
/** Field rows changed since the session was told, and its pass bits when they change (server/api/fields.ts). Reliable. */
export const S_FIELDS = serverKind();
/** Mount rows changed since the session was told: ref, state, target and the tick it began (server/api/mounts.ts). Reliable. */
export const S_MOUNTS = serverKind();
/** Rows of a base's room come into a session's sight, owed it until then (server/sight-feed.ts): S_CHUNK's form, at the version it holds. Reliable. */
export const S_CHUNK_SEEN = serverKind();
/** A complete set of distant road lights at a world tick (shared/net/road-lights.ts). Unreliable. */
export const S_ROAD_LIGHTS = serverKind();
/** The ion cannon's warning, strike, calling off, and its answer to the asker (shared/net/ion.ts). Reliable. */
export const S_ION = serverKind();
/** Known rows that left sight. Reliable. Chunk, count and that many slot numbers, all u16. */
export const S_CHUNK_HIDDEN = serverKind();
/** A rigid base pose carries its frame ID, lattice coordinates, yaw and mount binding. */
export const S_FRAME_POSE = serverKind();

export const REJECT_VERSION = 1;
export const REJECT_CONTENT = 2;
export const REJECT_FULL = 3;
export const REJECT_MALFORMED = 4;
export const REJECT_NAME = 5;
/** Wrong device key for the name, spectating not allowed, or too many password attempts. */
export const REJECT_DENIED = 6;
export const REJECT_KICKED = 7;
export const REJECT_PASSWORD = 8;
/**
 * Protocol 14. A travel ticket, or a survivor that is away on another server, was turned away. A string says why: the ticket
 * was used, has expired, is for another name, or its survivor went back; this server will not take the survivor; or it is away.
 */
export const REJECT_TRAVEL = 9;
/** The server's sign-in method does not let this browser in: it has not signed in, or may no longer join. */
export const REJECT_SIGNIN = 10;
export const MAX_PASSWORD_BYTES = 64;
export const MAX_TUNING_BYTES = 1 << 20;

const helloFlag = flags();
export const HELLO_SPECTATE = helloFlag();
/** A look follows the key. A new survivor gets it at once and skips the creator. */
export const HELLO_LOOK = helloFlag();
/** Protocol 14. A travel ticket follows the look: the survivor arrives from another server of the cluster (S_TRAVEL). */
export const HELLO_TICKET = helloFlag();
/** Protocol 21. The client holds the map's statics (shared/world/mapfile.ts) and takes a chunk's from them, all but the slots CHUNK sends. */
export const HELLO_STATICS = helloFlag();
/** Explicit title actions distinguish making a new survivor from resuming an existing one. */
export const HELLO_NEW = helloFlag();
export const HELLO_RESUME = helloFlag();
export const KEY_BYTES = 16;
/** A transfer's id (16 bytes), then the secret that lets one browser take it (16 bytes). */
export const TICKET_BYTES = 32;

export const SESSION_ALIVE = 0;
export const SESSION_DEAD = 1;
export const SESSION_SPECTATING = 2;
/** A new survivor with no look yet. It has no body until it sends a look with CMD_CREATE. */
export const SESSION_CREATING = 3;

const command = counter();
export const CMD_TEXT = command();
/**
 * From box 1 bit, slot varint, to box 1 bit, slot varint (MOVE_AUTO: onto matching stacks of the bag, then its first empty
 * slots), count u16 (0 = the whole stack), expected item u16.
 */
export const CMD_MOVE = command();
/** CMD_MOVE's slot for wherever the stack fits. */
export const MOVE_AUTO = 0x3fff;
/** Eats or uses the item in an own slot: slot varint, expected item u16. */
export const CMD_USE = command();

/** Closes the open container. No arguments. */
export const CMD_CLOSE = command();
/** Index u8 into the places OWN_RESPAWN listed, then that list's number u8. A place from a list since replaced is STALE. */
export const CMD_RESPAWN = command();

/** Stat u8. It gets one level-up point. */
export const CMD_SPEND = command();
/** Engram content index u16. */
export const CMD_LEARN = command();
/**
 * Recipe content index u16, count u8: 1 to 100 queues that many in the hands, joined to the last job if it makes the same;
 * 0 takes back the units of it queued in the hands and not yet begun.
 */
export const CMD_CRAFT = command();

/** A look, 72 bytes (shared/anim/look.ts). Accepted only in SESSION_CREATING. */
export const CMD_CREATE = command();

/** Hotbar slot u8, 0 to 9, or 255 to put away the held item. */
export const CMD_SELECT = command();
/** Weapon slot varint, ammunition item u16. The weapon then takes that ammunition, and rounds of another kind in it go back to the bag. */
export const CMD_LOAD = command();
/** Weapon slot varint, attachment slot varint, both own slots. */
export const CMD_ATTACH = command();
/** DETACH, UNLOAD and REPAIR each take an own slot varint. A repair costs a share of the item's ingredients. */
export const CMD_DETACH = command();
export const CMD_UNLOAD = command();
export const CMD_REPAIR = command();
/** Slot varint, count u16 (0 = the whole stack), expected item u16. */
export const CMD_DROP = command();
/** The player's chat channel takes three bits, followed by the text string. */
export const CMD_CHAT = command();
/**
 * Places a building piece (shared/net/place.ts): form index u8, the item u16 that places it (0 for the one in hand; one is
 * taken from the held slot if it holds that item, else from the bag, else from the hotbar), then a mode, 3 bits. 0 joins a
 * base: its frame's gid varint and the key's two words u32 each, the turn in the second; then 1 bit for a row, and if set
 * the direction each piece is a whole side on from the last, 4 bits, and the count less one, 5 bits. 1 is open ground,
 * for a base's first piece or a thing: x and z (s32 lattice units), yaw u16 and lift (s8 steps). 2 is a thing on a floor:
 * the floor's ref u32, x and z (s32 lattice units) and yaw u16. 3 fills a plan (server/plans.ts): the plan's id varint,
 * then 1 bit: set for one piece, by its place in the plan varint, clear for the next pieces the builder carries, from a
 * place in the plan's order varint, as many as a count less one, 5 bits. 4 mounts a fixture on a wall, with its ref u32
 * and the aim point x, z, y (s32 lattice units). The server works the position and every check out again itself.
 */
export const CMD_PLACE = command();
/**
 * Structure ref u32, then a STRUCT_ action u8 (shared/world/upkeep.ts). STRUCT_PIN and STRUCT_USE add a PIN u16: 0 to 9999, or
 * 0xffff for none. STRUCT_NAME adds a name string. STRUCT_DEVICE adds an action u8, an argument svarint and a string of
 * DEVICE_TEXT_BYTES at most.
 */
export const CMD_STRUCT = command();
/**
 * Orders a tribe creature: entity index u32 or ORDER_ALL, then order u8. The order is an ORDER_ value, ORDER_STANCE plus a
 * stance (passive, neutral, aggressive), ORDER_YOURS, or ORDER_LEVEL plus a stat to spend one of its unspent levels on.
 */
export const CMD_ORDER = command();
export const ORDER_STAY = 0;
export const ORDER_FOLLOW = 1;
export const ORDER_STANCE = 2;
/** The saddle goes into the creature's inventory. */
export const ORDER_UNSADDLE = 5;
/** Allow or forbid mating. A creature mates only with one of its species and tribe that is also allowed. */
export const ORDER_MATE = 6;
export const ORDER_UNMATE = 7;
/** Protocol 11. It wanders about where it is, as a wild one does. */
export const ORDER_WANDER = 8;
/** Protocol 11. Followed by the target's entity index u32: it goes for that body. A whistle may give it. */
export const ORDER_ATTACK = 9;
/** Protocol 11. Its stance becomes attacking your target (ARK's "Attack My Target" whistle): neutral, and it goes for what its tribe hurts. */
export const ORDER_YOURS = 10;
/** Followed by a pin's id varint, 0 for where the orderer looks, which the server finds: it walks there and stays (server/courses.ts). */
export const ORDER_MOVE = 12;
/**
 * Followed by a bit, set to walk back the way it came and clear to go round, the count of pins less one in 3 bits, and each
 * pin's id varint: it walks the team's pins in that order until another order.
 */
export const ORDER_PATROL = 13;
export const ORDER_RETRACT = 14;
export const ORDER_EMERGE = 15;
export const ORDER_LEVEL = 16;
export const ORDER_SEED = 32;
/** Every tribe creature within WHISTLE_RANGE. It cannot take ORDER_UNSADDLE, ORDER_MATE, ORDER_UNMATE, ORDER_WANDER or ORDER_LEVEL. */
export const ORDER_ALL = 0xffffffff;
/** Metres. */
export const WHISTLE_RANGE = 40;
/** Names a tribe creature: entity handle u32, then a string of at most 24 bytes. */
export const CMD_NAME = command();
/** Feeds the creature whose inventory is open from that inventory: slot varint, expected item u16. */
export const CMD_FEED = command();
/** Opens a tribe creature's inventory: entity index u32. The use button rides a saddled creature, so this command reaches its inventory. */
export const CMD_OPEN = command();
/**
 * The most entities the client wants to be shown u16, and its snapshot byte budget u16. The server holds both to its own
 * limits and lets them change once a second. A client that never asks is shown VIEW_DEFAULT entities in the server's own budget.
 */
export const CMD_VIEW = command();
/** The finest map zoom the client is showing, 2 bits. Structure cells are sent at the size that suits it (S_TACTICAL). */
export const CMD_MAP_ZOOM = command();
/**
 * Metres u16: how far off the client wants far cells (S_FAR), then metres u16: how far off it wants the lists of its map's
 * pieces gone (S_GONE). The server holds them to FarRadius and GoneRadius and reads them once a second. 0, or never asking, is none.
 */
export const CMD_FAR = command();
/**
 * Protocol 11. A creature in a survivor's arms: a CARRY_ action u8, and for CARRY_PICK_UP the creature's entity index u32.
 * Dropping and throwing name nothing: the throw goes where the body looks.
 */
export const CMD_CARRY = command();
export const CARRY_PICK_UP = 0;
export const CARRY_DROP = 1;
export const CARRY_THROW = 2;
/**
 * CMD_CARRY: grabs a thing too heavy to carry (ItemDef.heavy) to drag it, named by its entity index u32: by the hand, or
 * by the mouth of the creature the session rides. The use key does the same on what it looks at. CARRY_LET_GO lets go.
 */
export const CARRY_DRAG = 5;
export const CARRY_LET_GO = 6;
/** Takes into the bag what lies in the world at an entity index u32: an egg, or a bag of one stack. */
export const CMD_TAKE = command();
/**
 * Protocol 12. Crafting at a station: item u16, count u8. Queued on the station the session has open, made from what lies in
 * it and put there; the session's survivor must know the engram, and gets the experience. Refused for an item made
 * elsewhere, and with no station open.
 */
export const CMD_CRAFT_AT = command();
/**
 * Protocol 12. Crafting from a blueprint: box 1 bit (BOX_), slot varint, count u8. The blueprint lies in the inventory the
 * item is made from: the session's own (BOX_SELF) for an item made in the hands, the station it has open (BOX_OPEN) for one
 * made at a station, where the job is queued as CMD_CRAFT_AT's is. No engram is needed; the ingredients are the blueprint's
 * quality's, and what is made is of its quality or above. Refused for a slot that holds no blueprint and for the wrong
 * station (INVALID), and without the ingredients (SHORT).
 */
export const CMD_CRAFT_BLUEPRINT = command();
/**
 * Protocol 14. The survivor leaves for another server of the cluster: its world id u16. Refused (DENIED, with a notice that
 * says why) where it may not go; on success the answer is S_TRAVEL, once its leaving is saved.
 */
export const CMD_TRAVEL = command();
/** Vehicle service: action u8 then generation-qualified target u32 (refuel adds count u8, 0 fills).
 * Deploy instead sends own inventory slot u8, x/y/z f32 and yaw u16. */
export const CMD_VEHICLE = command();
/**
 * Protocol 22. The client holds the map's statics now, as a browser does once the end of the map file has come, though its
 * hello did not say HELLO_STATICS. The answer, OK, is the place in the reliable stream from which chunks are sent as to a
 * client whose hello did; INVALID where the world has no map file.
 */
export const CMD_STATICS = command();
/** Refresh up to eight currently visible corpse checkpoints: count u8, then generation-qualified entity handles u32. */
export const CMD_CORPSE = command();
/**
 * Protocol 34. An admin turns the time of day on the Creative screen's sundial: the hour u16, in two-second steps from
 * midnight below CLOCK_SHARES (shared/sim/clock.ts), then 1 bit set on the turn's last message. DENIED without the admin
 * role or while the server does not show creative mode (RULE_CREATIVE). A turn is journalled once, as `settime` at the
 * hour it ended on.
 */
export const CMD_CLOCK = command();
/**
 * Protocol 37. A survivor's emote (shared/anim/emotes.ts, server/emote.ts): the op 2 bits (0 play, 1 stop, 2 join), the
 * emote's number u16, and the entity it is aimed at plus one as a varint (0 for none). Playing a pair's emote at someone
 * invites them; their playing its other side back at the one who asked begins it. Joining a dance plays it in step with
 * the one joined. BUSY within a third of a second of the last, DENIED while the body cannot (moving, swimming, riding,
 * carrying, acting), FAR beyond reach of the one aimed at.
 */
export const CMD_EMOTE = command();
/**
 * Looking through a sight (D1079): how many times it magnifies, in sixteenths u16 (0 or 16 and under for none), how far
 * off, in metres, what the middle of the view is on u16 (0 for nothing found), and the zero dialled, metres u16 (0 for
 * none, D1083), which lifts a flying round to cross the look there. The server holds the zoom to what the
 * survivor holds or wears that magnifies, and while it lasts adds the chunks along the survivor's look to its view and
 * wakes the creatures round what it is on. A session sends it as its zoom changes and once a second while it looks;
 * GAZE_TICKS after the last, the cone is gone.
 */
export const CMD_GAZE = command();
export const GAZE_TICKS = 90;
/** Metres a gaze's cone reaches for each time its sight magnifies, and at most: the map's width. */
export const GAZE_REACH = 200;
export const GAZE_FARTHEST = 8000;
/**
 * Marks for the tribe the creature the session looks at through a glass or a visor (D1082), its entity index u32 and
 * generation u16: it must be in the session's view or its cone, or within DRONE_LOOK of a drone it flies, alive, and no
 * survivor. Its tribe's marks hold it as
 * MARK_SPOT where it is for SPOT_TICKS, SPOTS_MOST a tribe, the oldest let go first. A survivor with no tribe is denied.
 */
export const CMD_MARK = command();
/**
 * Throws one of the held thing along the session's look (server/loose.ts): it flies as a loose body, strikes the first
 * body it meets while fast, and comes to rest as a bag of one stack, which CMD_TAKE takes up. No arguments.
 */
export const CMD_THROW = command();
export const CMD_AIR_SUPPORT = command();
/**
 * The chunks a client kept when told to drop them and is near again: a count u8, HAVE_MOST at most, then chunk u16 and
 * the version u32 it holds of each. Sent before the answer: a drop for each the server will send whole. Sent after it:
 * for each of the rest, the rows changed since that version, a header alone where none did.
 */
export const CMD_HAVE = command();
export const HAVE_MOST = 16;
/**
 * A part of a blueprint to set down as a plan (shared/net/plan.ts): the whole's bytes varint, this part's offset varint,
 * and its bytes as a blob, PLAN_PART_BYTES at most and every part but the last exactly that. Parts may come in any order.
 */
export const CMD_PLAN_PART = command();
/** Sets the uploaded blueprint down as a plan, or asks only what the limits are (shared/net/plan.ts PlanCommit). S_PLAN_REPORT answers. */
export const CMD_PLAN_COMMIT = command();
/** Takes a plan of the survivor's tribe away: its id varint. */
export const CMD_PLAN_CANCEL = command();
/** Chunks the client read without the map's slots and now holds them for: a count u8, HAVE_MOST at most, then chunk u16 of each. Each is sent again whole. */
export const CMD_CHUNK_AGAIN = command();
/**
 * Uses scissors or a hair dye from an own slot on a survivor's hair (server/people/look.ts): slot varint, expected item u16,
 * the survivor's handle u32 (0 for one's own), the part u8 (0 hair, 1 beard; for a dye 0 the hair's colour, 1 its second)
 * and, for scissors, the stage to cut to u8 (shared/people/hair.ts HAIR_STAGES).
 */
export const CMD_GROOM = command();
/** Ends a remake the server offered (OWN_REMAKE): made 1 bit, then for one made its look, LOOK_BYTES. */
export const CMD_REMAKE = command();
/**
 * A pin on the map for the survivor's team (server/pins.ts): op 2 bits (PIN_), then for PIN_ADD the place x f32, z f32, and
 * for both adds a kind 3 bits (shared/world/course.ts WAYPOINT_KINDS), shared with the tribe 1 bit and a label string; for
 * PIN_REMOVE the pin's id varint. PIN_LOOK carries no place: the server finds it along the survivor's own look. PIN_EDIT is
 * the pin's id varint and then PIN_ADD's fields, which replace its own.
 */
export const CMD_PIN = command();
export const PIN_ADD = 0, PIN_LOOK = 1, PIN_REMOVE = 2, PIN_EDIT = 3;
/** Bytes of a pin's label as kept and sent: the server cuts a longer one at a whole character. */
export const PIN_LABEL_BYTES = 24;
/** An answer in the talk the session has open (server/cast/talk.ts): the panel's serial varint, the answer's index u8 (TALK_BYE ends it). */
export const CMD_TALK = command();
export const TALK_BYE = 255;
/** Bytes of a talk's line and of an answer's label as sent. */
export const TALK_LINE_BYTES = 240, TALK_LABEL_BYTES = 96;
/** The aimed piece's kind u16, middle in lattice units (3 x i32) and frame varint. OWN_STRUCTURES carries the answer. */
export const CMD_BUILD_PREVIEW = command();
/** Optional sports aim target handle, zero clears it. */
export const CMD_SPORT_AIM = command();
/** Personal dog whistle. It carries a DOG_ action byte. */
export const CMD_COMPANION = command();
/**
 * Where the sky eye of one seated at a desk looks (server/sky-eye.ts): x f32, z f32 and the picture's height on the ground
 * in metres u16; 0 for the height closes it. OWN_EYE carries the eye as the server holds it.
 */
export const CMD_EYE = command();
/** A creature search from a linked uplink, the tribe's tame list, or a spot on what a search found: an op and its fields (shared/net/found.ts). */
export const CMD_SEARCH = command();
/** An ion strike from a linked uplink (shared/net/ion.ts): the dish's id uint53, 0 for the nearest serving the desk, then the place x f32, z f32. */
export const CMD_ION = command();
/** The throw of the full soul ball in hand (server/play.ts): u8, PLAY_LOOSE or PLAY_PLAY. OWN_PLAY says when play is on. */
export const CMD_PLAY = command();
export const PLAY_LOOSE = 0;
export const PLAY_PLAY = 1;
/** A tribe action uses a TRIBE_ op byte. KICK carries the roster varint and member index u8. */
export const CMD_TRIBE = command();
export const TRIBE_FOUND = 0, TRIBE_INVITE = 1, TRIBE_ACCEPT = 2, TRIBE_DECLINE = 3, TRIBE_LEAVE = 4, TRIBE_KICK = 5, TRIBE_RENAME = 6, TRIBE_LOG = 7, TRIBE_DISCORD = 8, TRIBE_DISCORD_TEST = 9, TRIBE_ALLY_PROPOSE = 10, TRIBE_ALLY_ACCEPT = 11, TRIBE_ALLY_DECLINE = 12, TRIBE_ALLY_LEAVE = 13;
/** The open tame's saddle: box 1 bit, slot varint, item u16. An item fits that saddle from that slot; 0 takes the saddle off into that box, at that slot or with MOVE_AUTO anywhere. */
export const CMD_SADDLE = command();
/** The shop's screen: an op 3 bits and its fields (shared/net/shop.ts). */
export const CMD_SHOP = command();
/** Chunks from its own within which a client says what it kept: the server's structRadius and the one more it lets go at. */
export const HAVE_REACH = 4;
export const SPOT_TICKS = 1800;
export const SPOTS_MOST = 8;
/** Metres a flown drone's camera looks along its middle: what its operator is told of, and may mark (CMD_MARK). */
export const DRONE_LOOK = 400;
export const VEHICLE_INSPECT = 0;
export const VEHICLE_REFUEL = 1;
export const VEHICLE_REPAIR = 2;
export const VEHICLE_DEPLOY = 3;
/** A nearby survivor pushes an unoccupied stopped car locally, or a stopped boat toward deeper water. */
export const VEHICLE_RECOVER = 4;
/** Manually right a stopped, unoccupied rolled car through a clear local path. */
export const VEHICLE_FLIP = 5;
/** Pull a stopped unoccupied car toward the nearby survivor. */
export const VEHICLE_PULL = 6;
/** Cycle the warning lights of the currently driven patrol vehicle. Followed by its handle. */
export const VEHICLE_LIGHTS = 7;
/**
 * Protocol 44. Swing the door of the seat the session sits in open, or shut again, followed by the vehicle's handle. Held
 * open on a car going 3 m/s or more, it strikes whoever stands where it swings (server/urban.ts doorStrikes).
 */
export const VEHICLE_DOOR = 8;
/** Pick up the board looked at, followed by its handle; or the one ridden, if it is slow enough to step off. */
export const VEHICLE_PACK = 9;
/** Set the board kit in a slot down at the session's feet and ride it, followed by the slot (u8) and the yaw (u16). */
export const VEHICLE_RIDE = 10;
/** Sound the horn of the car or boat the session drives, followed by its handle: others near are told by EVENT_HORN. */
export const VEHICLE_HORN = 11;

/** The only boxes a slot command can address. No ids travel. */
export const BOX_SELF = 0;
/** The container the session has open, if any. */
export const BOX_OPEN = 1;

export const RESULT_OK = 0;
/** Too many commands in flight. Try again. */
export const RESULT_BUSY = 1;
export const RESULT_INVALID = 2;
export const RESULT_DENIED = 3;
/** The slot does not hold the item the client expected. */
export const RESULT_STALE = 4;
export const RESULT_FULL = 5;
export const RESULT_FAR = 6;
/** Not enough points, level or ingredients. */
export const RESULT_SHORT = 7;
/**
 * Placement refusals. TOO_HIGH is a foundation too far above the ground, ENEMY_NEAR is too close to another tribe's foundation
 * or pillar, and NO_SNAP is no such place to join.
 */
export const RESULT_OBSTRUCTED = 16;
export const RESULT_TOO_HIGH = 17;
export const RESULT_NO_SUPPORT = 18;
export const RESULT_ENEMY_NEAR = 19;
export const RESULT_NOT_YOURS = 20;
export const RESULT_NO_SNAP = 21;
/** A pickup or repair refused. DAMAGED means the structure has been harmed, and WAIT means it is too soon or too late. */
export const RESULT_DAMAGED = 22;
export const RESULT_WAIT = 23;
/** LOCKED means no PIN opens it, PIN means it wants its PIN, and NOT_EMPTY means it must be empty before pickup. */
export const RESULT_LOCKED = 24;
export const RESULT_PIN = 25;
export const RESULT_NOT_EMPTY = 26;
/** A placement refused because as many pieces stand around the place as the server allows. */
export const RESULT_LIMIT = 27;
/** A placement refused because a living body stands in the piece's place. OBSTRUCTED is something built in the way. */
export const RESULT_BODY = 28;
/** A placement refused because the ground is in the way: a foundation's top would lie too far under it. */
export const RESULT_TERRAIN = 29;
/** A placement refused because its session has set down as many pieces this second as it may. */
export const RESULT_RATE = 30;
/** A thing that holds loot was searched already and has nothing left to take. */
export const RESULT_SEARCHED = 31;
export const RESULT_COOLDOWN = 32;
/** A thing too heavy to carry is never taken into an inventory, a box or a trade: it is dragged. */
export const RESULT_HEAVY = 33;

const ownKind = counter();
export const OWN_SESSION = ownKind();
/** base tick u32, then for health, food, water, oxygen: value uint53, rate svarint, max uint53 (millionths of a point). */
export const OWN_VITALS = ownKind();
/**
 * box 1 bit, capacity varint, bag size varint, full 1 bit (forget every slot first), count u16, then per slot: index varint,
 * item u16, and if the item is not 0: count u16, quality u8, flags u8 (SLOT_ bits, protocol 12), durability u16, spoil tick u32, and 1
 * bit for "it holds something", then if so: ammunition item u16, rounds u8, attachment item u16.
 */
export const OWN_SLOTS = ownKind();
/**
 * A slot's flags, protocol 12. The slot holds a blueprint of its item: one alone, at its quality, crafted from
 * (CMD_CRAFT_BLUEPRINT) and never spent. Stacks join only at the same quality and flags (shared/sim/items.ts FLAG_BLUEPRINT).
 */
export const SLOT_BLUEPRINT = 1;
/**
 * A slot's flags, protocol 13 (planning/reference/weapons-plan.md, M10): the weapon's attachment, a flashlight or a laser, is
 * switched on (shared/sim/items.ts FLAG_ON). Only the weapon in hand is ever on.
 */
export const SLOT_ON = 2;

/**
 * open 1 bit, and if open: capacity varint, name string, and since protocol 41 flags u8 (OPEN_ bits). Its slots follow as
 * OWN_SLOTS for the open box.
 */
export const OWN_OPEN = ownKind();
/** The open box is only taken from (a supply drop's capsule): the client offers no way to put a stack in. */
export const OPEN_TAKE_ONLY = 1;
/** The source record kind follows the flags so renamed boxes retain their identity. */
export const OPEN_SOURCE_KIND = 2;
/** A device's fixture ref (u32) follows the source kind so its inventory can open its controls. */
export const OPEN_DEVICE_REF = 4;
/** A tribe member can move ammunition from this turret's inventory. Its ref follows as a u32. */
export const OPEN_TURRET_REF = 8;
/**
 * Bytes of the open box's name: the server cuts a longer one at a whole character and the client reads no more. It is
 * a supply capsule's at its longest ("Ringed", a tier's and a class's name at SUPPLY_NAME_BYTES each, "drop").
 */
export const MAX_OPEN_NAME_BYTES = 208;
/** count u8, then per marker: kind u8, x f32, y f32, z f32, tick u32. Oldest first. */
export const OWN_MARKERS = ownKind();
/**
 * The places a survivor without a body may rise at, sent whenever they change while it chooses: why it chooses (CHOOSE_), the
 * list's number u8 (CMD_RESPAWN names it), count u8, then per place: the bed's structure kind u16 (0 for one of the map's spawn
 * points), name string, x f32, z f32, and the tick it is ready from u32 (0 for now).
 */
export const OWN_RESPAWN = ownKind();
/** Why a survivor has no body and chooses where to rise: it died, it arrived from another server, it travels from a bed. */
export const CHOOSE_DIED = 0;
export const CHOOSE_ARRIVED = 1;
export const CHOOSE_TRAVEL = 2;

/**
 * unspent engram points varint, learned engrams (count varint, content index u16 each), crafting jobs (count u8, then
 * recipe u16, units left u8, tick the current unit is done u32 each). Experience and level are OWN_XP's.
 */
export const OWN_PROGRESSION = ownKind();

/** LOOK_BYTES, then the hair clock: has one 1 bit, its start tick over HAIR_TICK svarint. Sent whenever either changes. */
export const OWN_LOOK = ownKind();

/** Hotbar slot u8, 255 for none, then the station of the radio in hand u8, 0 for none (shared/sound/radio.ts). */
export const OWN_HELD = ownKind();
/** count u8, then per buff: content index u16, end tick u32 (0 for no end). */
export const OWN_BUFFS = ownKind();
/**
 * The server rules a client acts on, which may change while it runs: flags u16 of RULE_ bits, then what an orb shows u8
 * (0 for its programme, else a scene's number and one) and its brightness u8 (shared/world/orb.ts ORB_GAIN_UNITS), then
 * the water's SplashSensitivity, SplashStrength and SplashMeshSize, each u16 in SPLASH_UNITS.
 */
export const OWN_RULES = ownKind();
/** A splash setting is sent in thousandths. */
export const SPLASH_UNITS = 1000;
const ruleFlag = flags();
export const RULE_DAMAGE_NUMBERS = ruleFlag();
export const RULE_GLOBAL_CHAT = ruleFlag();
export const RULE_HIT_MARKERS = ruleFlag();
export const RULE_THIRD_PERSON = ruleFlag();
export const RULE_CROSSHAIR = ruleFlag();
export const RULE_MAP_LOCATION = ruleFlag();
export const RULE_CORPSE_LOCATOR = ruleFlag();
/** Protocol 34. The server shows creative mode (bShowCreativeMode): the game's menu has a Creative entry. */
export const RULE_CREATIVE = ruleFlag();
/** Survivors pass through one another (SurvivorsBlock off, server/blocking.ts). */
export const RULE_SURVIVORS_PASS = ruleFlag();
/** Street things that hold loot are searched (StreetLootEnabled), and dead wrecks and hulls are (VehicleLootEnabled). */
export const RULE_SEARCH_STREET = ruleFlag();
export const RULE_SEARCH_WRECKS = ruleFlag();
export const RULE_PVE = ruleFlag();
/** The shop is open (ShopEnabled): the bag's screens offer the Shop. */
export const RULE_SHOP = ruleFlag();
/** Team varint and name string. A named tribe adds rank u8 and members (count u8, then name string, online bit, owner bit).
 * Cap, cluster count and roster number are varints. World names (count u8, strings) precede one world index u8 per member.
 * Alliances (count u8, at most 32) give id varint, name string, tribe count varint and tribe name strings.
 * Offers (count varint) give incoming bit, other team varint, other tribe name string, alliance id varint and name string.
 * A webhook bit precedes the inviting tribe name string (empty for none) and, if invited, the inviter name string. */
export const OWN_TRIBE = ownKind();
/** What the session needs to open the voice socket: speaker number u16, token (8 bytes), permissions u8 (bit 0: speak). */
export const OWN_VOICE = ownKind();
/**
 * The creature whose inventory the session has open: present 1 bit, then being tamed 1 bit, owned 1 bit, level u16, taming
 * progress and effectiveness and its torpor and food as shares of their maximum (thousandths, 10 bits each), entity index
 * u32, unspent levels u8, stance 2 bits, following 1 bit, wandering 1 bit, saddled 1 bit. Then breeding: its species breeds
 * 1 bit, may mate 1 bit, female 1 bit, growth stage 2 bits (baby, juvenile, adolescent, grown), maturity and its pair's
 * mating progress (thousandths, 10 bits each), and the seconds until a female may mate again (varint). Then its shell order
 * 2 bits (0 none, 1 open, 2 tucked), and its watch 2 bits (shared/sim/sentry.ts watchOf). Then its stats: experience f64, the next level's experience f64, level cap u16; per stat
 * in STAT_NAMES order wild, mutated and spent points (u8 each); current and maximum health, stamina, oxygen, food and torpor
 * (f32 each); load and carrying capacity in kilograms (f32 each); melee and speed (thousandths of the base, u16 each);
 * imprint u8 (percent); maternal and paternal mutations (u16 each); the mother's and the father's names (strings, empty
 * for one unnamed or gone); its saddle's item index u16 (0 for none) and the saddle's quality u8. Then imprinting: the
 * name of the survivor it is imprinted on (string, empty for none), what it wants u8 (a WANT_ of shared/sim/breeding.ts),
 * the item it wants u16 (0 for none), the tick that is due u32 (0 for none), imprinting being lost for want of it 1 bit,
 * and how far a walk has gone (thousandths, 10 bits).
 */
export const OWN_SUBJECT = ownKind();
/**
 * The creature the survivor looks at (server/overhead.ts): present 1 bit, then entity index u32, and each only where the viewer
 * is told it: health, food and torpor as shares (1 bit, then thousandths in 10 bits each), taming 1 bit then its progress and
 * effectiveness (10 bits each), its pair's mating progress (1 bit, 10 bits), its tribe's name (1 bit, string). Then its orders,
 * to its tribe (1 bit): its stance 2 bits, following, wandering and willing to mate 1 bit each, and its watch 2 bits. Then a young
 * one's care, to its tribe (1 bit): imprinting (thousandths, 10 bits), what it wants 2 bits (a WANT_ of
 * shared/sim/breeding.ts), and for a want, the item u16 (0 for none), the tick it is due u32, imprinting being lost for want
 * of it 1 bit, and how far a walk has gone (10 bits).
 */
export const OWN_OVERHEAD = ownKind();
/**
 * Protocol 12, laid out again in 17. The open station, sent when it changes: the station's kind u16 (0 when what is open is
 * no longer a station, and all that follows 0), its structure ref u32, the tick its fire is due to go out u32 (0 when it does
 * not burn), a count u8 of what its fire makes by itself and per lane: item u16, the tick its unit is done u32 (0 while it
 * waits); then a count u8 of jobs and per job: item u16, units left u8, done tick u32, and the ticks left of a unit paused for
 * want of fuel u32 (0 for one that is not).
 */
export const OWN_STATION = ownKind();
/**
 * Protocol 40. The tames kept in the soul balls of a box (server/balls.ts), sent in pages after the slots.
 * Box 1 bit, reset list 1 bit, count varint, then per ball slot varint, species content index u16, level u16, name
 * string (empty for one not named). A session is told only of balls in its own inventory and in the box it has open.
 */
export const OWN_KEPT = ownKind();
/**
 * Experience f64, level u16, unspent stat points u16, then the points spent in each stat in STAT_NAMES order (u8 each), and
 * melee, speed and crafting (thousandths of the base, u16 each). Sent at each gain and each point spent.
 */
export const OWN_XP = ownKind();
/** The builder's live limits and what stands at its last aim (shared/net/build-preview.ts). */
export const OWN_STRUCTURES = ownKind();
/** What the screens play (shared/video/screen.ts writeScreens): the manifest's id, then per screen show, flags, clip, start tick, next clip. */
export const OWN_SCREEN = ownKind();
/**
 * An armed vehicle's weapons, to its driver (server/vehicle-weapons.ts): armed 1 bit; then rounds u16 and their most u16,
 * missiles u8 and their most u8, the lock 2 bits (0 none, 1 seeking, 2 locked), its progress u8 (255ths), and what it is
 * on 2 bits: 1 an entity, its handle u32; 2 a craft in the sky; 0 nothing. For 1 and 2, its middle 3 x f32, and for 2
 * its name string.
 */
export const OWN_ARMS = ownKind();
/** What a seeker does to whatever its owner drives or sits in, u8: 0 nothing, 1 looked for, 2 locked, 3 a missile coming. */
export const OWN_WARNED = ownKind();
/** 1 u8 while the survivor may be made again in the creator (server/people/look.ts), else 0. */
export const OWN_REMAKE = ownKind();
/** The id of the cluster's people manifest string (shared/people/doc.ts peopleManifestPath), sent when it changes; "" for none. */
export const OWN_PEOPLE = ownKind();
/**
 * The pins of the survivor's team that it may see (server/pins.ts), sent whole when they or its team change: count u8, then
 * their authors' names (count u8, a string each), then per pin, oldest first: id varint, kind 3 bits, shared 1 bit, its
 * own 1 bit, author u8 (its place among the names), x f32, z f32, radius u16 (tenths of a metre), priority 3 bits, pull
 * 8 bits signed (127ths), the tick placed u32, expires 1 bit and if set the tick it goes u32, label string.
 */
export const OWN_PINS = ownKind();
/**
 * The talk with one of Cast's people the survivor has open, sent whole when it changes: serial varint (0 for none, and
 * nothing follows), the person's handle u32, its name string, its line string, count u8 (at most 4), and per answer its
 * label string and 1 bit for "cannot pay for it now".
 */
export const OWN_TALK = ownKind();
/** The survivor's effective load and carrying capacity in kilograms, both f32. */
export const OWN_WEIGHT = ownKind();
/** The device panel the survivor has open, sent whole on open and on each change, as one blob (shared/net/panel.ts): empty for none; 1 KB at most. */
export const OWN_PANEL = ownKind();
/** The open mount's magazine, state and settings, at most four times a second while its panel is open. */
export const OWN_MOUNT = ownKind();
/** Whether this survivor has a bonded pit bull, one bit. */
export const OWN_COMPANION = ownKind();
/** The tribe's uplinks and whether the survivor has signal (server/coverage.ts), sent whole when either changes. */
export const OWN_UPLINK = ownKind();
/** A creature search's state, its answer, or a page of the tame list (server/search.ts, shared/net/found.ts). */
export const OWN_FOUND = ownKind();
/** The survivor's sky eye (server/sky-eye.ts, shared/net/eye.ts), sent whole when it changes. */
export const OWN_EYE = ownKind();
/**
 * The tame the session plays through its soul ball (server/play.ts): on 1 bit, then its health, food and torpor as shares
 * of their maximum (thousandths, 10 bits each). Sent as play starts and ends, and as a share changes, five a second at most.
 */
export const OWN_PLAY = ownKind();
/** The watched tribe log gives its newest lines first (count u8, at most 40, then tick u32 and text string per line). */
export const OWN_TRIBE_LOG = ownKind();
/**
 * The creature the survivor rides (server/own.ts): on 1 bit, then its name string, level u16, and its experience's share of
 * its level, health, food and load as shares of their most (thousandths, 10 bits each). Twice a second at most, when one
 * changes; off once as the ride ends.
 */
export const OWN_RIDE = ownKind();
/** The shop's screen while it is watched: its head, a page of its rows, or its answer to a command (shared/net/shop.ts). */
export const OWN_SHOP = ownKind();
/**
 * Sir. EE as his own player is told of him (server/ee/ee.ts), whole on each change: out 1 bit, leading 1 bit, how his last
 * lead ended 2 bits (EE_END_), the kind of the job that runs or of the last one 4 bits (0 for none), what he is doing as
 * a string, and why a lead stopped as a string, "" once ten seconds old. Then what the job did and where his home box
 * stands (shared/net/ee.ts).
 */
export const OWN_EE = ownKind();
/** One bit while a lit generator is audible nearby, with no position or owner. */
export const OWN_TEK_HUM = ownKind();
/** A driven carrier is free, blocked ahead, blocked astern or parked. */
export const OWN_PLATFORM_BRAKE = ownKind();
/** Nearby Tek storage screens the survivor may read, by changed or withdrawn ref (shared/net/tek-storage.ts). */
export const OWN_TEK_STORAGE = ownKind();
/** How a lead ended: by the player's own doing, by arriving, or stopped for a reason. */
export const EE_END_OWN = 0, EE_END_ARRIVED = 1, EE_END_STOPPED = 2;
/** Bytes of what he is doing and of why he stopped, at the most. */
export const EE_DOING_BYTES = 160, EE_WHY_BYTES = 160;

export const MARKER_DEATH = 1;

/**
 * Kinds of S_EVENT, each after a u8 naming it.
 * HIT, to the attacker: position (3 x f32), zone 4 bits, damage u16, killed 1 bit, armor stopped some 1 bit.
 *   Zone NONE adds the struck structure kind u16 (its map kind for a city piece, 0 for a body). A structure adds one melee bit.
 * HURT, to the victim: damage u16, the side it came from (u8, 256ths of a turn, as a facing), zone 4 bits, and
 *   whether the side is shown 1 bit (0 for a silenced shot, whose side is then sent as 0: planning/reference/weapons-plan.md, M10).
 * DEATH, to the victim: the HURT fields, then killer name string, weapon content index u16 (0 for bare hands), distance u16 (tenths of a metre).
 * KILL, to the killer: victim name string, its level u16, experience gained u16 (tenths).
 */
const eventKind = counter();
export const EVENT_HIT = eventKind();
/** 24 characters of up to three bytes each. */
export const EVENT_NAME_BYTES = 72;
export const EVENT_HURT = eventKind();
export const EVENT_DEATH = eventKind();
export const EVENT_KILL = eventKind();
/**
 * SHOT, to other clients within hearing: a shot of many rays, a shotgun's pellets (W3 of planning/reference/weapons-plan.md).
 * Origin (3 x f32), ammunition content index u16, the aim's yaw and pitch in wire units and its cone in degrees (3 x f32),
 * rays u8, the seed the rays are cast from u32, silenced 1 bit (its weapon has a silencer, and no flash is drawn: M10),
 * then whether its shooter is named 1 bit and, if it is, the shooter's entity varint. A shot of one ray is a round of BOLTS.
 */
export const EVENT_SHOT = eventKind();
/**
 * BLAST, to clients nearby (shared/net/rockets.ts): where, the way out of what it went off on, its reach, the item that
 * blew, its round's number (0 for none) and what it met.
 */
export const EVENT_BLAST = eventKind();
/**
 * TAMED, to the new owner: entity handle u32, species content index u16, level u16, taming effectiveness u8 in percent (255
 * for one claimed as young, not tamed). The client then asks for a name.
 */
export const EVENT_TAMED = eventKind();
/**
 * Protocol 40. BALL, to clients nearby: a tame went into a soul ball (1 bit set) or came out of one, whether it came out ball sick (1
 * bit), the handle of the body that threw the ball (u32, 0 for none) and the tame's (u32), its kind (u16), and the place of
 * its feet (3 x f32). The client reads its radius and height from the kind. A refused click sends none.
 */
export const EVENT_BALL = eventKind();
/**
 * IMPACT, to clients within IMPACT_HEARD of a body a blow landed on, at most IMPACTS_PER_TICK a tick each:
 * the body's handle u32, the bone the blow's ray hit u8 (255 for none: a blast, a bite or a car), the way the blow went as a
 * facing u8 (256ths of a turn) and a pitch s8 (127ths of a quarter turn, up positive), how hard u8 (255 for IMPACT_FULL
 * damage or more), its kind 2 bits (IMPACT_) and a flesh-contact bit. Flesh adds 3 x s8 from the feet in eighths of a metre.
 * Every watcher's draw of that body snaps back from it
 * (client/core/render/impact-springs.ts); it changes nothing the server judges.
 */
export const EVENT_IMPACT = eventKind();
export const IMPACT_SHOT = 0;
export const IMPACT_MELEE = 1;
export const IMPACT_BLAST = 2;
export const IMPACT_VEHICLE = 3;
/** Damage of a blow that strikes as hard as any is drawn, metres an impact is told within, and impacts a client is told a tick. */
export const IMPACT_FULL = 40;
export const IMPACT_HEARD = 150;
export const IMPACTS_PER_TICK = 16;
/**
 * COLLAPSE, to clients within the reach of the lists of pieces gone (S_GONE): one break took more than COLLAPSE_PIECES of
 * the map's pieces from a chunk in a tick. The middle of what fell, x and z (2 x f32), its foot s16 in half metres, how
 * far across it stood u8 in metres, and how tall u8 in steps of 2 m. A client far off draws a column of dust there.
 */
export const EVENT_COLLAPSE = eventKind();
export const COLLAPSE_PIECES = 16;
/** GROAN, to clients within 150 m: a building of the map has lost what carried it and is about to come down. Where it gave (3 x f32). */
export const EVENT_GROAN = eventKind();
/**
 * BOLTS, to clients within hearing of a round's muzzle or sight of its way: the tick's rounds of one ray, in one message
 * (shared/net/bolts.ts): a count u8, then each round's start, way, ammunition, the ticks since it left and the entity
 * that fired it. A round whose ammunition has no speed, a bullet, says the metres to where it ended.
 */
export const EVENT_BOLTS = eventKind();
/** Metres on the ground within which a shot is heard: a client told of one from further, for its round's sake, plays no report. */
export const SHOT_HEARD = 260;
/**
 * ROCKET, to clients within hearing of a round that will go off where it ends, its shooter among them
 * (shared/net/rockets.ts): its start, way, ammunition, number and the ticks since it left. One who comes within hearing of
 * it later is told then. Its blast says its number.
 */
export const EVENT_ROCKET = eventKind();
/** The owner's contact tick and node kind. A node adds its point, remaining health byte, refused bit and hand-pick bit. */
export const EVENT_STRIKE = eventKind();
/** Item, contact position, normal speed in eighths of a metre per second and body flag. */
export const EVENT_SPORT_CONTACT = eventKind();
export const EVENT_CRASH = eventKind();
/** The owner's item and amount gained this tick, both varints. */
export const EVENT_GAINED = eventKind();
/** The owner's gather notice byte. A broken tool adds its item varint. */
export const EVENT_GATHER_NOTICE = eventKind();
export const GATHER_FULL = 0, GATHER_EMPTY = 1, GATHER_BROKE = 2;
/** A nearby hand pick on a still-standing plant. A chunk u16 and slot u8 locate its leaves. */
export const EVENT_HAND_PICK = eventKind();
/** Two held blades struck each other (server/creature-combat.ts): where, three f32. */
export const EVENT_CLASH = eventKind();
/**
 * CRESCENT and GUARD, sword play's, to clients within 120 m (server/wield.ts). Both are laid out alike, so a client reads
 * them in one place: a point (3 x f32), then u32, u32, f32, u16, u16.
 * CRESCENT: a perfect sweep threw its arc of energy. Its middle as it left, the tick it left, its thrower's handle, the
 *   metres it flies, its facing (65536 to a turn) and its thrower's kind. A client flies it from the tick by
 *   shared/sim/wield-late.ts (crescentFlown).
 * GUARD: a raised guard took a blow. Where, the guard's handle, the handle of the body whose blow it was (0 for none),
 *   0, a GUARD_ of shared/sim/wield.ts (blocked, parried or broken) and 0.
 */
export const EVENT_CRESCENT = eventKind();
export const EVENT_GUARD = eventKind();
/**
 * FELL, to clients within 120 m of the cutter (server/wield.ts): a blade or a crescent cut trees this tick
 * (server/creature-combat.ts). The tick u32, the cutter's handle u32, a count u8, then for each tree its chunk u16, its
 * slot u8 and the way its top is pushed u8, in 256ths of a turn from +z toward +x. It is sent before the tick's S_NODES.
 */
export const EVENT_FELL = eventKind();
/** HORN, to sessions within HORN_HEARD of a vehicle but its driver's (VEHICLE_HORN): the vehicle's handle u32. */
export const EVENT_HORN = eventKind();
/** Metres from a vehicle within which its horn is told. */
export const HORN_HEARD = 400;
/** WHISTLE, to sessions within WHISTLE_RANGE of a survivor whose whistle went to every creature that hears: its handle u32, the order u8. */
export const EVENT_WHISTLE = eventKind();
export const HARVEST_SEEN = 40;

/** A removal older than this many ticks is sent as taken, without its cause. */
export const REMOVAL_NEWS_TICKS = 60;

export const TEXT_CONSOLE = 0;
export const TEXT_NOTICE = 1;
/** S_CHAT carries the speaker's name in its first run. */
export const TEXT_GLOBAL = 2;
export const TEXT_LOCAL = 3;
export const TEXT_TRIBE = 4;
/** The server's name and message of the day, shown as a notice for the seconds the WELCOME gives. */
export const TEXT_MOTD = 5;
export const TEXT_ALLIANCE = 6;
/** Both in characters. */
export const MAX_CHAT_CHARS = 120;
export const MAX_TRIBE_NAME = 24;
export const TRIBE_INVITE_RANGE = 8;

/**
 * The snapshot input margin when no input has arrived yet. The client must not steer its clock by it. A margin is the
 * newest input less the tick due on the server loop's clock, which is the tick it steps while the loop keeps up.
 */
export const MARGIN_UNKNOWN = -128;

/** Inputs carried per packet. Losing up to three packets in a row costs nothing. */
export const INPUT_REDUNDANCY = 4;
/**
 * How many ticks ahead of the server tick an input may be and still be buffered: a page's lead and what it sends while the
 * server stalls, for eight seconds, which a loop then catches up (server/main.ts CATCH_UP_MS) or gives up and the page
 * waits out. A tick steps a body once whatever is buffered, so inputs sent early buy nothing.
 */
export const INPUT_WINDOW = 256;
/**
 * Ticks the server goes on with a client's last input when none comes: about a quarter of a second, as in ARK. After that the
 * body stops moving and lets go of every button but INPUT_KEPT, its stance.
 */
export const INPUT_HOLD_TICKS = 8;
/**
 * The same for a vehicle someone drives or flies, a second: a stream that lost a segment holds the inputs behind it about
 * that long, and a helicopter let go brakes and comes down. A driver who has truly gone drives on as long.
 */
export const VEHICLE_HOLD_TICKS = 30;
export const INPUT_KEPT = BTN_CROUCH | BTN_PRONE;
/** Ticks a body's last input goes on when none comes: `driven`, a vehicle someone drives or flies. Both ends step by it. */
export const holdTicks = (driven: boolean): number => (driven ? VEHICLE_HOLD_TICKS : INPUT_HOLD_TICKS);
/**
 * The buttons a body is stepped with once its input is let go: a car stands on its handbrake, an aircraft has none,
 * and a body on foot keeps its stance of `buttons`. Both ends step by it.
 */
export function letGoButtons(vehicle: { readonly movement?: string } | null | undefined, buttons: number): number {
  return vehicle ? (vehicle.movement === "rotor" || vehicle.movement === "jet" ? 0 : BTN_JUMP) : buttons & INPUT_KEPT;
}
/** In bytes. */
export const MAX_CLIENT_MESSAGE = 512;
export const MAX_NAME_BYTES = 24;
/** A place a survivor may rise at, as OWN_RESPAWN names it: a bed's name, or a map's spawn point's, which may be longer. */
export const MAX_PLACE_NAME_BYTES = 48;
/** A console line from a client. */
export const MAX_TEXT_BYTES = 200;
/** A chat line from a client. Each of its MAX_CHAT_CHARS takes at most three bytes, whatever the script. */
export const MAX_CHAT_BYTES = 360;
/** A text message from the server. */
export const MAX_SERVER_TEXT_BYTES = 1000;
/** A secret from the server (S_SECRET). */
export const MAX_SECRET_BYTES = 64;
/** Bits of an input's buttons on the wire: one a button. InputBuffer.set clears any outside the mask. */
export const BUTTON_BITS = buttonCount();
export const BUTTON_MASK = (1 << BUTTON_BITS) - 1;
/** Pitch units: 16384 is straight up. */
export const PITCH_LIMIT = 16384;

/** Tick-keyed ring of quantized inputs. Tick 0 is never stored. */
export class InputBuffer {
  readonly mask: number;
  readonly tick: Uint32Array;
  readonly moveX: Int8Array;
  readonly moveZ: Int8Array;
  readonly yaw: Uint16Array;
  readonly pitch: Int16Array;
  readonly buttons: Uint16Array;
  /** While aimed, the look's yaw and pitch past their units, in 256ths of one, for the shot alone (D1083). */
  readonly fineYaw: Int8Array;
  readonly finePitch: Int8Array;
  /**
   * Server only. The world tick the client says it was drawing when it sampled this input: its newest snapshot minus how far
   * behind that it draws. Unchecked, so its user must bound it.
   */
  readonly view: Float64Array;

  /** `size` must be a power of two. */
  constructor(size: number) {
    this.mask = size - 1;
    this.tick = new Uint32Array(size);
    this.moveX = new Int8Array(size);
    this.moveZ = new Int8Array(size);
    this.yaw = new Uint16Array(size);
    this.pitch = new Int16Array(size);
    this.buttons = new Uint16Array(size);
    this.fineYaw = new Int8Array(size);
    this.finePitch = new Int8Array(size);
    this.view = new Float64Array(size);
  }

  has(tick: number): boolean {
    return this.tick[tick & this.mask] === tick;
  }

  /** Clamps every field to its legal range. */
  set(tick: number, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, fineYaw = 0, finePitch = 0): void {
    const i = tick & this.mask;
    this.fineYaw[i] = fineYaw < -127 ? -127 : fineYaw > 127 ? 127 : fineYaw;
    this.finePitch[i] = finePitch < -127 ? -127 : finePitch > 127 ? 127 : finePitch;
    this.tick[i] = tick;
    this.moveX[i] = moveX < -127 ? -127 : moveX > 127 ? 127 : moveX;
    this.moveZ[i] = moveZ < -127 ? -127 : moveZ > 127 ? 127 : moveZ;
    this.yaw[i] = yaw;
    this.pitch[i] = pitch < -PITCH_LIMIT ? -PITCH_LIMIT : pitch > PITCH_LIMIT ? PITCH_LIMIT : pitch;
    this.buttons[i] = buttons & BUTTON_MASK;
  }
}

/**
 * 380 bits: position and velocity exactly, then the rest of the predicted state. Protocol 13 added the aim's bloom and the
 * recoil's kick (a byte each, stepped by stepAim in shared/sim/aim.ts), and the flyers' contracts (protocol 16) the flight
 * counters.
 */
export function writeBody(w: BitWriter, b: Body): void {
  w.f32(b.x);
  w.f32(b.y);
  w.f32(b.z);
  w.f32(b.vx);
  w.f32(b.vy);
  w.f32(b.vz);
  w.bool(b.grounded);
  // The two spare wire tags carry a pitched walker or swimmer in the same three bits.
  const tilted = b.tilt !== 0 && (b.mode === MODE_WALK || b.mode === MODE_SWIM);
  w.bits(tilted ? (b.mode === MODE_WALK ? 6 : 7) : b.mode, 3);
  if (tilted) w.sbits(b.tilt, 16);
  w.bits(b.stance, 2);
  w.bits(b.stamina, 26);
  w.u16(b.staminaMax);
  w.bits(b.speedQ, 12);
  w.bits(b.swimQ, 12);
  w.bits(b.mflags, 8);
  w.u16(b.kind);
  w.u16(b.yaw);
  w.u16(b.held);
  w.bits(b.act, 3);
  w.u8(b.actTicks);
  w.u8(b.rounds);
  w.u8(b.reloadTo);
  w.bool(b.sportGrip !== 0);
  if (b.sportGrip) { w.bits(b.sportGrip - 1, 2); w.u8(b.sportPower); }
  w.u8(b.bloom);
  w.u8(b.kick);
  // Ground ability prediction counters; ordinary bodies pay only the presence bit.
  const creature = b.creatureMode !== 0 || b.creatureCooldown !== 0 || b.creaturePower !== 0 || b.creatureSide !== 0 || b.creaturePrimaryCooldown !== 0;
  w.bool(creature);
  if (creature) { w.bits(b.creatureMode, 2); w.bits(b.creatureCooldown, 10); w.u8(b.creaturePower); w.bits(b.creatureSide, 1); w.bits(b.creaturePrimaryCooldown, 10); }
  const suit = b.jetGear !== 0 || b.jetSpent !== 0 || b.jetRecovery !== 0;
  w.bool(suit);
  if (suit) {
    w.bits(b.jetGear, 5);
    w.bits(b.jetSpent, JET_SPENT_BITS);
    w.bits(b.jetThrust, 3);
    w.bits(b.jetKeys, 3);
    w.bits(b.jetJumpTap, 4);
    w.bits(b.jetRecovery, 6);
    w.bits(b.jetArmed, 1);
    w.bits(b.jetCharge, 6);
    w.bits(b.jetCoast, 2);
  }
  // A blow it reels from: a body standing steady pays the one bit.
  const reeling = b.react !== 0 || b.reactTicks !== 0;
  w.bool(reeling);
  if (reeling) { w.bits(b.react, REACT_BITS); w.u8(b.reactTicks); }
  // The glider (protocol 39): a body that carries none pays the one bit.
  const glider = b.glideGear !== 0 || b.glide !== 0 || b.glideKeys !== 0;
  w.bool(glider);
  if (glider) {
    w.bits(b.glideGear, 2);
    w.bits(b.glide, 1);
    w.bits(b.glideKeys, 2);
  }
  writeFlight(w, b);
  writeVehicle(w, b);
}

export function readBody(r: BitReader, b: Body): void {
  b.x = r.f32();
  b.y = r.f32();
  b.z = r.f32();
  b.vx = r.f32();
  b.vy = r.f32();
  b.vz = r.f32();
  b.grounded = r.bool();
  const tag = r.bits(3);
  b.tilt = tag >= 6 ? r.sbits(16) : 0;
  b.mode = tag === 6 ? MODE_WALK : tag === 7 ? MODE_SWIM : tag;
  b.stance = r.bits(2);
  b.stamina = r.bits(26);
  b.staminaMax = r.u16();
  b.speedQ = r.bits(12);
  b.swimQ = r.bits(12);
  b.mflags = r.bits(8);
  b.kind = r.u16();
  b.yaw = r.u16();
  b.held = r.u16();
  b.act = r.bits(3);
  b.actTicks = r.u8();
  b.rounds = r.u8();
  b.reloadTo = r.u8();
  if (r.bool()) { b.sportGrip = r.bits(2) + 1; b.sportPower = r.u8(); }
  else b.sportGrip = b.sportPower = 0;
  b.bloom = r.u8();
  b.kick = r.u8();
  if (r.bool()) { b.creatureMode = r.bits(2); b.creatureCooldown = r.bits(10); b.creaturePower = r.u8(); b.creatureSide = r.bits(1); b.creaturePrimaryCooldown = r.bits(10); }
  else b.creatureMode = b.creatureCooldown = b.creaturePower = b.creatureSide = b.creaturePrimaryCooldown = 0;
  if (r.bool()) {
    b.jetGear = r.bits(5);
    b.jetSpent = r.bits(JET_SPENT_BITS);
    b.jetThrust = r.bits(3);
    b.jetKeys = r.bits(3);
    b.jetJumpTap = r.bits(4);
    b.jetRecovery = r.bits(6);
    b.jetArmed = r.bits(1);
    b.jetCharge = r.bits(6);
    b.jetCoast = r.bits(2);
  } else b.jetGear = b.jetSpent = b.jetThrust = b.jetKeys = b.jetJumpTap = b.jetRecovery = b.jetArmed = b.jetCharge = b.jetCoast = 0;
  if (r.bool()) { b.react = r.bits(REACT_BITS); b.reactTicks = r.u8(); }
  else b.react = b.reactTicks = 0;
  if (r.bool()) {
    b.glideGear = r.bits(2);
    b.glide = r.bits(1);
    b.glideKeys = r.bits(2);
  } else b.glideGear = b.glide = b.glideKeys = 0;
  readFlight(r, b);
  readVehicle(r, b);
}

/** `key` must be KEY_BYTES long, and a `ticket` TICKET_BYTES. */
export function writeHello(w: BitWriter, version: number, contentHash: number, clipHash: number, name: string, flags: number, key: Uint8Array, look: Uint8Array | null = null, password = "", ticket: Uint8Array | null = null, createRequest?: Uint8Array): void {
  w.bits(C_HELLO, 4);
  w.u32(version);
  w.u32(contentHash);
  w.u32(clipHash);
  w.string(name);
  const marked = look ? flags | HELLO_LOOK : flags & ~HELLO_LOOK;
  w.u8(ticket ? marked | HELLO_TICKET : marked & ~HELLO_TICKET);
  for (let i = 0; i < KEY_BYTES; i++) w.u8(key[i] ?? 0);
  if (look) for (let i = 0; i < LOOK_BYTES; i++) w.u8(look[i] ?? 0);
  if (ticket) for (let i = 0; i < TICKET_BYTES; i++) w.u8(ticket[i] ?? 0);
  w.string(password);
  if ((flags & HELLO_NEW) && createRequest?.length===KEY_BYTES) for(const b of createRequest)w.u8(b);
}

/** A connection's commands are numbered from 1 without gaps. After 65,535 comes 1, since 0 names no command. */
export function nextCommandSeq(seq: number): number {
  return seq >= 0xffff ? 1 : seq + 1;
}

/** The caller appends the op's arguments. */
export function writeCommand(w: BitWriter, seq: number, op: number): void {
  w.bits(C_COMMAND, 4);
  w.u16(seq);
  w.u8(op);
}

/** INPUT's "behind" byte counts 1/VIEW_STEPS of a tick. */
export const VIEW_STEPS = 16;
/** Maximum interpolation behind a passenger’s acknowledged snapshot when presenting and resolving a shot. */
export const PASSENGER_VIEW_DELAY = 4;

/** `ack` is the newest snapshot decoded. `behind` is how many ticks behind it the client draws everyone else, and is clamped to 255 sixteenths. */
export function writeInputs(w: BitWriter, inputs: InputBuffer, ack: number, newest: number, count: number, behind = 0): void {
  w.bits(C_INPUT, 4);
  w.u32(ack);
  const steps = Math.round(behind * VIEW_STEPS);
  w.u8(steps < 0 ? 0 : steps > 255 ? 255 : steps);
  w.u32(newest);
  w.bits(count - 1, 3);
  let prev = -1;
  for (let k = 0; k < count; k++) {
    const i = (newest - k) & inputs.mask;
    if (prev >= 0) {
      const same =
        inputs.moveX[i] === inputs.moveX[prev] &&
        inputs.moveZ[i] === inputs.moveZ[prev] &&
        inputs.yaw[i] === inputs.yaw[prev] &&
        inputs.pitch[i] === inputs.pitch[prev] &&
        inputs.buttons[i] === inputs.buttons[prev] &&
        inputs.fineYaw[i] === inputs.fineYaw[prev] &&
        inputs.finePitch[i] === inputs.finePitch[prev];
      w.bool(same);
      if (same) continue;
    }
    w.sbits(inputs.moveX[i]!, 8);
    w.sbits(inputs.moveZ[i]!, 8);
    w.u16(inputs.yaw[i]!);
    w.sbits(inputs.pitch[i]!, 16);
    w.bits(inputs.buttons[i]!, BUTTON_BITS);
    // An aimed look's 256ths of a unit, where it has any (protocol 42, D1083).
    const fine = inputs.fineYaw[i] !== 0 || inputs.finePitch[i] !== 0;
    w.bool(fine);
    if (fine) {
      w.sbits(inputs.fineYaw[i]!, 8);
      w.sbits(inputs.finePitch[i]!, 8);
    }
    prev = i;
  }
}

/**
 * Call after reading `ack` and `behind` (in ticks). Keeps only ticks in (serverTick, serverTick + INPUT_WINDOW) not already
 * present, and hands `late` the buttons of each tick named that the server has stepped. Returns the newest tick named, or
 * 0 if the message was malformed.
 */
export function readInputs(r: BitReader, inputs: InputBuffer, serverTick: number, ack = 0, behind = 0, ackHistory?: Uint32Array, late?: (tick: number, buttons: number) => void): number {
  const newest = r.u32();
  const count = r.bits(3) + 1;
  let moveX = 0;
  let moveZ = 0;
  let yaw = 0;
  let pitch = 0;
  let buttons = 0;
  let fineYaw = 0;
  let finePitch = 0;
  for (let k = 0; k < count; k++) {
    if (k === 0 || !r.bool()) {
      moveX = r.sbits(8);
      moveZ = r.sbits(8);
      yaw = r.u16();
      pitch = r.sbits(16);
      buttons = r.bits(BUTTON_BITS);
      const fine = r.bool();
      fineYaw = fine ? r.sbits(8) : 0;
      finePitch = fine ? r.sbits(8) : 0;
    }
    const tick = newest - k;
    if (tick > serverTick && tick < serverTick + INPUT_WINDOW && !inputs.has(tick)) {
      inputs.set(tick, moveX, moveZ, yaw, pitch, buttons, fineYaw, finePitch);
      // `ack - behind` is when the newest input was sampled. Each older input was sampled one tick earlier.
      inputs.view[tick & inputs.mask] = ack - behind - k;
      // Preserve the packet acknowledgement separately from the interpolated view. Redundant
      // copies received later cannot replace the acknowledgement of the first accepted copy.
      if (ackHistory) ackHistory[tick & inputs.mask] = ack;
    } else if (tick <= serverTick) late?.(tick, buttons);
  }
  return r.overflow ? 0 : newest;
}

/**
 * OUT, to clients within IMPACT_HEARD of a survivor or a civilian that goes out cold or comes round, but its own: its
 * handle u32 and out 1 bit. Others hear it go down (client/core/sound/people.ts); it changes nothing the server judges.
 */
export const EVENT_OUT = eventKind();
/** RADIO: station u8, 0 for off; tunes the car or boat the session drives, else the radio in its hand (server/radio.ts). */
export const CMD_RADIO = command();
/** An order to Sir. EE: an op and its fields (shared/net/ee.ts). */
export const CMD_EE = command();

/** Phase, species, serial, origin and endpoint or velocity. A sting uses the victim handle as serial and appends the caster handle. */
export const EVENT_BREATH = eventKind();
/** Collector. Carrier slot, species, successful pulse, aperture and clipped contact in world space. */
export const EVENT_COLLECT = eventKind();

/** Upgrade a piece in place. Structure ref, expected kind and new kind as varints. */
export const CMD_UPGRADE = command();
/** Creative tool mode u8 and the look at the press, yaw u16 and pitch s16 in input units. */
export const CMD_ADMIN_GUN = command();
/** Only the user sees the reply, command sequence u16 and the lines for the HUD. */
export const S_ADMIN_GUN = serverKind();
export const GUN_TEXT_BYTES = 240;

/** One second of healing. Healer handle u32, radius f32 in metres, count u8, then visible target handles u32. */
export const EVENT_HEAL = eventKind();
export const HEAL_TARGETS = 30;

/** Caller handle u32, radius f32, count u8, visible handles u32, then seconds f32 (positive courage, negative fear). */
export const EVENT_ROAR = eventKind();
export const ROAR_TARGETS = 30;
/** Sets a tribe Parasaur's watch (server/sentry.ts): entity index u32, generation u16, then mode u8, a SENTRY_ value. */
export const CMD_SENTRY = command();
export const SENTRY_OFF = 0, SENTRY_TRIBES = 1, SENTRY_WILD = 2;
/**
 * A sentry's scan, to its tribe within SENTRY_HEARD metres. Sentry handle u32, radius f32 in metres, mode u8, tells 1 bit,
 * count u8, then per target: x, y, z f32, kind 2 bits (SENSED_), and where it tells, content index u16, level u16 and name.
 */
export const EVENT_SENTRY = eventKind();
export const SENTRY_TARGETS = 16;
export const SENTRY_HEARD = 250;
export const SENSED_SURVIVOR = 0, SENSED_TAME = 1, SENSED_WILD = 2;
