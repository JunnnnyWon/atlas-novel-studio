import { describe, expect, it } from "vitest";
import { atlasProject, generateExportMarkdownContract } from "./atlas-engine";
import { renderExportDocument } from "./atlas-document-renderer";

describe("atlas document renderer", () => {
  it("renders the export markdown contract as a PDF buffer", () => {
    const contract = generateExportMarkdownContract(atlasProject, {
      selectedDraft: "작가 선택 원고"
    });

    const rendered = renderExportDocument(contract, "pdf");

    expect(rendered.format).toBe("pdf");
    expect(rendered.contentType).toBe("application/pdf");
    expect(rendered.filename).toMatch(/atlas-submission-package\.pdf$/);
    expect(rendered.body.subarray(0, 8).toString("utf8")).toBe("%PDF-1.4");
  });

  it("renders the export markdown contract as a DOCX package with document XML", () => {
    const contract = generateExportMarkdownContract(atlasProject, {
      selectedDraft: "작가 선택 원고"
    });

    const rendered = renderExportDocument(contract, "docx");
    const raw = rendered.body.toString("utf8");

    expect(rendered.format).toBe("docx");
    expect(rendered.contentType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(rendered.filename).toMatch(/atlas-submission-package\.docx$/);
    expect(rendered.body.subarray(0, 2).toString("utf8")).toBe("PK");
    expect(raw).toContain("[Content_Types].xml");
    expect(raw).toContain("word/document.xml");
    expect(raw).toContain("작가 선택 원고");
  });
});
