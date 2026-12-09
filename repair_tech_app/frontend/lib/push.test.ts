import {describe, expect, it} from "vitest";
import {keyBytes} from "./push";

describe("keyBytes", () => {
  it("decodes a base64url VAPID key without padding", () => {
    // base64url: "-" and "_" for "+" and "/", and no "=" padding.
    expect([...keyBytes("-_8")]).toEqual([0xfb, 0xff]);
    expect([...keyBytes("AQID")]).toEqual([1, 2, 3]);
  });

  it("gives a P-256 public key its 65 bytes", () => {
    const key = "B" + "A".repeat(86);
    expect(keyBytes(key)).toHaveLength(65);
  });
});
