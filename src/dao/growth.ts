import { z } from "zod";
import type { SqlDb, SqlStatement } from "./db.js";
import { parseRows } from "./rows.js";

// Visit totals (migrations/0027_growth.sql) and the funnel, read from the tables that already hold it.

export const DAY_MS = 24 * 60 * 60_000;

export interface VisitRow {
  day: number;
  source: string;
  count: number;
}
const Visit = z.object({ day: z.number().int(), source: z.string(), count: z.number().int() });

/** Accounts of one source and one sign-up week, and how many of them took each step. */
export interface CohortRow {
  source: string | null;
  /** The UTC day number of the Monday the week starts on. */
  week: number;
  signedUp: number;
  agent: number;
  tested: number;
  validated: number;
  paper: number;
  /** Old enough to have had all of week 2. */
  week2Of: number;
  week2: number;
}
const Cohort = z
  .object({ source: z.string().nullable(), week: z.number().int(), signed_up: z.number().int(), agent: z.number().int(), tested: z.number().int(), validated: z.number().int(), paper: z.number().int(), week2_of: z.number().int(), week2: z.number().int() })
  .transform((r): CohortRow => ({ source: r.source, week: r.week, signedUp: r.signed_up, agent: r.agent, tested: r.tested, validated: r.validated, paper: r.paper, week2Of: r.week2_of, week2: r.week2 }));

const WEEK2_FROM = 7 * DAY_MS;
const WEEK2_TO = 14 * DAY_MS;

// One row per account, each step an EXISTS, so an account counts once however much it did (MN-GR-5).
//   agent:     `agents`, an agent that connected with one of its keys.
//   tested:    `playbook_tests` (a backtest of a saved version) or `runs` (a simulation on a tape).
//   validated: `playbook_proofs` with passed = 1.
//   paper:     `deployments` or `hunts` (Pump.fun) with mode 'paper'.
//   back:      a run, backtest, deployment or Pump.fun strategy made 7 to 14 days after sign-up
//              (`playbook_tests.last_at` too: the same test run again only moves that).
const within = (column: string): string => `(${column} >= u.created_at + ${String(WEEK2_FROM)} AND ${column} < u.created_at + ${String(WEEK2_TO)})`;
const COHORT = `
SELECT source, day - ((day + 3) % 7) AS week, COUNT(*) AS signed_up, SUM(agent) AS agent, SUM(tested) AS tested,
  SUM(validated) AS validated, SUM(paper) AS paper, SUM(old) AS week2_of, SUM(old AND back) AS week2
FROM (
  SELECT u.first_source AS source, u.created_at / ${String(DAY_MS)} AS day, u.created_at <= ?1 - ${String(WEEK2_TO)} AS old,
    EXISTS (SELECT 1 FROM agents a WHERE a.user_id = u.id) AS agent,
    (EXISTS (SELECT 1 FROM playbook_tests t WHERE t.user_id = u.id) OR EXISTS (SELECT 1 FROM runs r WHERE r.user_id = u.id)) AS tested,
    EXISTS (SELECT 1 FROM playbook_proofs p WHERE p.user_id = u.id AND p.passed = 1) AS validated,
    (EXISTS (SELECT 1 FROM deployments d WHERE d.user_id = u.id AND d.mode = 'paper') OR EXISTS (SELECT 1 FROM hunts h WHERE h.user_id = u.id AND h.mode = 'paper')) AS paper,
    (EXISTS (SELECT 1 FROM runs r WHERE r.user_id = u.id AND ${within("r.created_at")})
      OR EXISTS (SELECT 1 FROM playbook_tests t WHERE t.user_id = u.id AND (${within("t.created_at")} OR ${within("t.last_at")}))
      OR EXISTS (SELECT 1 FROM deployments d WHERE d.user_id = u.id AND ${within("d.created_at")})
      OR EXISTS (SELECT 1 FROM hunts h WHERE h.user_id = u.id AND ${within("h.created_at")})) AS back
  FROM users u WHERE u.created_at >= ?2 AND u.created_at <= ?3
)
GROUP BY source, week`;

export interface GrowthDao {
  /**
   * Plus one. One statement, so two at once cannot pass the cap: a source the day has not seen is
   * kept only while the day has fewer than `named` of them, and counts as "other" after that.
   */
  count(day: number, page: string, source: string, device: string, named: number): SqlStatement;
  visits(fromDay: number, toDay: number): Promise<VisitRow[]>;
  /** Accounts made between `from` and `to`, both included. */
  cohort(from: number, to: number, now: number): Promise<CohortRow[]>;
}

class Growth implements GrowthDao {
  constructor(private readonly db: SqlDb) {}

  count(day: number, page: string, source: string, device: string, named: number): SqlStatement {
    return this.db
      .prepare(
        `INSERT INTO visits (day, page, source, device, count)
         VALUES (?1, ?2, CASE
           WHEN ?3 IN ('direct', 'other') OR EXISTS (SELECT 1 FROM visits WHERE day = ?1 AND source = ?3)
             OR (SELECT COUNT(DISTINCT source) FROM visits WHERE day = ?1 AND source NOT IN ('direct', 'other')) < ?5
           THEN ?3 ELSE 'other' END, ?4, 1)
         ON CONFLICT (day, page, source, device) DO UPDATE SET count = count + 1`,
      )
      .bind(day, page, source, device, named);
  }

  async visits(fromDay: number, toDay: number): Promise<VisitRow[]> {
    const { results } = await this.db.prepare("SELECT day, source, SUM(count) AS count FROM visits WHERE day >= ? AND day <= ? GROUP BY day, source").bind(fromDay, toDay).all();
    return parseRows("visits", Visit, results);
  }

  async cohort(from: number, to: number, now: number): Promise<CohortRow[]> {
    const { results } = await this.db.prepare(COHORT).bind(now, from, to).all();
    return parseRows("users", Cohort, results);
  }
}

export const newGrowthDao = (db: SqlDb): GrowthDao => new Growth(db);
