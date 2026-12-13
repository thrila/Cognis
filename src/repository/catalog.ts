import type { SqlDb } from "../dao/db.js";
import { newScenarioDao, type ScenarioDao } from "../dao/scenarios.js";
import { newStrategyDao, type StrategyDao } from "../dao/strategies.js";
import { newTapeFrameDao, type TapeFrameDao } from "../dao/tape-frames.js";
import { newTapeDao, type TapeDao } from "../dao/tapes.js";
import { newTapePoolNameDao, type TapePoolNameDao } from "../dao/tape-pool-names.js";

// Strategies, scenarios and tapes have no multi-table units of work, so their repositories
// are their DAOs (embedded, not forwarded). The read side of tapes joins two DAOs.

export type StrategyRepository = StrategyDao;
export type ScenarioRepository = ScenarioDao;

export interface TapeRepository {
  get: TapeDao["get"];
  list: TapeDao["list"];
  frames: TapeFrameDao["range"];
  lastFrame: TapeFrameDao["last"];
  poolNames: TapePoolNameDao["listByTape"];
}

export const newStrategyRepository = (db: SqlDb): StrategyRepository => newStrategyDao(db);
export const newScenarioRepository = (db: SqlDb): ScenarioRepository => newScenarioDao(db);

export const newTapeRepository = (db: SqlDb): TapeRepository => {
  const tapes = newTapeDao(db);
  const frames = newTapeFrameDao(db);
  const names = newTapePoolNameDao(db);
  return { get: (id) => tapes.get(id), list: () => tapes.list(), frames: (id, from, to) => frames.range(id, from, to), lastFrame: (id) => frames.last(id), poolNames: (id) => names.listByTape(id) };
};
