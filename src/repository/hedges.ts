import { z } from "zod";
import type { SqlDb } from "../dao/db.js";
import { parseRow, parseRows } from "../dao/rows.js";

// Paper hedges in D1. Opening writes the hedge and what it covers in one batch, and only if no paper
// order was filled since the caller looked; every later write is guarded by the revision it was read at.

const Big = z.string().regex(/^-?\d{1,40}$/).transform(BigInt);
const Row = z
  .object({
    id: z.string(), user_id: z.string(), symbol: z.string(), side: z.enum(["long", "short"]), size: Big, entry: Big, fee_open: Big, loss_limit: Big, funding: Big, mark: Big, marked_at: z.number().int(), funded_at: z.number().int(),
    pnl: Big, status: z.enum(["open", "closed"]), reason: z.string().nullable(), exit: Big.nullable(), told: z.number().int(), rev: z.number().int(), opened_at: z.number().int(), closed_at: z.number().int().nullable(),
  })
  .transform((r) => ({
    id: r.id, userId: r.user_id, symbol: r.symbol, side: r.side, size: r.size, entry: r.entry, feeOpen: r.fee_open, lossLimit: r.loss_limit, funding: r.funding, mark: r.mark, markedAt: r.marked_at, fundedAt: r.funded_at,
    pnl: r.pnl, status: r.status, reason: r.reason, exit: r.exit, told: r.told === 1, rev: r.rev, openedAt: r.opened_at, closedAt: r.closed_at,
  }));
export type HedgeRow = z.output<typeof Row>;
export interface Cover {
  readonly deployment: string;
  /** The trade it covers: a later one in the same run is not this one. */
  readonly trade: string;
  readonly shareBps: number;
}
const Run = z
  .object({ id: z.string(), mode: z.enum(["paper", "sandbox", "live"]), name: z.string().nullable(), symbol: z.string().nullable(), program_json: z.string(), policy_json: z.string(), state_json: z.string() })
  .transform((r) => ({ id: r.id, mode: r.mode, name: r.name ?? r.id, symbol: r.symbol ?? "", programJson: r.program_json, policyJson: r.policy_json, stateJson: r.state_json }));
export type RunRow = z.output<typeof Run>;
const CoverRow = z.object({ hedge_id: z.string(), deployment_id: z.string(), trade: z.string(), share_bps: z.number().int(), status: z.string(), state_json: z.string(), program_json: z.string(), policy_json: z.string() });
const Count = z.object({ n: z.number().int() });
const FILLS = "SELECT COUNT(*) FROM execution_orders o JOIN deployments d ON d.id = o.deployment_id WHERE d.user_id = ? AND d.mode = 'paper' AND o.status = 'filled'";

export class HedgeRepository {
  constructor(private readonly db: SqlDb) {}

