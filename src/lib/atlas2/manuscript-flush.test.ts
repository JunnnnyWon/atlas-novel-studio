import { readFileSync } from "node:fs";
import { readAppStyles } from "./test-helpers/styles";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { client } from "@/components/atlas2/client";
import {
  canUseKeepaliveBody,
  createManuscriptFlushDedupe,
  jsonFetchInit,
  manuscriptFlushSignature,
  manuscriptVersionFromKeepaliveResponse,
  payloadByteLength,
  selectionToolbarOrigin,
  shouldFloatSelectionToolbar,
  shouldFlushManuscriptOnHide,
  shouldRunDebouncedAutosave,
  waitForSaveQueueOrTimeout,
} from "./manuscript-flush";

const here = dirname(fileURLToPath(import.meta.url));
const workspaceSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
const clientSource = readFileSync(join(here, "../../components/atlas2/client.ts"), "utf8");
const cssSource = readAppStyles();

describe("manuscript hide flush", () => {
  it("flushes only when dirty and the page is actually hiding", () => {
    expect(shouldFlushManuscriptOnHide({
      dirty: true,
      eventType: "visibilitychange",
      visibilityState: "hidden",
    })).toBe(true);
    expect(shouldFlushManuscriptOnHide({
      dirty: true,
      eventType: "visibilitychange",
      visibilityState: "visible",
    })).toBe(false);
    expect(shouldFlushManuscriptOnHide({
      dirty: false,
      eventType: "visibilitychange",
      visibilityState: "hidden",
    })).toBe(false);
    expect(shouldFlushManuscriptOnHide({ dirty: true, eventType: "pagehide" })).toBe(true);
    expect(shouldFlushManuscriptOnHide({ dirty: false, eventType: "pagehide" })).toBe(false);
    expect(shouldFlushManuscriptOnHide({ dirty: true, eventType: "beforeunload" })).toBe(true);
  });

  it("dedupes the same chapter snapshot across visibilitychange + pagehide", () => {
    const dedupe = createManuscriptFlushDedupe(1500);
    const payload = { chapterId: "ch-1", baseVersion: 4, title: "1화", content: "원고" };
    expect(dedupe.shouldSend(payload, 1_000)).toBe(true);
    expect(dedupe.shouldSend(payload, 1_200)).toBe(false);
    expect(dedupe.shouldSend({ ...payload, content: "원고 다음" }, 1_300)).toBe(true);
    expect(dedupe.shouldSend(payload, 3_000)).toBe(true);
  });

  it("keeps debounce paused during IME composition", () => {
    expect(shouldRunDebouncedAutosave(true, false)).toBe(true);
    expect(shouldRunDebouncedAutosave(true, true)).toBe(false);
    expect(shouldRunDebouncedAutosave(false, false)).toBe(false);
  });

  it("reads a keepalive version only when the JSON body includes it", () => {
    expect(manuscriptVersionFromKeepaliveResponse({ chapter: { version: 8 } })).toBe(8);
    expect(manuscriptVersionFromKeepaliveResponse({})).toBeNull();
    expect(manuscriptVersionFromKeepaliveResponse(null)).toBeNull();
  });

  it("builds distinct signatures when version or text changes", () => {
    const base = { chapterId: "ch-1", baseVersion: 1, title: "1화", content: "가" };
    expect(manuscriptFlushSignature(base)).not.toBe(manuscriptFlushSignature({ ...base, baseVersion: 2 }));
    expect(manuscriptFlushSignature(base)).not.toBe(manuscriptFlushSignature({ ...base, content: "나" }));
  });

  it("does not wait forever on an in-flight save before hide-flush", async () => {
    const started = Date.now();
    await waitForSaveQueueOrTimeout(new Promise(() => undefined), 20);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it("refuses keepalive when the JSON body would exceed the browser cap", () => {
    const small = JSON.stringify({ title: "1화", content: "짧다" });
    const large = JSON.stringify({ title: "1화", content: "가".repeat(70_000) });
    expect(canUseKeepaliveBody(small)).toBe(true);
    expect(canUseKeepaliveBody(large)).toBe(false);
    expect(payloadByteLength(large)).toBeGreaterThan(64 * 1024);
  });
});

describe("keepalive fetch plumbing", () => {
  it("keeps same-origin credentials when keepalive is set", () => {
    expect(jsonFetchInit({ method: "PATCH", keepalive: true })).toMatchObject({
      method: "PATCH",
      keepalive: true,
      credentials: "same-origin",
    });
    expect(jsonFetchInit({ method: "GET" }).keepalive).toBeUndefined();
  });

  it("sends updateChapter as a keepalive PATCH with the same JSON body", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({
        chapter: { id: "c1", version: 3, updatedAt: 3 },
        serverVersion: 3,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const body = { baseVersion: 2, title: "1화", content: "숨긴 뒤 저장" };
      await client.updateChapter("p1", "c1", body, { keepalive: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toContain("/api/atlas2/projects/p1/manuscripts/c1");
      expect(init?.method).toBe("PATCH");
      expect(init?.keepalive).toBe(true);
      expect(init?.credentials).toBe("same-origin");
      expect(JSON.parse(String(init?.body))).toMatchObject(body);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("selection toolbar placement", () => {
  it("floats when the visual viewport shrinks or a coarse pointer has a selection", () => {
    expect(shouldFloatSelectionToolbar({
      hasSelection: true,
      visualViewportHeight: 420,
      layoutViewportHeight: 780,
      coarsePointer: false,
    })).toBe(true);
    expect(shouldFloatSelectionToolbar({
      hasSelection: true,
      visualViewportHeight: 780,
      layoutViewportHeight: 780,
      coarsePointer: true,
    })).toBe(true);
    expect(shouldFloatSelectionToolbar({
      hasSelection: true,
      visualViewportHeight: 780,
      layoutViewportHeight: 780,
      coarsePointer: false,
    })).toBe(false);
    expect(shouldFloatSelectionToolbar({
      hasSelection: false,
      visualViewportHeight: 420,
      layoutViewportHeight: 780,
      coarsePointer: true,
    })).toBe(false);
  });

  it("sits just above the keyboard using visualViewport offset and height", () => {
    expect(selectionToolbarOrigin({
      visualViewport: { offsetTop: 120, offsetLeft: 0, height: 400, width: 390 },
      toolbarHeight: 100,
      writingSurface: { left: 16, width: 358 },
      gap: 8,
    })).toEqual({ top: 412, left: 16, width: 358 });
  });
});

describe("P0a source guards", () => {
  it("flushes on visibilitychange and pagehide from the manuscript editor", () => {
    expect(workspaceSource).toContain("visibilitychange");
    expect(workspaceSource).toContain("pagehide");
    expect(workspaceSource).toContain("waitForSaveQueueOrTimeout");
    expect(workspaceSource).toContain("canUseKeepaliveBody");
    expect(workspaceSource).toContain("visualViewport");
    expect(workspaceSource).toContain("selection-tools-float");
    expect(workspaceSource).toContain("compositionstart");
    expect(workspaceSource).toContain("useEditor");
    expect(workspaceSource).toContain("EditorContent");
    expect(workspaceSource).toContain("contentRich");
    expect(workspaceSource).not.toContain("plain.split(query).join(replace)");
    expect(workspaceSource).toContain("ChapterVersionConflictError");
    expect(workspaceSource).toContain("충돌 해결 필요");
    expect(workspaceSource).toMatch(/const flushKeepalive[\s\S]*saveQueueRef\.current = task/);
    expect(clientSource).toContain("keepalive?: boolean");
    expect(clientSource).toContain("contentRich");
    expect(clientSource).toContain("jsonFetchInit");
    expect(cssSource).toContain("selection-tools-float");
    expect(workspaceSource).toContain("writing-compose");
    expect(cssSource).toContain(".writing-compose");
    expect(cssSource).toContain("studio-dock-sheet");
    expect(cssSource).toContain("tiptap-manuscript");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
