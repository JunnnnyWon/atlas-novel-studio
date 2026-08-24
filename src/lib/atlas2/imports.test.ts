import { describe, expect, it } from "vitest";
import { encodeImportTargetIds, MAX_IMPORT_BYTES, MAX_IMPORT_FILES, splitImportTargetIds, validateImportItems } from "./imports";

const hash = "a".repeat(64);
const item = (order: number, overrides: Partial<Parameters<typeof validateImportItems>[0][number]> = {}) => ({
  filename: `작품_${order + 1}화.txt`, title: `${order + 1}화`, size: 10, contentType: "text/plain",
  sha256: hash, order, ...overrides,
});

describe("Atlas2 batch import validation", () => {
  it("accepts fifty ordered TXT, MD, and DOCX items", () => {
    const items = Array.from({ length: MAX_IMPORT_FILES }, (_, index) => item(index, {
      filename: `작품_${index + 1}화.${["txt", "md", "docx"][index % 3]}`,
    }));
    expect(validateImportItems(items)).toBe(500);
  });

  it("rejects unsupported files, duplicate order, and malformed hashes", () => {
    expect(() => validateImportItems([item(0, { filename: "원고.hwp" })])).toThrow("PDF 또는 HWPX");
    expect(validateImportItems([item(0, { filename: "원고.pdf" })])).toBe(10);
    expect(validateImportItems([item(0, { filename: "원고.hwpx" })])).toBe(10);
    expect(() => validateImportItems([item(0), item(0)])).toThrow("순서");
    expect(() => validateImportItems([item(0, { sha256: "bad" })])).toThrow("해시");
  });

  it("rejects more than fifty files and more than 200MB", () => {
    expect(() => validateImportItems(Array.from({ length: MAX_IMPORT_FILES + 1 }, (_, index) => item(index)))).toThrow("50개");
    expect(() => validateImportItems([item(0, { size: MAX_IMPORT_BYTES }), item(1, { size: 1 })])).toThrow("200MB");
  });

  it("stores every split chapter id so analysis can cover 2화 이후", () => {
    expect(encodeImportTargetIds(["ch_a", "ch_b", "ch_c"])).toBe("ch_a,ch_b,ch_c");
    expect(splitImportTargetIds("ch_a,ch_b")).toEqual(["ch_a", "ch_b"]);
    expect(splitImportTargetIds("ch_a")).toEqual(["ch_a"]);
  });
});
