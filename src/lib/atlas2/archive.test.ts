import { describe, expect, it } from "vitest";
import { ARCHIVE_RESTORE_MS, isArchiveRestorable } from "./archive";

describe("archive restore window", () => {
  it("allows restore within 30 days and rejects older archives", () => {
    const now = 1_700_000_000_000;
    expect(isArchiveRestorable(now - ARCHIVE_RESTORE_MS + 1, now)).toBe(true);
    expect(isArchiveRestorable(now - ARCHIVE_RESTORE_MS, now)).toBe(false);
    expect(isArchiveRestorable(undefined, now)).toBe(false);
  });
});
