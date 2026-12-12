import { engramQuote, type EngramPolicy, type EngramQuote } from "../../shared/content/learning.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import type { EntityRecord } from "../records.ts";
import type { ProductionContext } from "./production.ts";

export type { EngramPolicy, EngramQuote } from "../../shared/content/learning.ts";

export class Learning {
  private readonly ctx: Pick<ProductionContext, "world" | "progression">;

  constructor(ctx: Pick<ProductionContext, "world" | "progression">) {
    this.ctx = ctx;
  }

  quote(me: EntityRecord, items: Iterable<number>, policy?: EngramPolicy, station?: EntityRecord, plan = false): EngramQuote {
    const { progression: p, world } = this.ctx;
    const quote = engramQuote(world.reg, p.recipeEngrams, {
      level: p.level(me), engrams: p.known(me), engramPoints: p.engramPoints(me),
    }, items, policy, me.inv, station, plan);
    if (quote.train && quote.train > p.levelCap(me)) quote.why ||= "That level exceeds the server cap";
    return quote;
  }

  learn(me: EntityRecord, item: number, policy?: EngramPolicy, approved?: readonly number[] | "menu", station?: EntityRecord): string {
    const bill = this.quote(me, [item], policy, station);
    if (bill.why) return bill.why;
    const id = bill.ids[0];
    if (!id) return "";
    const p = this.ctx.progression, name = p.made(item);
    if (bill.ask && approved !== "menu" && !approved?.includes(id)) return `Approve ${bill.cost} engram points for ${name}`;
    if (p.learn(me, id) !== RESULT_OK) return `I couldn't learn the ${name} engram`;
    const cost = bill.cost ? ` for ${bill.cost} engram points` : " for free";
    p.onNotice?.(me.pid, `Sir. EE learned ${name}${cost}.`);
    return "";
  }

  wipe(me: EntityRecord): string {
    return this.ctx.progression.wipe(me);
  }
}
