import { describe, expect, it } from "vitest";
import { importUploadedText, planUploadedTextImport } from "./atlas-upload";
import { deflateRawSync } from "node:zlib";

function dosDateTime() {
  return { date: 0, time: 0 };
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries: Array<{ name: string; content: string }>): ArrayBuffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const { date, time } = dosDateTime();

  entries.forEach((entry) => {
    const name = Buffer.from(entry.name, "utf8");
    const content = Buffer.from(entry.content, "utf8");
    const compressed = deflateRawSync(content);
    const crc = crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  });

  const centralDirectory = Buffer.concat(centralParts);
  const localFiles = Buffer.concat(localParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localFiles.length, 16);
  end.writeUInt16LE(0, 20);

  const zip = Buffer.concat([localFiles, centralDirectory, end]);
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
}

describe("atlas upload import", () => {
  it("imports a text file-like upload using the file name as the default label", async () => {
    const analysis = await importUploadedText({
      name: "서준_지식상태.txt",
      type: "text/plain",
      size: 51,
      text: async () => "강서준은 6화까지 회귀 사실을 모른다."
    });

    expect(analysis.source.label).toBe("서준_지식상태.txt");
    expect(analysis.candidates).toHaveLength(1);
    expect(analysis.candidates[0]?.subject).toBe("강서준");
  });

  it("rejects empty uploaded text before extraction", async () => {
    await expect(
      importUploadedText({
        name: "empty.txt",
        type: "text/plain",
        size: 0,
        text: async () => "   "
      })
    ).rejects.toThrow("Uploaded text is empty");
  });

  it("rejects uploaded text over the configured byte limit before extraction", async () => {
    let read = false;

    await expect(
      importUploadedText(
        {
          name: "huge.txt",
          type: "text/plain",
          size: 11,
          text: async () => {
            read = true;
            return "검은 반지는 재단 기록실 출입 권한이다.";
          }
        },
        undefined,
        { maxBytes: 10 }
      )
    ).rejects.toThrow("Uploaded text exceeds max source size");

    expect(read).toBe(false);
  });

  it("rejects uploaded text over the configured byte limit after extraction", async () => {
    await expect(
      importUploadedText(
        {
          name: "unicode.txt",
          type: "text/plain",
          text: async () => "가나다"
        },
        undefined,
        { maxBytes: 8 }
      )
    ).rejects.toThrow("Uploaded text exceeds max source size");
  });

  it("imports docx uploads by extracting document XML text", async () => {
    const docx = makeZip([
      {
        name: "word/document.xml",
        content: "<w:document><w:body><w:p><w:r><w:t>검은 반지는 재단 기록실 출입 권한이다.</w:t></w:r></w:p></w:body></w:document>"
      }
    ]);

    const analysis = await importUploadedText({
      name: "synopsis.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: docx.byteLength,
      arrayBuffer: async () => docx,
      text: async () => {
        throw new Error("docx import should not use File.text()");
      }
    });

    expect(analysis.source.label).toBe("synopsis.docx");
    expect(analysis.source.text).toContain("검은 반지는 재단 기록실 출입 권한이다");
    expect(analysis.candidates[0]?.subject).toBe("검은 반지");
    expect(analysis.source.spans?.[0]?.rightsStatus).toBe("user_uploaded");
  });

  it("imports hwpx uploads by extracting section XML text", async () => {
    const hwpx = makeZip([
      {
        name: "Contents/section0.xml",
        content: "<hp:body><hp:p><hp:t>강서준은 6화까지 회귀 사실을 모른다.</hp:t></hp:p></hp:body>"
      }
    ]);

    const analysis = await importUploadedText({
      name: "plot.hwpx",
      type: "application/haansofthwpx",
      size: hwpx.byteLength,
      arrayBuffer: async () => hwpx,
      text: async () => {
        throw new Error("hwpx import should not use File.text()");
      }
    });

    expect(analysis.source.text).toContain("강서준은 6화까지 회귀 사실을 모른다");
    expect(analysis.candidates[0]?.subject).toBe("강서준");
  });

  it("imports simple pdf uploads by extracting literal text", async () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nstream\nBT (검은 반지는 재단 기록실 출입 권한이다.) Tj ET\nendstream\nendobj\n%%EOF", "utf8");

    const analysis = await importUploadedText({
      name: "memo.pdf",
      type: "application/pdf",
      size: pdf.byteLength,
      arrayBuffer: async () => pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength),
      text: async () => {
        throw new Error("pdf import should not use File.text()");
      }
    });

    expect(analysis.source.text).toContain("검은 반지는 재단 기록실 출입 권한이다");
    expect(analysis.candidates[0]?.subject).toBe("검은 반지");
  });

  it("queues scanned PDFs as OCR background ingestion jobs instead of dropping them", async () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Subtype /Image >>\nstream\nbinary-image\nendstream\nendobj\n%%EOF", "utf8");

    const result = await planUploadedTextImport({
      name: "scanned.pdf",
      type: "application/pdf",
      size: pdf.byteLength,
      arrayBuffer: async () => pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength),
      text: async () => {
        throw new Error("pdf import should not use File.text()");
      }
    });

    expect(result).toMatchObject({
      status: "queued",
      job: {
        fileName: "scanned.pdf",
        kind: "pdf-ocr",
        status: "queued",
        reason: "scanned_pdf_requires_ocr",
        retryPolicy: {
          maxAttempts: 3,
          attempt: 0
        }
      }
    });
  });

  it("queues image uploads as OCR background ingestion jobs", async () => {
    const png = Buffer.from("fake-png-image");

    const result = await planUploadedTextImport({
      name: "page.png",
      type: "image/png",
      size: png.byteLength,
      arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
      text: async () => {
        throw new Error("image import should not use File.text()");
      }
    });

    expect(result).toMatchObject({
      status: "queued",
      job: {
        fileName: "page.png",
        kind: "image-ocr",
        status: "queued",
        reason: "image_requires_ocr",
        retryPolicy: {
          maxAttempts: 3,
          attempt: 0
        }
      }
    });
  });
});
