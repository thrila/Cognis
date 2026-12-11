import type { Random } from "../core/random.js";
import type { TapeFrame } from "../core/tape.js";
import {
  compileWatch,
  coolingDown,
  MAX_WATCHES_PER_USER,
  watchHits,
  WatchInput,
  type WatchRule,
} from "../core/watch.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import type { WatchRepository, WatchRow } from "../repository/watches.js";
import type { NotifyService } from "./notify.js";

export { WatchInput } from "../core/watch.js";

/** At most this many watches are checked per tick. */
const MAX_ACTIVE = 2_000;

export interface WatchView {
  id: string;
  name: string;
  universe: WatchInput["universe"];
  conditions: WatchInput["conditions"];
  severity: WatchInput["severity"];
  cooldown_ticks: number;
  expires_at: number | null;
  last_fired: { tape: string; tick: number; at: number } | null;
  created_at: number;
}

export interface WatchService {
  create(userId: string, input: WatchInput): Promise<Result<WatchView>>;
  list(userId: string): Promise<WatchView[]>;
  remove(userId: string, id: string): Promise<Result<{ deleted: true }>>;
  /**
   * Called by the recorder with each new live frame: frames[index] is the new tick, earlier
   * frames are its history. Returns how many watches fired.
   */
  onTick(
    tape: string,
    frames: readonly TapeFrame[],
    index: number,
  ): Promise<number>;
}

export interface WatchDeps {
  watches: WatchRepository;
  notify: Pick<NotifyService, "fromWatch">;
  clock: Clock;
  random: () => Random;
}

type Loaded = { row: WatchRow; input: WatchInput; rule: WatchRule };

class Watches implements WatchService {
  constructor(private readonly d: WatchDeps) {}

  /** spec_json is data from the database: parsed and compiled again, never trusted. */
  private load(row: WatchRow): Loaded | null {
    let json: unknown;
    try {
      json = JSON.parse(row.specJson);
    } catch {
      return null;
    }
    const input = WatchInput.safeParse(json);
    if (!input.success) return null;
    const compiled = compileWatch(input.data);
    return compiled.ok ? { row, input: input.data, rule: compiled.rule } : null;
  }

  private view(l: Loaded): WatchView {
    const { row, input } = l;
    return {
      id: row.id,
      name: row.name,
      universe: input.universe,
      conditions: input.conditions,
      severity: row.severity,
      cooldown_ticks: row.cooldownTicks,
      expires_at: row.expiresAt,
      last_fired:
        row.lastFiredTape === null ||
        row.lastFiredTick === null ||
        row.lastFiredAt === null
          ? null
          : {
              tape: row.lastFiredTape,
              tick: row.lastFiredTick,
              at: row.lastFiredAt,
            },
      created_at: row.createdAt,
    };
  }

  async create(userId: string, input: WatchInput): Promise<Result<WatchView>> {
    const compiled = compileWatch(input);
    if (!compiled.ok) {
      const first = compiled.issues[0];
      return fail(
        appError("invalid_input", first?.message ?? "invalid watch", {
          path: first?.path ?? "",
          fix: "conditions use the same metrics and operators as a strategy's entry; see get_strategy_schema",
        }),
      );
    }
    const now = this.d.clock.now();
    if (input.expires_at !== null && input.expires_at <= now) {
      return fail(
        appError("invalid_input", "expires_at is in the past", {
          path: "expires_at",
          fix: "UTC milliseconds after now, or omit it",
        }),
      );
    }
    const row = {
      id: newId("watch", this.d.random()),
      userId,
      name: input.name,
      specJson: JSON.stringify(input),
      severity: input.severity,
      cooldownTicks: input.cooldown_ticks,
      expiresAt: input.expires_at,
      createdAt: now,
    };
    if (!(await this.d.watches.create(row, MAX_WATCHES_PER_USER))) {
      return fail(
        appError(
          "limit_reached",
          `a workspace can have at most ${MAX_WATCHES_PER_USER} watches`,
          { fix: "delete_watch one you no longer need" },
        ),
      );
    }
    return ok(
      this.view({
        row: {
          ...row,
          lastFiredTape: null,
          lastFiredTick: null,
          lastFiredAt: null,
        },
        input,
        rule: compiled.rule,
      }),
    );
  }

  async list(userId: string): Promise<WatchView[]> {
    const out: WatchView[] = [];
    for (const row of await this.d.watches.list(userId)) {
      const l = this.load(row);
      if (l !== null) out.push(this.view(l));
    }
    return out;
  }

  async remove(userId: string, id: string): Promise<Result<{ deleted: true }>> {
    return (await this.d.watches.remove(userId, id))
      ? ok({ deleted: true })
      : fail(
          appError("not_found", `no watch ${id} in this workspace`, {
            fix: "list_watches shows your watches",
          }),
        );
  }

  async onTick(
    tape: string,
    frames: readonly TapeFrame[],
    index: number,
  ): Promise<number> {
    const frame = frames[index];
    if (frame === undefined) return 0;
    let fired = 0;
    for (const row of await this.d.watches.active(
      this.d.clock.now(),
      MAX_ACTIVE,
    )) {
      // Checked again inside the claim; this only skips work.
      if (
        row.lastFiredTape === tape &&
        coolingDown(row.lastFiredTick, row.cooldownTicks, frame.tick)
      )
        continue;
      const l = this.load(row);
      if (l === null) continue;
      const hits = watchHits(l.rule, frames, index);
      if (hits.length === 0) continue;
      const shown = hits.slice(0, 5).join(", ");
      const more = hits.length > 5 ? ` and ${hits.length - 5} more` : "";
      try {
        const id = await this.d.notify.fromWatch(row, tape, frame.tick, {
          title: `Watch "${row.name}" fired`,
          body: `Tick ${frame.tick} on ${tape}: ${hits.length} pool(s) matched: ${shown}${more}. Watch ${row.id}.`,
          links: { pool: hits[0] },
        });
        if (id !== null) fired += 1;
      } catch (e) {
        // One failed write must not stop the other watches; this tick is not retried for it.
        console.error(
          `watch ${row.id} failed to fire: ${e instanceof Error ? e.message.slice(0, 200) : "unknown"}`,
        );
      }
    }
    return fired;
  }
}

export const newWatchService = (deps: WatchDeps): WatchService =>
  new Watches(deps);
