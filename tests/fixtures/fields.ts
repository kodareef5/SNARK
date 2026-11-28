// A module that holds fields for a test, written against the contract alone (server/api/), and the spec of a shell a
// stranger's tribe owns.

import "../../client/core/fields-late.ts";
import type { FieldSpec, FieldView } from "../../server/api/fields.ts";
import type { ModuleContext, ModuleDef } from "../../server/api/module.ts";
import { FIELD_BAR_IN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";

/** What the module heard, and its context for the test to call. */
export interface FieldsHeard {
  m: ModuleContext | null;
  readonly lines: string[];
}

/** The module, hearing its tag "test". */
export function fieldsModule(): { def: ModuleDef; heard: FieldsHeard } {
  const heard: FieldsHeard = { m: null, lines: [] };
  const say = (line: string): void => void heard.lines.push(line);
  const def: ModuleDef = {
    name: "fieldtest",
    api: 1,
    setup(m) {
      heard.m = m;
      m.field({
        tag: "test",
        on: {
          raised: (f: FieldView) => say(`raised ${f.id}`),
          lowered: (f) => say(`lowered ${f.id}`),
          struck: (f, points) => say(`struck ${f.id} ${Math.round(points)}`),
          broke: (f) => say(`broke ${f.id}`),
          respawned: (f) => say(`respawned ${f.id}`),
        },
      });
    },
  };
  return { def, heard };
}

/** A shell of team 7, which no survivor of a test is in: it bars bodies and stops shots from outside. */
export function strangerShell(x: number, y: number, z: number, radius: number, more: Partial<FieldSpec> = {}): FieldSpec {
  return { x, y, z, radius, owner: 7, rule: "team", flags: FIELD_BAR_IN | FIELD_STOP_IN, pool: 250000, takes: [0, 0, 0, 1, 1, 1], regen: 0, tag: "test", ...more };
}
