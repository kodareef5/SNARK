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
- Talk to it in the game, or type in the terminal. Ask for an outcome ("we need a smithy") and it sets that as its goal.
- With nothing asked it works on its own: tools, a storage box, a bed, a campfire, a forge, a smithy, stocking the
  tribe's boxes, clearing around home, hunting and taming. It drinks, eats and respawns by itself.
- It remembers between runs: where each material comes from, what each box holds, bags it dropped, its goals.
  The files are in `~/.pi/agent/grunt/state/` (`GRUNT_STATE` changes the folder).
- In Pi, four lines above the prompt show its goal, its tasks, its last gain and what is stuck.
- Ctrl-C, or `/quit`, sends it home.

A world whose `SignIn` is Discord turns it away: a program cannot sign in there.

## What it is

A Pi package that plays a game as a player. The repository is the package: its
`package.json` names `grunt/extension.ts` under `pi.extensions`, so Pi installs SNARK and
finds grunt in it.

The game only says what its character perceives and takes the inputs a player could give:
the [grunt protocol](protocol.md). Everything that decides is here.

| Layer | Does | Files |
| --- | --- | --- |
| Body | Sends controls. Nothing else does. | `body.ts` |
| Senses and memory | What it sees now, and facts it has learned: sources, boxes, drops, stations, rides. | `belief.ts`, `memory.ts` |
| Skills | One job each: harvest, craft, build, stash, travel, hunt. Each reports what changed. | `skills.ts` and the files it imports |
| Reflexes | Danger, water, food. They interrupt the task. | `monitors.ts`, the arbiter in `runtime.ts` |
| Goals | A goal is data the code can check: have, stock, built, know, cleared, at. It resolves into steps. | `goals.ts` |
| Worker | Picks the next step. Keeps the body and the side lane busy. Bans steps that do not help. | `worker.ts` |
| Judge | Picks a goal when none is set, by rule. The Director (the model in Pi) sets goals and errands on top. | `judge.ts`, `extension.ts` |

A grunt plays with no model: the judge's rules pick goals and the worker does the steps. The model is woken only
when someone talks to the survivor, a goal it set is met or stuck, an errand ends, the survivor dies, or ten minutes
pass.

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
| `memory.ts`, `goals.ts`, `worker.ts`, `judge.ts` | Saved facts; goals as data; the task chooser; goal choice by rule |
| `idle.ts`, `persona.ts`, `routines.ts` | Emotes and small moves when there is nothing to do |
| `brief.ts`, `director.md`, `builder.md` | What the model is told: the situation, its job, the building guide |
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
bun test tests/agents/grunt*.test.ts                             # the protocol, the runtime, the skills, the worker, and SNARK's gateway
bun tools/grunt/report.ts <trace.jsonl> [another.jsonl]          # numbers from a run: idle time, lanes, wakes, goals
bun tools/grunt/measure.ts grunt/scenarios/chop-raptor.json harvest '{"kind":"tree"}'   # one skill, rules only
bun tools/grunt/play.ts grunt/scenarios/chop-grove.json --show                          # the Director playing it
```

`measure.ts` plays one skill with the rules policy and no model, and says how it went: time,
distance, controls a second and why, blocks, decisions, health. `play.ts` runs Pi in RPC mode
with a model as the Director (Haiku 5.5 on OpenRouter by default), runs the scenario's script,
checks its success in the world, and reports turns, tool calls, cost and the trace. Traces go
to `~/.pi/agent/grunt/traces/` (`GRUNT_TRACES` changes it).

## Where it stands

The protocol, the mock world, the runtime, the skills, memory, goals, the worker and the rules judge are in, and SNARK
speaks the protocol through `agent/gateway.ts`. Decision points are answered by rules only (`policy.ts`). The note
[grunt-rebuild](../planning/workstreams/grunt-rebuild.md) says what was chosen and what is left.
