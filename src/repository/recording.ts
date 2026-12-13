import type { SqlDb } from "../dao/db.js";
import { newTapePoolNameDao, type PoolNameRow, type TapePoolNameDao } from "../dao/tape-pool-names.js";
import { newTapeGapDao, type GapRow, type TapeGapDao } from "../dao/tape-gaps.js";
import { newTapeFrameDao, type FrameRow, type TapeFrameDao } from "../dao/tape-frames.js";
import { newTapeDao, type TapeDao, type TapeRow } from "../dao/tapes.js";
import { newTradeDao, type TradeDao, type TradeRow } from "../dao/trades.js";

export type { GapRow } from "../dao/tape-gaps.js";
export type { PoolNameRow } from "../dao/tape-pool-names.js";
export type { TradeRow } from "../dao/trades.js";

// What the tape recorder writes. Every write is an insert that keeps an existing row as it
// was (MN-TR-1: append-only). One second is one unit of work: its trades and its frame go in
// one D1 batch, so a crash never leaves a frame without the trades it was built from.

export interface RecordingRepository {
  /** A new tape and its pools' names, in one batch: a tape never exists without the names it started with. */
  start(row: TapeRow, names?: readonly PoolNameRow[]): Promise<void>;
  tape: TapeDao["get"];
  /** One closed second: its trades and its frame (null when no frame could be built). */
  appendSecond(tapeId: string, trades: readonly TradeRow[], frame: FrameRow | null): Promise<void>;
  /** REST backfill: trades only; duplicates of streamed ones are kept as they were (MN-TR-5). */
  backfill(trades: readonly TradeRow[]): Promise<void>;
  addGap(row: GapRow): Promise<void>;
  finish(tapeId: string, endedAt: number, r2Key: string | null): Promise<void>;
  trades: TradeDao["listByTape"];
  gaps: TapeGapDao["listByTape"];
  frames: TapeFrameDao["range"];
  lastFrame: TapeFrameDao["last"];
}

class Recording implements RecordingRepository {
  private readonly tapes: TapeDao;
  private readonly frameDao: TapeFrameDao;
  private readonly tradeDao: TradeDao;
  private readonly gapDao: TapeGapDao;
  private readonly nameDao: TapePoolNameDao;

  constructor(private readonly db: SqlDb) {
    this.tapes = newTapeDao(db);
    this.frameDao = newTapeFrameDao(db);
    this.tradeDao = newTradeDao(db);
    this.gapDao = newTapeGapDao(db);
    this.nameDao = newTapePoolNameDao(db);
  }

  tape: TapeDao["get"] = (id) => this.tapes.get(id);
  trades: TradeDao["listByTape"] = (id) => this.tradeDao.listByTape(id);
  gaps: TapeGapDao["listByTape"] = (id) => this.gapDao.listByTape(id);
  frames: TapeFrameDao["range"] = (id, from, to) => this.frameDao.range(id, from, to);
  lastFrame: TapeFrameDao["last"] = (id) => this.frameDao.last(id);

  async start(row: TapeRow, names: readonly PoolNameRow[] = []): Promise<void> {
    await this.db.batch([this.tapes.insert(row), ...names.map((n) => this.nameDao.insert(n))]);
  }

  async appendSecond(tapeId: string, trades: readonly TradeRow[], frame: FrameRow | null): Promise<void> {
    const statements = trades.map((t) => this.tradeDao.insert(t));
    if (frame !== null) statements.push(this.frameDao.insertWhileRecording(tapeId, frame));
    if (statements.length > 0) await this.db.batch(statements);
  }

  async backfill(trades: readonly TradeRow[]): Promise<void> {
    if (trades.length > 0) await this.db.batch(trades.map((t) => this.tradeDao.insert(t)));
  }

  async addGap(row: GapRow): Promise<void> {
    await this.gapDao.insertWhileRecording(row).run();
  }

  async finish(tapeId: string, endedAt: number, r2Key: string | null): Promise<void> {
    await this.tapes.finish(tapeId, endedAt, r2Key).run();
  }
}

export const newRecordingRepository = (db: SqlDb): RecordingRepository => new Recording(db);