  /** Paper fills so far. What a person holds on paper changes only when this does. */
  fills = async (userId: string): Promise<number> => parseRow("execution_orders", Count, await this.db.prepare(`SELECT (${FILLS}) AS n`).bind(userId).first()).n;
  runs = async (userId: string): Promise<RunRow[]> =>
    parseRows("deployments", Run, (await this.db.prepare("SELECT d.id, d.mode, p.name, p.symbol, d.program_json, d.policy_json, d.state_json FROM deployments d LEFT JOIN playbooks p ON p.id = d.playbook_id AND p.version = d.playbook_version WHERE d.user_id = ? AND d.status IN ('active', 'stopping') ORDER BY d.created_at, d.id").bind(userId).all()).results);
  /** The newest few; an open one comes first. */
  list = async (userId: string, limit = 10): Promise<HedgeRow[]> => parseRows("hedges", Row, (await this.db.prepare("SELECT * FROM hedges WHERE user_id = ? ORDER BY status = 'open' DESC, opened_at DESC, id LIMIT ?").bind(userId, limit).all()).results);
  due = async (now: number, limit: number): Promise<HedgeRow[]> => parseRows("hedges", Row, (await this.db.prepare("SELECT * FROM hedges WHERE status = 'open' AND next_at <= ? ORDER BY next_at LIMIT ?").bind(now, limit).all()).results);
  running = async (): Promise<boolean> => (await this.db.prepare("SELECT 1 AS x FROM hedges WHERE status = 'open' LIMIT 1").first()) !== null;
  covers = async (hedgeId: string): Promise<(Cover & { readonly running: boolean; readonly stateJson: string; readonly programJson: string; readonly policyJson: string })[]> =>
    parseRows("hedge_covers", CoverRow, (await this.db.prepare("SELECT c.*, d.status, d.state_json, d.program_json, d.policy_json FROM hedge_covers c JOIN deployments d ON d.id = c.deployment_id WHERE c.hedge_id = ? ORDER BY c.deployment_id").bind(hedgeId).all()).results).map((r) => ({ deployment: r.deployment_id, trade: r.trade, shareBps: r.share_bps, running: r.status === "active" || r.status === "stopping", stateJson: r.state_json, programJson: r.program_json, policyJson: r.policy_json }));
  /** Every hedge that ever covered this run, with the run's part of it. */
  carriedBy = async (deploymentId: string): Promise<(HedgeRow & { readonly shareBps: number })[]> => {
    const { results } = await this.db.prepare("SELECT h.*, c.share_bps FROM hedge_covers c JOIN hedges h ON h.id = c.hedge_id WHERE c.deployment_id = ?").bind(deploymentId).all();
    const shares = parseRows("hedge_covers", z.object({ share_bps: z.number().int() }), results);
    return parseRows("hedges", Row, results).map((h, i) => ({ ...h, shareBps: shares[i]?.share_bps ?? 0 }));
  };

  /** False when one is already open, or what the person holds has changed since `fills` was read. */
  async open(h: Pick<HedgeRow, "id" | "userId" | "symbol" | "side" | "size" | "entry" | "feeOpen" | "lossLimit" | "mark" | "pnl" | "openedAt">, covers: readonly Cover[], fills: number): Promise<boolean> {
    const [first] = await this.db.batch([
      this.db
        .prepare(`INSERT INTO hedges (id, user_id, symbol, side, size, entry, fee_open, loss_limit, funding, mark, marked_at, funded_at, pnl, status, next_at, opened_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, '0', ?, ?, ?, ?, 'open', ?, ? WHERE NOT EXISTS (SELECT 1 FROM hedges WHERE user_id = ? AND status = 'open') AND (${FILLS}) = ?`)
        .bind(h.id, h.userId, h.symbol, h.side, h.size.toString(), h.entry.toString(), h.feeOpen.toString(), h.lossLimit.toString(), h.mark.toString(), h.openedAt, h.openedAt, h.pnl.toString(), h.openedAt, h.openedAt, h.userId, h.userId, fills),
      ...covers.map((c) => this.db.prepare("INSERT INTO hedge_covers (hedge_id, deployment_id, trade, share_bps) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM hedges WHERE id = ?)").bind(h.id, c.deployment, c.trade, c.shareBps, h.id)),
    ]);
    return first?.meta.changes === 1;
  }

  /** False when someone else wrote first; nothing is then changed. */
  async write(h: Pick<HedgeRow, "id" | "rev">, w: { readonly funding: bigint; readonly fundedAt: number; readonly mark: bigint; readonly pnl: bigint; readonly at: number; readonly nextAt: number; readonly told: boolean; readonly end: { readonly reason: string; readonly exit: bigint } | null }): Promise<boolean> {
    const r = await this.db
      .prepare("UPDATE hedges SET funding = ?, funded_at = ?, mark = ?, marked_at = ?, pnl = ?, next_at = ?, told = ?, status = ?, reason = ?, exit = ?, closed_at = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND status = 'open'")
      .bind(w.funding.toString(), w.fundedAt, w.mark.toString(), w.at, w.pnl.toString(), w.nextAt, w.told ? 1 : 0, w.end === null ? "open" : "closed", w.end?.reason ?? null, w.end?.exit.toString() ?? null, w.end === null ? null : w.at, h.id, h.rev)
      .run();
    return r.meta.changes === 1;
  }
}
