# grunt

## Bring a teammate

```sh
bun run grunt -- --server ws://localhost:8787/ws --owner YourName [--name Scout] [--persona cheerful]
```

This starts the gateway and Pi together, and a survivor called Scout joins the world as your teammate. Pi needs a
model login first: run `pi`, then `/login` with an OpenRouter key. The default model is Haiku 5.5, a few tenths of a
cent a minute. `--server` also takes the world's page (`https://name.example/`).

- Invite it to your tribe face to face (`tribe invite Scout` within 8 m). It joins by itself, and turns anyone else
  down. In the tribe it sees your pins and where you are on the map.
- You can also ask a Grunt to found a tribe and invite a nearby survivor by name. To have a second Grunt join
  this way, include the founder among the second Grunt's owners (`--owner YourName,Mako`).
- Talk to it in the game, or type in the terminal. Between orders it trains, crafts tools on the move and chooses work from the land and stores it can see.
  It brings in materials, scouts, hunts and tames. A thirsty survivor heads for water and resumes its job after drinking.
  After death it uses an available tribe bed or spawn and returns to work.
- To collect a delivery, find the bag ID in `game_look`. For a bag shown as `e3`, call
  `game_do {"skill":"loot","args":{"target":"e3","items":["fiber"]}}`. The result lists what reached the receiver.
- Ctrl-C, or `/quit`, sends it home.

A world whose `SignIn` is Discord turns it away: a program cannot sign in there.

## What it is

A Pi package that plays a game as a player. The repository is the package: its
`package.json` names `grunt/extension.ts` under `pi.extensions`, so Pi installs SNARK and
finds grunt in it.

The game only says what its character perceives and takes the inputs a player could give:
the [grunt protocol](protocol.md). Everything that decides is here, as [the plan](plan.md)
lays out. The Director (Pi's conversation) starts skills and hears reports. The runtime runs
skills as tasks on its own tick, with monitors that raise signals, an arbiter that interrupts
and resumes, and policies that answer decision points. The body is the only part that sends
controls. One Pi instance is one character. The Director can inspect the character's
level, experience and unspent points in `game_look` and train an attribute with `game_do level_up`.

| Files | What they are |
| --- | --- |
| `plan.md`, `protocol.md`, `protocol.ts` | The design; the protocol (version 0, a draft) and its messages as types |
| `link.ts`, `session.ts`, `endpoint.ts` | A connection, over a WebSocket or in process; the game's side of the protocol |
| `belief.ts`, `know.ts`, `nav.ts` | What the character believes and remembers, what any player knows, and ways across the ground |
| `body.ts` | The only sender of controls |
| `runtime.ts`, `monitors.ts`, `policy.ts` | Tasks, the arbiter and the tick; the monitors; the rules policy |
| `skills.ts` | Every skill the Director can start (`SKILLS`), from walking and harvesting to building and escorting |
| `build.ts`, `layout.ts`, `blueprints.ts` | Building from a layout or a library blueprint, through the game's build helper |
| `combat.ts`, `haul.ts`, `kit.ts`, `company.ts` | Fighting, moving things between containers, a basic loadout, following and keeping house |
| `agenda.ts`, `idle.ts`, `persona.ts`, `routines.ts` | What the character means to do, and what it does when nobody tells it anything |
| `brief.ts`, `director.md`, `builder.md` | What the model is told before each call |
| `extension.ts`, `pi.ts` | What Pi loads: the `game_` tools, messages that wake the Director, `/grunt`; Pi's API as types |
| `trace.ts` | Every observation, signal, decision, control and outcome, as JSON lines |
| `scenarios/` | Scenarios as data: a world, an instruction, a script of events, a success check, a budget |

The zone imports nothing but itself and Node's built-ins (`tools/check.ts`). It names nothing
of the game's, so it can play any game that speaks the protocol, and the game knows nothing
of Pi. Pi loads it under Node, not Bun, so it uses none of Bun's APIs. Pi's own packages are
never listed in `package.json`: Pi supplies them to the extension.

## Run it

```sh
bun tools/grunt/serve.ts                                       # the mock world: ws://127.0.0.1:8771/grunt
pi -e <this checkout> --model openrouter/anthropic/claude-haiku-5.5
# in Pi: /grunt connect ws://127.0.0.1:8771/grunt Scout   then talk to it: "chop the trees near you"
```

Type `Ana: Scout, come here` into the mock world's terminal to talk to the character as
another player. To play SNARK itself, run the gateway in place of the mock
([agent](../agent/README.md#the-grunt-gateway)).

## Test it

```sh
bun test tests/agents/grunt*.test.ts                             # the protocol, the runtime, the skills, and SNARK's gateway
bun tools/grunt/measure.ts grunt/scenarios/chop-raptor.json harvest '{"kind":"tree"}'   # one skill, rules only
bun tools/grunt/play.ts grunt/scenarios/chop-grove.json --show                          # the Director playing it
```

`measure.ts` plays one skill with the rules policy and no model, and says how it went: time,
distance, controls a second and why, blocks, decisions, health. `play.ts` runs Pi in RPC mode
with a model as the Director (Haiku 5.5 on OpenRouter by default), runs the scenario's script,
checks its success in the world, and reports turns, tool calls, cost and the trace. Traces go
to `~/.pi/agent/grunt/traces/` (`GRUNT_TRACES` changes it).

## Where it stands

Of the plan's order of work, steps 1 to 10 are in, and so is step 12: SNARK speaks the
protocol through `agent/gateway.ts`. `play.ts` runs the Director on the scenarios (step 11).
Decision models at the decision points (step 13) are not started; only the rules policy exists.
