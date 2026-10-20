import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";

const mocks = vi.hoisted(() => ({
  saves: 0,
  conflicts: 0,
  stored: null as Project | null,
  runContext: vi.fn(),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProject: vi.fn(async () => structuredClone(mocks.stored)),
    projectRoleForUser: vi.fn(async () => "owner"),
    saveProject: vi.fn(async (project: Project) => {
      mocks.saves += 1;
      if (mocks.conflicts > 0) {
        mocks.conflicts -= 1;
        // Someone else saved meanwhile: their chapter edit is now the latest state.
        mocks.stored = { ...mocks.stored!, title: "작가가 바꾼 제목" };
        throw new actual.Atlas2WriteConflictError();
      }
      mocks.stored = structuredClone(project);
      return project;
    }),
  };
});
vi.mock("@/lib/atlas2/ai", () => ({ runContext: mocks.runContext }));

import { POST } from "./route";

function project(): Project {
  return {
    id: "proj-ask", title: "원래 제목", topic: "t", genre: "g", logline: "", premise: "", toneTags: [], characters: [],
    episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [], creationMode: "manuscript",
    manuscripts: [{ id: "chapter-1", title: "1화", order: 0, content: "아르노는 공작이다.", version: 1, createdAt: 1, updatedAt: 1 }],
    manuscriptRevisions: [], createdAt: 1, updatedAt: 1, genesisProvider: "local", genesisFallback: true,
  } as Project;
}

const post = (body: unknown) => POST(new Request("http://atlas.test/api/atlas2/projects/proj-ask/context", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
}), { params: Promise.resolve({ id: "proj-ask" }) });

beforeEach(() => {
  mocks.runContext.mockReset();
  mocks.saves = 0;
  mocks.conflicts = 0;
  mocks.stored = project();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
  mocks.runContext.mockResolvedValue({
    answer: "아르노는 공작입니다.", citations: [], grounded: true, provider: "upstage", fallback: false, retrievalMode: "lexical",
    kind: "character", verdict: "confirmed", conclusion: "아르노는 공작입니다.", items: [], gaps: [], followUps: ["그는 무엇을 원해?"],
  });
});

describe("POST /context saves onto the latest project", () => {
  it("keeps the answer when an autosave lands during the model call", async () => {
    mocks.conflicts = 1;
    const response = await post({ question: "아르노는 어떤 인물이야?", kind: "character" });
    expect(response.status).toBe(200);
    expect(mocks.saves).toBe(2);
    expect(mocks.stored?.answers.map((answer) => answer.conclusion)).toEqual(["아르노는 공작입니다."]);
    // The concurrent edit is not overwritten by the stale copy.
    expect(mocks.stored?.title).toBe("작가가 바꾼 제목");
  });

  it("passes the last thread turns, kind and a validated selection to the model", async () => {
    mocks.stored!.answers = [
      { id: "a1", createdAt: 1, threadId: "t1", question: "아르노는 누구야?", answer: "공작", conclusion: "아르노는 공작입니다.", citations: [], provider: "upstage", fallback: false },
    ];
    await post({
      question: "그 사람은 왜 결혼했어?",
      parentAnswerId: "a1",
      selection: { chapterId: "chapter-1", start: 0, end: 9, text: "아르노는 공작이다." },
    });
    const [, question, options] = mocks.runContext.mock.calls[0];
    expect(question).toBe("그 사람은 왜 결혼했어?");
    expect(options.thread).toEqual([{ question: "아르노는 누구야?", conclusion: "아르노는 공작입니다." }]);
    expect(options.selection).toEqual({ chapterTitle: "1화", text: "아르노는 공작이다." });
    const saved = mocks.stored!.answers[0];
    expect(saved).toMatchObject({ threadId: "t1", parentAnswerId: "a1", selection: { chapterId: "chapter-1" } });
  });

  it("ignores a selection from a chapter that does not exist", async () => {
    await post({ question: "맞아?", selection: { chapterId: "nope", text: "아무 문장" } });
    expect(mocks.runContext.mock.calls[0][2].selection).toBeUndefined();
  });

  it("records feedback and can clear it", async () => {
    mocks.stored!.answers = [{ id: "a1", createdAt: 1, question: "q", answer: "a", citations: [], provider: "upstage", fallback: false }];
    expect((await (await post({ feedbackAnswerId: "a1", feedback: "helpful" })).json()).answer.feedback).toBe("helpful");
    expect(mocks.stored!.answers[0].feedback).toBe("helpful");
    await post({ feedbackAnswerId: "a1", feedback: null });
    expect(mocks.stored!.answers[0].feedback).toBeUndefined();
    expect((await post({ feedbackAnswerId: "missing", feedback: "helpful" })).status).toBe(404);
  });
});
