// A watcher sees two people at the driver's door, at eight moments of a real pull.

import { CORE_CONTENT } from "../../content/core.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { compileContent, type Registry } from "../../shared/content/registry.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { flatGround } from "../../tests/fixtures/arena.ts";
import type { Harness } from "../../tests/fixtures/net.ts";
import { clientFilm } from "../snap.ts";

function driverSide(id: string, side: string): Registry | undefined {
  if (side === "driver") return undefined;
  if (side !== "left" && side !== "right") throw new Error("Choose left or right for the door side");
  const sign = side === "left" ? 1 : -1;
  const content = CORE_CONTENT.map(d => {
    if (d.id !== id || d.type !== "species" || !d.vehicle) return d;
    const seats = d.vehicle.seats, driver = seats.find(s => s.driver);
    if (!driver || Math.sign(driver.entry[0]) === sign) return d;
    const other = seats.filter(s => Math.sign(s.entry[0]) === sign)
      .sort((a, b) => Math.abs(a.anchor[2] - driver.anchor[2]) - Math.abs(b.anchor[2] - driver.anchor[2]))[0];
    if (!other) throw new Error(`${id} has no seat on its ${side}`);
    // The test layout exchanges the two seat locations and keeps their authored doors and cabin clearances.
    return { ...d, vehicle: { ...d.vehicle, seats: seats.map(s => {
      const place = s === driver ? other : s === other ? driver : null;
      return place ? { ...s, anchor: place.anchor, entry: place.entry, door: place.door, room: place.room } : s;
    }) } };
  });
  const { registry, errors } = compileContent(content);
  if (!registry) throw new Error(errors.join("\n"));
  return registry;
}

export function carjackSheet(kind: string, side: string, cancel: number | undefined, width: number, height: number): Uint8ClampedArray {
  if (cancel !== undefined && (!Number.isInteger(cancel) || cancel < 0 || cancel >= 30)) throw new Error("Cancel at wind-up tick 0 to 29");
  const id = kind.startsWith("core:") ? kind : "core:" + kind;
  const pixels = new Uint8ClampedArray(width * 4 * height * 2 * 4);
  const beats = cancel === undefined ? [0, 5, 17, 29, 30, 38, 46, 52] : [0, Math.floor(cancel / 2), Math.max(0, cancel - 1), cancel, cancel + 2, cancel + 7, cancel + 12, cancel + 20];
  let h: Harness, car = -1, thief = -1;
  clientFilm(width, height, defaultLook(), (app, run, harness) => {
    h = harness;
    const { ents } = h.world, urban = h.host.urban;
    const observer = h.ent(app.session), session = h.join("driver");
    run(500);
    const driver = h.client(session)!, ground = flatGround(h, 28, 18), x = ground.x + 14, z = ground.z + 9;
    ents.setPosition(driver.ent, ground.x + 2, ground.y, ground.z + 2);
    ents.setPosition(observer, ground.x + 2, ground.y, ground.z + 4);
    car = h.host.spawnVehicle(id, x, z, 0, 0);
    const def = h.reg.vehicle[ents.kind[car] ?? -1], seat = def?.seats.find(s => s.driver);
    if (car < 0 || !seat || !def) throw new Error(`Could not park ${id} with a driver's seat`);
    const at = [0, 0, 0], across = Math.sign(seat.entry[0]);
    urban.door(car, seat, .4, at);
    ents.setPosition(driver.ent, at[0]! + across * .4, at[1]!, at[2]! + .3);
    if (urban.mount(driver, car) !== RESULT_OK) throw new Error("The driver could not get in");
    run(1200);
    if (driver.drive !== car) throw new Error("The driver missed the wheel");
    urban.door(car, seat, .4, at);
    thief = h.host.spawnCreature("core:civilian", at[0]! + across * .5, at[2]! + .3, 1);
    h.host.creatures.mind.stay(thief, 0xffffffff);
    const eyeX = x + across * (def.spec.halfWidth + 4.3), eyeZ = z + 2.5;
    ents.setPosition(observer, eyeX, h.world.hf.heightAt(eyeX, eyeZ), eyeZ);
    app.controls.yaw = Math.atan2(x + across * def.spec.halfWidth - eyeX, z - eyeZ);
    app.controls.pitch = -.12;
    run(400);
  }, (app, run, shot) => {
    const urban = h.host.urban, pid = h.world.ents.pid[thief]!;
    if (urban.jackNpc(thief, car) !== RESULT_OK) throw new Error("The thief could not start the pull");
    const start = h.world.tick;
    let failed = false;
    for (let i = 0; i < beats.length; i++) {
      const at = start + beats[i]!;
      for (let frames = 0; app.session.shown < at; frames++) {
        if (!failed && cancel !== undefined && h.world.tick >= start + cancel) { urban.harmed(pid); failed = true; }
        if (frames >= 240) throw new Error(`The watcher missed tick ${at}`);
        run(1000 / 60);
      }
      const tile = shot();
      for (let row = 0; row < height; row++) {
        const dest = ((Math.floor(i / 4) * height + row) * 4 * width + (i % 4) * width) * 4;
        pixels.set(tile.subarray(row * width * 4, (row + 1) * width * 4), dest);
      }
    }
    h.host.shutdown();
  }, driverSide(id, side));
  return pixels;
}
