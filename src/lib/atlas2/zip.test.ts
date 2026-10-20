import { describe, expect, it } from "vitest";
import { buildZip } from "./test-helpers/zip-fixture";
import { decodeXmlEntities, readZip } from "./zip";

describe("readZip", () => {
  it("reads every entry after a directory entry and a data-descriptor entry", () => {
    const zip = buildZip([
      { name: "mimetype", body: "application/hwp+zip", method: 0 },
      { name: "Contents/" , method: 0 },
      { name: "Contents/section0.xml", body: "<a>첫 구역</a>", dataDescriptor: true },
      { name: "Contents/section1.xml", body: "<a>둘째 구역</a>" },
    ]);
    const entries = readZip(zip);
    expect(entries.map((entry) => entry.name)).toEqual(["mimetype", "Contents/section0.xml", "Contents/section1.xml"]);
    expect(entries[2].body.toString("utf8")).toBe("<a>둘째 구역</a>");
  });

  it("falls back to local headers when the central directory is missing", () => {
    const zip = buildZip([
      { name: "Contents/", method: 0 },
      { name: "word/document.xml", body: "<w:t>본문</w:t>" },
    ], { omitCentral: true });
    expect(readZip(zip).map((entry) => entry.name)).toEqual(["word/document.xml"]);
  });

  it("returns nothing for non-zip input instead of throwing", () => {
    expect(readZip(Buffer.from("not a zip at all"))).toEqual([]);
  });
});

describe("decodeXmlEntities", () => {
  it("decodes named and numeric entities exactly once", () => {
    expect(decodeXmlEntities("&lt;제목&gt; &amp;lt; &#x41;&#66; &#xA0;끝")).toBe("<제목> &lt; AB  끝");
  });
});
