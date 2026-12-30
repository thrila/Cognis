import { z } from "zod";
import { BacktestRecord } from "../core/record.js";
import { fail, ok, type Result } from "../model/errors.js";
import { idSchema, versionedRef } from "../model/ids.js";
import type { ExecutionRepository, TestHeadRow } from "../repository/execution.js";
import type { EvidenceService } from "./evidence.js";
import { notFound, TestSummary } from "./execution.js";

// The versions of a strategy and every backtest each had (SPEC.md "Locked phases"). Reads only: a
// replay runs a kept record again and says whether it still gives the same, and keeps nothing (MN-LP-4).

export const HistoryInput = z.strictObject({ playbook: versionedRef("play") });
export const OpenTestInput = z.strictObject({ test: idSchema("test"), replay: z.boolean().default(false) });

const headView = (t: TestHeadRow) => ({ id: t.id, playbook: `${t.playbookId}@${String(t.version)}`, program: t.program, at: t.lastAt, first_at: t.createdAt, times: t.times, replayable: t.replayable, fingerprint: t.fingerprint, ...TestSummary.parse(JSON.parse(t.summaryJson)) });

export class HistoryService {
  constructor(
    private readonly playbooks: Pick<ExecutionRepository["playbooks"], "versions" | "tests" | "proofs" | "test">,
    private readonly evidence: Pick<EvidenceService, "check">,
  ) {}

  /** Every version, newest first, or the one asked for, with where it stands and what was tried on it. */
  async versions(userId: string, i: z.output<typeof HistoryInput>): Promise<Result<unknown>> {
    const { id, version } = i.playbook;
    const [rows, tests, proofs] = await Promise.all([this.playbooks.versions(userId, id), this.playbooks.tests(userId, id), this.playbooks.proofs(userId, id)]);
    const wanted = rows.filter((r) => version === null || r.version === version);
    if (wanted.length === 0) return fail(notFound("playbook", "list_playbooks shows yours"));
    return ok({
      id,
      versions: wanted.map((r) => ({
        playbook: `${r.id}@${String(r.version)}`,
        version: r.version,
        name: r.name,
        stage: r.stage,
        created_by: r.createdBy,
        created_at: r.createdAt,
        tests: tests.filter((t) => t.version === r.version).map(headView),
        validations: proofs.filter((p) => p.version === r.version).map((p) => ({ proof: p.id, at: p.createdAt, program: p.program, passed: p.passed })),
      })),
    });
  }

  /** One kept backtest as it was shown, and run again when asked. */
  async open(userId: string, i: z.output<typeof OpenTestInput>): Promise<Result<unknown>> {
    const t = await this.playbooks.test(userId, i.test);
    if (t === null) return fail(notFound("test", "list_backtests shows yours"));
    const result = z.looseObject({}).parse(JSON.parse(t.resultJson));
    const shown = { ...result, test: headView(t) };
    if (!i.replay) return ok({ ...shown, replay: null });
    if (t.recordJson === null) return ok({ ...shown, replay: { same: false, why: "This test was too long to keep a record of, so it can be read but not replayed." } });
    const again = await this.evidence.check({ record: BacktestRecord.parse(JSON.parse(t.recordJson)) });
    return again.ok ? ok({ ...shown, replay: again.value }) : again;
  }
}
