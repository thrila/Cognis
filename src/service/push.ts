import { z } from "zod";
import { SEVERITIES } from "../core/notify.js";
import { appError, fail, ok, type Result } from "../model/errors.js";
import type { Clock } from "../platform/clock.js";
import { sha256Hex } from "../platform/hash.js";
import { isDeviceKey, isPushEndpoint } from "../platform/web-push.js";
import type { PushDeviceRepository } from "../repository/push-devices.js";

// Browsers that want notifications pushed (SPEC.md "Phone and desktop app (PWA) and push").

export const MAX_DEVICES = 10;
export const DeviceInput = z
  .strictObject({
    endpoint: z.string().refine(isPushEndpoint, "not a push service Cognis knows"),
    p256dh: z.string().max(200),
    auth: z.string().max(100),
    label: z.string().trim().max(60).default("This device"),
    min_severity: z.enum(SEVERITIES).default("notable"),
  })
  .refine((d) => isDeviceKey(d.p256dh, d.auth), { path: ["p256dh"], message: "not a browser's push keys" });
export const EndpointInput = z.strictObject({ endpoint: z.string().max(1_000) });

export class PushService {
  constructor(private readonly d: { devices: PushDeviceRepository; clock: Clock; publicKey: string | null }) {}

  /** The key a browser subscribes with (null: push is off here), and the devices, never their addresses (MN-PH-2). */
  async state(userId: string): Promise<{ key: string | null; devices: { id: string; label: string; created_at: number }[] }> {
    return { key: this.d.publicKey, devices: (await this.d.devices.list(userId)).map((x) => ({ id: x.id, label: x.label, created_at: x.createdAt })) };
  }

  async add(userId: string, i: z.output<typeof DeviceInput>): Promise<Result<unknown>> {
    if (this.d.publicKey === null) return fail(appError("conflict", "push is not set up on this server"));
    const id = await sha256Hex(i.endpoint);
    const added = await this.d.devices.add({ id, userId, endpoint: i.endpoint, p256dh: i.p256dh, auth: i.auth, label: i.label, createdAt: this.d.clock.now() }, i.min_severity, MAX_DEVICES);
    return added ? ok({ id }) : fail(appError("limit_reached", `at most ${String(MAX_DEVICES)} devices`, { fix: "turn push off on one you no longer use" }));
  }

  async remove(userId: string, i: z.output<typeof EndpointInput>): Promise<Result<unknown>> {
    return ok({ removed: await this.d.devices.remove(userId, await sha256Hex(i.endpoint)) });
  }
}
