import { newAgentDao, type AgentDao, type AgentRow } from "../dao/agents.js";
import type { SqlDb } from "../dao/db.js";

export type { AgentRow } from "../dao/agents.js";

/** Which agents have connected, and with which key. */
export class AgentRepository {
  private readonly dao: AgentDao;
  constructor(db: SqlDb) {
    this.dao = newAgentDao(db);
  }
  see = async (row: AgentRow): Promise<void> => {
    await this.dao.see(row).run();
  };
  touch = async (keyId: string, name: string, at: number): Promise<void> => {
    await this.dao.touch(keyId, name, at).run();
  };
  latest = (keyId: string): Promise<AgentRow | null> => this.dao.latest(keyId);
  list = (userId: string, limit: number): Promise<AgentRow[]> => this.dao.listByUser(userId, limit);
}
