import type { SqlDb } from "../dao/db.js";
import { newGrowthDao, type CohortRow, type GrowthDao, type VisitRow } from "../dao/growth.js";

export { DAY_MS, type CohortRow, type VisitRow } from "../dao/growth.js";

/** The numbers about growth: visit totals and the funnel. */
export class GrowthRepository {
  private readonly dao: GrowthDao;
  constructor(db: SqlDb) {
    this.dao = newGrowthDao(db);
  }
  count = async (day: number, page: string, source: string, device: string, named: number): Promise<void> => {
    await this.dao.count(day, page, source, device, named).run();
  };
  visits = (fromDay: number, toDay: number): Promise<VisitRow[]> => this.dao.visits(fromDay, toDay);
  cohort = (from: number, to: number, now: number): Promise<CohortRow[]> => this.dao.cohort(from, to, now);
}
