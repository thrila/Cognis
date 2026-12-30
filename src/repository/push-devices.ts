import { newChannelDao } from "../dao/channels.js";
import type { SqlDb } from "../dao/db.js";
import { PushDeviceDao, type PushDevice } from "../dao/push-devices.js";

export type { PushDevice } from "../dao/push-devices.js";

/** Browsers that asked for push, and the user's push channel, which exists while they do. */
export class PushDeviceRepository {
  private readonly dao: PushDeviceDao;
  constructor(private readonly db: SqlDb) {
    this.dao = new PushDeviceDao(db);
  }
  list = (userId: string): Promise<PushDevice[]> => this.dao.list(userId);

  /** False when the user already has `max` other devices. */
  async add(d: PushDevice, minSeverity: "info" | "notable" | "urgent", max: number): Promise<boolean> {
    if ((await this.dao.upsertIfRoom(d, max).run()).meta.changes !== 1) return false;
    // A crash here leaves a device no channel points at: nothing is sent, and turning push on again mends it.
    await newChannelDao(this.db).upsert({ userId: d.userId, kind: "push", target: d.userId, secret: null, minSeverity, createdAt: d.createdAt }).run();
    return true;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const [gone] = await this.db.batch([this.dao.remove(userId, id), this.dao.channelIfEmpty(userId)]);
    return gone?.meta.changes === 1;
  }
}
