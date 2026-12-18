import { describe, expect, it } from "vitest";

import { SqliteAuthStorageProvider } from "../../src/auth/SqliteAuthStorageProvider.js";

describe("SqliteAuthStorageProvider", () => {
  it("keeps the auth_storage entry when an expired collection with the same key is read", async () => {
    const provider = new SqliteAuthStorageProvider(":memory:");

    try {
      await provider.set("shared-key", "storage-value");
      await provider.addToCollection("shared-key", "item-1", -1);

      expect(await provider.getCollection("shared-key")).toEqual([]);
      expect(await provider.get("shared-key")).toBe("storage-value");
    } finally {
      provider.close();
    }
  });

  it("keeps the collection when an expired storage entry with the same key is read", async () => {
    const provider = new SqliteAuthStorageProvider(":memory:");

    try {
      await provider.addToCollection("shared-key", "item-1");
      await provider.set("shared-key", "storage-value", -1);

      expect(await provider.get("shared-key")).toBeNull();
      expect(await provider.getCollection("shared-key")).toEqual(["item-1"]);
    } finally {
      provider.close();
    }
  });
});
