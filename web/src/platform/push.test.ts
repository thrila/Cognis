import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { onIos, wayOf } from "./install.js";
import { deviceName, keyBytes } from "./push.js";

describe("this device", () => {
  it("has a name people know it by", () => {
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36")).toBe("Chrome on Mac");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0) Chrome/141.0 Safari/537.36 Edg/141.0")).toBe("Edge on Windows");
    expect(deviceName("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/141.0 Mobile/15E148 Safari/604.1")).toBe("Chrome on iPad");
    // The server takes 60 characters at most.
    fc.assert(fc.property(fc.string(), (s) => deviceName(s).length <= 60 && deviceName(s).length > 0));
  });
  it("tells an iPad from a Mac by touch", () => {
    expect([onIos("iPhone", 5), onIos("Macintosh", 5), onIos("Macintosh", 0), onIos("Android", 5)]).toEqual([true, true, false, false]);
  });
  it("says how this browser installs the app", () => {
    const at = { installed: false, asks: false, agent: "Macintosh Version/18.0 Safari/605.1", touches: 0 };
    expect(wayOf(at)).toBe("mac");
    expect(wayOf({ ...at, touches: 5 })).toBe("ios");
    expect(wayOf({ ...at, asks: true })).toBe("ask");
    expect(wayOf({ ...at, asks: true, installed: true })).toBe("done");
    expect(wayOf({ ...at, agent: "Macintosh Chrome/141.0 Safari/537.36" })).toBe("menu");
    expect(wayOf({ ...at, agent: "Windows NT 10.0 Firefox/140" })).toBe("menu");
    // Invariant: an installed app is never offered again, and a browser that can ask always does.
    fc.assert(fc.property(fc.string(), fc.nat(), fc.boolean(), (agent, touches, asks) => {
      expect(wayOf({ installed: true, asks, agent, touches })).toBe("done");
      expect(wayOf({ installed: false, asks: true, agent, touches })).toBe("ask");
    }));
  });
  // Every key reads back as the bytes it was written from.
  it("reads a server key", () => {
    fc.assert(fc.property(fc.uint8Array({ minLength: 1, maxLength: 80 }), (bytes) => {
      expect([...keyBytes(Buffer.from(bytes).toString("base64url"))]).toEqual([...bytes]);
    }));
  });
});
