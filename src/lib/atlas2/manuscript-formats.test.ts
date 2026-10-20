import { describe, expect, it } from "vitest";
import {
  incomingManuscriptAssignment,
  isLegacyHwpFilename,
  manuscriptFormatError,
  resolveIncomingManuscriptHandler,
} from "./manuscript-formats";

describe("manuscript upload routing", () => {
  it("sends a single dropped file to the sync path even when multiple is enabled", () => {
    expect(incomingManuscriptAssignment(true, 1)).toBe("file");
    expect(incomingManuscriptAssignment(true, 2)).toBe("files");
    expect(incomingManuscriptAssignment(false, 1)).toBe("file");
    expect(incomingManuscriptAssignment(false, 2)).toBe("reject-multiple");
  });

  it("routes a single file to onFiles when the dropzone has no onFile handler", () => {
    expect(resolveIncomingManuscriptHandler(true, 1, { files: true })).toBe("files");
    expect(resolveIncomingManuscriptHandler(true, 1, { file: true, files: true })).toBe("file");
    expect(resolveIncomingManuscriptHandler(true, 2, { file: true, files: true })).toBe("files");
    expect(resolveIncomingManuscriptHandler(false, 1, { files: true })).toBe("files");
  });

  it("explains how to convert leftover HWP files", () => {
    expect(isLegacyHwpFilename("원고.hwp")).toBe(true);
    expect(isLegacyHwpFilename("원고.hwpx")).toBe(false);
    expect(manuscriptFormatError("원고.hwp")).toContain("HWPX'로 골라 저장");
    expect(manuscriptFormatError("원고.txt")).toContain("TXT, MD, DOCX, PDF, HWPX");
  });
});
