import type { SqlDb } from "../dao/db.js";
import { newProfileDao, type ProfileDao, type ProfileRow } from "../dao/profiles.js";
import type { ProfileFields, Visibility } from "../model/profile.js";

export type { ProfileRow };

export class ProfileRepository {
  private readonly dao: ProfileDao;

  constructor(private readonly db: SqlDb) {
    this.dao = newProfileDao(db);
  }

  get = (userId: string): Promise<ProfileRow | null> => this.dao.get(userId);
  getPublic = (handle: string): Promise<ProfileRow | null> => this.dao.getPublic(handle);
  picture = (userId: string): Promise<string | null> => this.dao.picture(userId);
  publicPicture = (handle: string): Promise<string | null> => this.dao.publicPicture(handle);

  /** Saves the fields sent. "taken" when another account holds the handle: the index decides. */
  async save(userId: string, first: ProfileFields, sent: Partial<ProfileFields>, now: number): Promise<"saved" | "taken"> {
    try {
      await this.dao.save(userId, first, sent, now).run();
      return "saved";
    } catch (e) {
      const holder = typeof sent.handle === "string" ? await this.dao.holderOf(sent.handle) : null;
      if (holder !== null && holder !== userId) return "taken";
      throw e;
    }
  }

  /** False when there is no handle to be public under. */
  setVisibility = async (userId: string, visibility: Visibility, now: number): Promise<boolean> => (await this.dao.setVisibility(userId, visibility, now).run()).meta.changes === 1;

  /** The profile row and the picture together, so a picture never stands without a profile. */
  async putPicture(userId: string, jpeg: string, now: number): Promise<void> {
    await this.db.batch([this.dao.ensure(userId, now), this.dao.putPicture(userId, jpeg, now)]);
  }

  async dropPicture(userId: string): Promise<void> {
    await this.dao.dropPicture(userId).run();
  }
}
