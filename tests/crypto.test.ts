import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../src/lib/crypto";

const key = "a".repeat(64);

describe("credential encryption", () => {
  it("round-trips AES-256-GCM ciphertext", async () => {
    const encrypted = await encryptSecret("odoo-api-key", key);
    expect(encrypted).not.toContain("odoo-api-key");
    await expect(decryptSecret(encrypted, key)).resolves.toBe("odoo-api-key");
  });

  it("fails closed for a different encryption key", async () => {
    const encrypted = await encryptSecret("secret", key);
    await expect(decryptSecret(encrypted, "b".repeat(64))).rejects.toThrow();
  });

  it("rejects malformed key material", async () => {
    await expect(encryptSecret("secret", "short")).rejects.toThrow();
  });
});
