import { diffJson, type Change } from "../core/diff.js";
import type { Random } from "../core/random.js";
import { parseScenario, PRESETS, type Shock } from "../core/scenario.js";
import { EXAMPLE_STRATEGY, parseStrategy, strategyJsonSchema, type Strategy, type StrategyIssue } from "../core/strategy.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import { newId } from "../model/ids.js";
import type { Clock } from "../platform/clock.js";
import type { ScenarioRepository, StrategyRepository } from "../repository/catalog.js";

// Strategies and scenarios: validate, save as a new version, read back. MN-ST-2: nothing is
// saved unless it parses; MN-ST-4: saving never changes an old version.

export interface Ref {
  id: string;
  version: number | null;
}

export interface SavedStrategy {
  id: string;
  version: number;
  name: string;
  spec: unknown;
  strategy: Strategy;
  createdBy: string;
}

export interface SavedScenario {
  id: string;
  version: number;
  name: string;
  spec: unknown;
  shocks: Shock[];
}

export type ValidateResult = { ok: true } | { ok: false; issues: StrategyIssue[]; example: typeof EXAMPLE_STRATEGY };

export interface CatalogService {
  validateStrategy(input: unknown): ValidateResult;
  strategySchema(): unknown;
  /** Saves a new strategy, or a new version of `id` when given. */
  createStrategy(userId: string, input: unknown, createdBy: string, id: string | null): Promise<Result<{ id: string; version: number }>>;
  getStrategy(userId: string, ref: Ref): Promise<Result<SavedStrategy>>;
  listStrategies(userId: string): Promise<{ id: string; version: number; name: string; createdBy: string }[]>;
  diffStrategies(userId: string, from: Ref, to: Ref): Promise<Result<{ from: string; to: string; changes: Change[] }>>;
  createScenario(userId: string, input: unknown, id: string | null): Promise<Result<{ id: string; version: number }>>;
  getScenario(userId: string, ref: Ref): Promise<Result<SavedScenario>>;
  listScenarios(userId: string): Promise<{ id: string; version: number; name: string }[]>;
  presets(): readonly string[];
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

class Catalog implements CatalogService {
  constructor(
    private readonly strategies: StrategyRepository,
    private readonly scenarios: ScenarioRepository,
    private readonly clock: Clock,
    private readonly random: () => Random,
  ) {}

  validateStrategy(input: unknown): ValidateResult {
    const r = parseStrategy(input);
    return r.ok ? { ok: true } : { ok: false, issues: r.issues, example: r.example };
  }

  strategySchema(): unknown {
    return strategyJsonSchema();
  }

  async createStrategy(userId: string, input: unknown, createdBy: string, id: string | null): Promise<Result<{ id: string; version: number }>> {
    const r = parseStrategy(input);
    if (!r.ok) {
      const first = r.issues[0];
      return fail(appError("invalid_input", first?.message ?? "invalid strategy", { path: first?.path ?? "", fix: "call validate_strategy for every issue and an example" }));
    }
    const sid = id ?? newId("strat", this.random());
    try {
      const version = await this.strategies.insertNextVersion({ id: sid, userId, name: r.strategy.name, specJson: JSON.stringify(input), createdBy, createdAt: this.clock.now() });
      return ok({ id: sid, version });
    } catch {
      return fail(appError("not_found", `no strategy ${sid} in this workspace`, { fix: "omit the id to create a new strategy" }));
    }
  }

  async getStrategy(userId: string, ref: Ref): Promise<Result<SavedStrategy>> {
    const row = await this.strategies.get(userId, ref.id, ref.version);
    if (row === null) return fail(appError("not_found", `no strategy ${ref.id}${ref.version === null ? "" : `@${ref.version}`}`));
    const spec = parseJson(row.specJson);
    const r = parseStrategy(spec);
    if (!r.ok) return fail(appError("internal", `stored strategy ${row.id}@${row.version} no longer parses`));
    return ok({ id: row.id, version: row.version, name: row.name, spec, strategy: r.strategy, createdBy: row.createdBy });
  }

  async listStrategies(userId: string) {
    return (await this.strategies.listLatest(userId)).map((s) => ({ id: s.id, version: s.version, name: s.name, createdBy: s.createdBy }));
  }

  async diffStrategies(userId: string, from: Ref, to: Ref): Promise<Result<{ from: string; to: string; changes: Change[] }>> {
    const a = await this.getStrategy(userId, from);
    if (!a.ok) return a;
    const b = await this.getStrategy(userId, to);
    if (!b.ok) return b;
    return ok({ from: `${a.value.id}@${a.value.version}`, to: `${b.value.id}@${b.value.version}`, changes: diffJson(a.value.spec, b.value.spec) });
  }

  async createScenario(userId: string, input: unknown, id: string | null): Promise<Result<{ id: string; version: number }>> {
    const r = parseScenario(input);
    if (!r.ok) {
      const first = r.issues[0];
      return fail(appError("invalid_input", first?.message ?? "invalid scenario", { path: first?.path ?? "", fix: "see get_guide for the shock types and their fields" }));
    }
    const sid = id ?? newId("scn", this.random());
    try {
      const version = await this.scenarios.insertNextVersion({ id: sid, userId, name: r.name, shocksJson: JSON.stringify(input), createdAt: this.clock.now() });
      return ok({ id: sid, version });
    } catch {
      return fail(appError("not_found", `no scenario ${sid} in this workspace`, { fix: "omit the id to create a new scenario" }));
    }
  }

  async getScenario(userId: string, ref: Ref): Promise<Result<SavedScenario>> {
    const row = await this.scenarios.get(userId, ref.id, ref.version);
    if (row === null) return fail(appError("not_found", `no scenario ${ref.id}${ref.version === null ? "" : `@${ref.version}`}`));
    const spec = parseJson(row.shocksJson);
    const r = parseScenario(spec);
    if (!r.ok) return fail(appError("internal", `stored scenario ${row.id}@${row.version} no longer parses`));
    return ok({ id: row.id, version: row.version, name: row.name, spec, shocks: r.shocks });
  }

  async listScenarios(userId: string) {
    return (await this.scenarios.listLatest(userId)).map((s) => ({ id: s.id, version: s.version, name: s.name }));
  }

  presets(): readonly string[] {
    return PRESETS;
  }
}

export const newCatalogService = (strategies: StrategyRepository, scenarios: ScenarioRepository, clock: Clock, random: () => Random): CatalogService =>
  new Catalog(strategies, scenarios, clock, random);
