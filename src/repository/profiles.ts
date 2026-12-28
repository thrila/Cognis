import type { SqlDb } from "../dao/db.js";
import { newProfileDao, type ProfileDao, type ProfileRow } from "../dao/profiles.js";

export type { ProfileRow };

export class ProfileRepository {
  private readonly dao: ProfileDao;

  constructor(db: SqlDb) {
    this.dao = newProfileDao(db);
  }

  get(userId: string): Promise<ProfileRow | null> {
    return this.dao.get(userId);
  }

  async save(row: ProfileRow): Promise<void> {
    await this.dao.upsert(row);
  }
}
