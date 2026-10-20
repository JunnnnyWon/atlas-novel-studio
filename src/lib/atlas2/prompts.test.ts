import { describe, expect, it } from "vitest";
import {
  contextMessages,
  extractMessages,
  manuscriptAssistMessages,
  manuscriptOverviewMessages,
  reviewMessages,
} from "./prompts";
import type { Project } from "./types";

const emptyProject = {
  id: "project-1",
  title: "작품",
  topic: "",
  genre: "",
  logline: "",
  premise: "",
  toneTags: [],
  characters: [],
  episodeSeeds: [],
  sources: [],
  candidates: [],
  reviews: [],
  answers: [],
  creationMode: "manuscript",
  manuscripts: [],
  manuscriptRevisions: [],
  createdAt: 1,
  updatedAt: 1,
  genesisProvider: "local",
  genesisFallback: true,
} as Project;

describe("manuscriptOverviewMessages", () => {
  it("requests varied webnovel title candidates instead of generic role titles", () => {
    const project: Project = {
      ...emptyProject,
      manuscripts: [{
        id: "chapter-1",
        title: "1화",
        order: 0,
        content: "제국의 몰락을 예견한 통역관은 황태자의 비밀 회담에 불려 갔다.",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
      }],
    };
    const user = manuscriptOverviewMessages(project).at(-1)?.content || "";
    expect(user).toContain("titleCandidates");
    expect(user).toContain("단순히 '인물 이름의 직업'");
    expect(user).toContain("직업·관계·위기·선택을 각각 다른 각도");
    expect(user).toContain("원고에 없는 스포일러");
  });
});

describe("extractMessages", () => {
  it("asks for setting and world coverage instead of stopping at relationships", () => {
    const user = extractMessages("시나리오", [{ id: "S1", text: "엘로디는 지하 기록실에서 황실 문서를 번역했다." }]).at(-1)?.content || "";
    expect(user).toContain("관계만 추출하고 멈추지 마세요");
    expect(user).toContain("이름이 있는 장소·국가·조직·가문");
    expect(user).toContain("시나리오 형식이라도 행동과 대사가 직접 뒷받침하는 최소 사실");
    expect(user).toContain("단역, 배경 동작, 한 번 스치는 소품");
  });
});

describe("manuscriptAssistMessages", () => {
  it("gives dialogue, immersion and mobile-flow actions distinct editing rules", () => {
    const base = {
      project: emptyProject,
      selectedText: "\"그건 제가 설명하겠습니다.\" 그녀는 자신이 설명하겠다고 말했다.",
      before: "회의가 시작됐다.",
      after: "방 안이 조용해졌다.",
    };
    const dialogue = manuscriptAssistMessages({ ...base, action: "dialogue" })
      .map((message) => message.content)
      .join("\n");
    const immersion = manuscriptAssistMessages({ ...base, action: "immersion" })
      .map((message) => message.content)
      .join("\n");
    const flow = manuscriptAssistMessages({ ...base, action: "webnovel-flow" })
      .map((message) => message.content)
      .join("\n");

    expect(dialogue).toContain("설명조 대사와 지문-대사 간 정보 반복");
    expect(immersion).toContain("정보 공개 타이밍");
    expect(immersion).toContain("사건을 바꾸지 않는 범위");
    expect(flow).toContain("모바일 화면에서 읽는 흐름");
    expect(flow).toContain("중요한 대사와 행동이 묻히지 않게");
    expect(dialogue).toContain("원문에 없는 복선·떡밥·정보를 추가하지 마세요");
  });

  it("applies the writer style guide to every assist prompt and character voice to dialogue", () => {
    const project: Project = {
      ...emptyProject,
      styleGuide: ["고유명사를 바꾸지 않는다.", "짧은 호흡을 유지한다."],
      characters: [{ name: "세린", role: "주인공", note: "", voiceSamples: ["그건 내가 알아서 하지."] }],
    };
    const base = {
      project,
      selectedText: "\"그건 내가 알아서 하지.\"",
      before: "",
      after: "",
    };
    const polish = manuscriptAssistMessages({ ...base, action: "polish" }).map((message) => message.content).join("\n");
    const dialogue = manuscriptAssistMessages({ ...base, action: "polish-dialogue" }).map((message) => message.content).join("\n");
    expect(polish).toContain("[작가 문체 가이드]");
    expect(polish).toContain("고유명사를 바꾸지 않는다.");
    expect(polish).toContain("작품에 작가 문체 가이드가 있으면 모든 편집에 공통으로 적용하세요.");
    expect(polish).not.toContain("[인물 대표 대사]");
    expect(dialogue).toContain("[인물 대표 대사]");
    expect(dialogue).toContain("그건 내가 알아서 하지.");
  });
});

describe("reviewMessages", () => {
  it("forbids spelling and spacing copyedits", () => {
    const user = reviewMessages(emptyProject, "6화", "직원은 내가 올 줄 몰랐다는 듯 받았다.").at(-1)?.content || "";
    expect(user).toContain("맞춤법·띄어쓰기·오탈자·비문 교정기가 아닙니다");
    expect(user).toContain("붙여 쓴 한글, 조사 호응, 가독성 교정은 내지 마세요");
    expect(user).toContain("인물 말투나 서술 시점이 회차 안에서 갑자기 바뀌는 경우만");
  });
});

describe("contextMessages", () => {
  it("uses per-kind guidance", () => {
    const user = contextMessages("누가 알아?", [], [], "", { kind: "knowledge", scopeLabel: "3화까지" }).at(-1)?.content || "";
    expect(user).toContain("누가 무엇을 아는가 · 3화까지");
    expect(user).toContain("'안다: …'");
  });

  it("answers from saved overview even when no canon is approved", () => {
    const user = contextMessages(
      "무슨 내용인지 설명해줘.",
      [],
      [],
      "제목: 왕관을 돌려줘\n한 줄: 왕관을 잃은 한서아가 자리를 되찾으려 한다.",
    ).at(-1)?.content || "";
    expect(user).toContain("[작품 개요]");
    expect(user).toContain("왕관을 잃은 한서아");
    expect(user).toContain("승인 설정이 비어 있어도 개요·원고에 있는 내용으로 답하세요");
    expect(user).toContain("knowledge·relationship");
    expect(user).toContain("\"verdict\": \"confirmed|partial|unknown\"");
    expect(user).toContain("마크다운 기호(**, #, -)는 쓰지 마세요");
    expect(user).not.toContain("[이전 대화");
  });
});
