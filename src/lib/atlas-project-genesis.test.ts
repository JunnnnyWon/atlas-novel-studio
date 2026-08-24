import { describe, expect, it, vi } from "vitest";
import { generateWorkspacePatchFromTopic } from "./atlas-project-genesis";

describe("atlas project genesis", () => {
  it("builds a deterministic workspace patch from a natural-language topic without provider keys", async () => {
    const result = await generateWorkspacePatchFromTopic({
      topic: "계약 결혼을 끝내려던 밤 사라진 계약서 때문에 서로를 의심하는 여성향 BL 미스터리",
      env: {}
    });

    expect(result.modelRun.provider).toBe("local");
    expect(result.patch.project?.title).toContain("계약");
    expect(result.patch.project?.genre).toContain("여성향 BL");
    expect(result.patch.project?.characters.length).toBeGreaterThanOrEqual(2);
    expect(result.patch.project?.episodeBeats.length).toBeGreaterThanOrEqual(3);
    expect(result.patch.project?.foreshadowing.length).toBeGreaterThanOrEqual(1);
    expect(result.patch.project?.readerComments.length).toBeGreaterThanOrEqual(2);
    expect(result.patch.sources[0]?.text).toContain("계약 결혼");
    expect(result.patch.canonFacts.some((fact) => fact.status === "planned")).toBe(true);
  });

  it("starts a fantasy project without injecting BL or women-oriented defaults", async () => {
    const result = await generateWorkspacePatchFromTopic({
      topic: "탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지",
      env: {}
    });

    expect(result.modelRun.provider).toBe("local");
    expect(result.patch.project?.genrePresetId).toBe("fantasy");
    expect(result.patch.project?.genre).toContain("판타지");
    expect(result.patch.project?.genre).not.toContain("BL");
    expect(result.patch.project?.target).not.toContain("BL");
    expect(result.patch.sources[0]?.tags).toContain("판타지");
    expect(result.patch.sources[0]?.tags).not.toContain("BL");
    expect(result.patch.sources[0]?.tags).not.toContain("여성향");
    expect(result.patch.sources[0]?.spans?.[0]).toMatchObject({
      sourceId: "src-genesis-topic",
      rightsStatus: "user_prompt"
    });
    expect(result.patch.canonFacts[0]?.sourceSpanIds).toEqual([result.patch.sources[0]?.spans?.[0]?.id]);
  });

  it("uses DeepSeek flash provider JSON when a valid genesis payload is returned", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "유리 온실의 마지막 고백",
              genre: "여성향 BL 회귀 미스터리",
              positioning: "주제 한 줄에서 생성된 신규 장편 웹소설",
              logline: "온실에서 죽은 남자가 하루 전으로 회귀해 자신을 구하려던 연인을 의심한다.",
              target: "회귀, 후회공, 미스터리, 복선 회수를 선호하는 여성향 BL 독자",
              characters: [
                {
                  name: "한이준",
                  role: "회귀한 주인공",
                  publicProfile: "온실에서 죽은 뒤 하루 전으로 돌아온다.",
                  secret: "죽기 직전 마지막 고백의 일부를 기억한다.",
                  voiceAnchors: ["절제된 독백", "의심 섞인 반문"],
                  relationshipAxes: ["의심", "생존", "다시 믿고 싶은 충동"]
                },
                {
                  name: "백도윤",
                  role: "의심받는 연인",
                  publicProfile: "이준을 구하려 했지만 알리바이가 비어 있다.",
                  secret: "온실 열쇠를 숨긴 이유가 있다.",
                  voiceAnchors: ["낮은 존댓말", "핵심을 비껴가는 다정함"],
                  relationshipAxes: ["보호", "은폐", "후회"]
                }
              ],
              canonFacts: [
                {
                  subject: "한이준",
                  predicate: "remembers",
                  object: "온실에서 죽기 직전 마지막 고백",
                  tags: ["회귀", "기억"]
                }
              ],
              episodeBeats: [
                {
                  episode: 1,
                  title: "온실에서 깨어난 아침",
                  goal: "회귀와 생존 목표를 제시한다.",
                  conflict: "이준은 도윤을 믿고 싶지만 의심한다.",
                  reveal: "죽음까지 하루가 남았다.",
                  emotionalReward: "독자는 관계의 균열을 이해한다.",
                  cliffhanger: "도윤이 같은 고백을 반복한다."
                }
              ],
              foreshadowing: [
                {
                  label: "온실 열쇠",
                  setupEpisode: 1,
                  payoffTarget: "6화에서 보호 목적의 은폐로 회수",
                  status: "open"
                }
              ]
            })
          }
        }
      ]
    })));

    const result = await generateWorkspacePatchFromTopic({
      topic: "온실에서 죽고 하루 전으로 회귀한 BL 미스터리",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher
    });

    expect(result.modelRun.provider).toBe("deepseek");
    expect(result.modelRun.model).toBe("deepseek-v4-flash");
    expect(result.patch.project?.title).toBe("유리 온실의 마지막 고백");
    expect(result.patch.project?.characters.map((character) => character.name)).toEqual(["한이준", "백도윤"]);
    expect(result.patch.canonFacts[0]).toMatchObject({
      subject: "한이준",
      status: "planned",
      sourceId: "src-genesis-topic"
    });
  });

  it("normalizes imperfect provider JSON instead of discarding the generated project", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "찢어진 계약서의 밤",
              genre: "여성향 BL 계약 미스터리",
              positioning: "개인 작가용 신규 웹소설 seed",
              logline: "계약서를 찢은 밤부터 두 남자의 의심과 후회가 시작된다.",
              target: "계약 관계와 후회 서사를 선호하는 BL 독자",
              characters: [
                {
                  name: "윤해온",
                  role: "계약을 끝내려는 주인공",
                  publicProfile: "마지막 계약 조항을 확인하려다 찢어진 문서를 발견한다."
                },
                {
                  name: "차서윤",
                  role: "의심받는 상대",
                  publicProfile: "문서가 찢긴 이유를 숨긴다.",
                  relationshipAxes: ["보호", "은폐"]
                }
              ],
              canonFacts: [
                {
                  subject: "찢어진 계약서",
                  predicate: "connects-to",
                  object: "두 사람이 숨긴 마지막 조항"
                }
              ],
              episodeBeats: [
                {
                  episode: 1,
                  title: "찢어진 첫 장",
                  goal: "계약 관계의 균열을 보여준다.",
                  conflict: "해온은 서윤이 문서를 찢었다고 의심한다.",
                  cliffhanger: "사라진 마지막 장에 서윤의 이름이 남아 있다."
                }
              ],
              foreshadowing: [
                {
                  label: "찢어진 계약서",
                  payoffTarget: "5화에서 마지막 조항으로 회수",
                  status: "미회수"
                }
              ]
            })
          }
        }
      ]
    })));

    const result = await generateWorkspacePatchFromTopic({
      topic: "찢어진 계약서에서 시작하는 여성향 BL 계약 미스터리",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher
    });

    expect(result.source).toBe("provider");
    expect(result.patch.project?.title).toBe("찢어진 계약서의 밤");
    expect(result.patch.project?.characters).toHaveLength(2);
    expect(result.patch.project?.characters[0]?.secret).toContain("작가 승인 전");
    expect(result.patch.project?.episodeBeats[0]?.reveal).toContain("찢어진 계약서에서 시작하는");
    expect(result.patch.project?.foreshadowing[0]).toMatchObject({
      setupEpisode: 1,
      status: "open"
    });
    expect(result.patch.canonFacts[0]?.tags.length).toBeGreaterThan(0);
  });

  it("normalizes compact DeepSeek JSON shapes from description, beat, and string facts", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "후회의 시작, 너를 의심해야 했다",
              genre: "BL 회귀 미스터리 로맨스",
              positioning: "개인 작가용 신규 seed",
              logline: "죽기 전 후회를 안고 회귀한 남자가 사랑했던 이를 의심한다.",
              target: "후회와 의심의 감정선을 선호하는 여성향 BL 독자",
              characters: [
                {
                  name: "윤이안",
                  role: "회귀한 주인공",
                  description: "죽기 직전의 후회와 의심을 동시에 안고 돌아온다."
                },
                {
                  name: "강태오",
                  role: "의심받는 상대",
                  description: "이안을 구하려 했지만 진실을 말하지 못한다."
                }
              ],
              canonFacts: [
                "윤이안은 죽기 전 강태오를 의심하지 못한 것을 후회한다.",
                "강태오는 사건 당일 일부 진실을 숨긴다."
              ],
              episodeBeats: [
                { episode: 1, beat: "회귀 직후 같은 밤이 반복되고 이안은 태오의 침묵을 기록한다." },
                { episode: 2, beat: "태오의 알리바이 공백과 다정함이 동시에 제시된다." },
                { episode: 3, beat: "사라진 목걸이가 두 사람의 과거 약속과 연결된다." }
              ],
              foreshadowing: {
                label: "사라진 목걸이",
                payoffTarget: "6화에서 태오가 숨긴 보호 목적의 증거로 회수"
              },
              readerComments: [
                "첫회부터 긴장감이 좋아서 다음 화가 궁금하다.",
                "태오가 너무 다정해서 오히려 더 의심된다.",
                "회귀 복선이 반복 독서 포인트가 될 것 같다."
              ]
            })
          }
        }
      ]
    })));

    const result = await generateWorkspacePatchFromTopic({
      topic: "죽기 전에 너를 의심해야 했다는 후회에서 시작하는 여성향 BL 회귀 미스터리",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher
    });

    expect(result.source).toBe("provider");
    expect(result.patch.project?.characters[0]?.publicProfile).toContain("후회와 의심");
    expect(result.patch.project?.episodeBeats).toHaveLength(3);
    expect(result.patch.project?.episodeBeats[0]?.goal).toContain("회귀 직후");
    expect(result.patch.project?.foreshadowing[0]?.label).toBe("사라진 목걸이");
    expect(result.patch.project?.readerComments).toHaveLength(3);
    expect(result.patch.canonFacts).toHaveLength(2);
    expect(result.patch.canonFacts[0]).toMatchObject({
      subject: "후회의 시작, 너를 의심해야 했다",
      predicate: "has-premise"
    });
  });

  it("keeps provider metadata when arrays are missing and fills the rest locally", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "그대를 의심하지 못한 죄",
              genre: "BL 로맨스 미스터리, 회귀",
              positioning: "후회와 의심을 중심에 둔 회귀 BL seed",
              logline: "죽기 전 후회를 안고 회귀한 남자가 사랑했던 이를 의심한다.",
              target: "회귀물과 BL 미스터리를 좋아하는 여성 독자"
            })
          }
        }
      ]
    })));

    const result = await generateWorkspacePatchFromTopic({
      topic: "죽기 전에 너를 의심해야 했다는 후회에서 시작하는 여성향 BL 회귀 미스터리",
      env: { DEEPSEEK_API_KEY: "deepseek-key" },
      fetcher
    });

    expect(result.source).toBe("provider");
    expect(result.patch.project?.title).toBe("그대를 의심하지 못한 죄");
    expect(result.patch.project?.genre).toBe("BL 로맨스 미스터리, 회귀");
    expect(result.patch.project?.characters.length).toBeGreaterThanOrEqual(2);
    expect(result.patch.project?.episodeBeats.length).toBeGreaterThanOrEqual(3);
    expect(result.patch.project?.foreshadowing.length).toBeGreaterThanOrEqual(1);
  });
});
