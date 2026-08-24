import { describe, expect, it } from "vitest";
import {
  exportWriterCharacterProfile,
  importLorebookEntriesToCanonCandidates,
  parseExternalLorebookEntries,
  parseCharacterCardV2
} from "./atlas-lorebook-interop";

describe("atlas lorebook interop", () => {
  it("parses Character Card V2 data as a non-canon writer character profile", () => {
    const result = parseCharacterCardV2({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "은하",
        description: "기억을 잃은 항해사. 별빛 지도 없이는 고향을 찾을 수 없다.",
        personality: "냉정하지만 약속을 어기지 않는다.",
        scenario: "은하는 침몰한 우주선에서 깨어난다.",
        creator_notes: "커뮤니티 공유 카드에서 가져온 테스트 샘플",
        tags: ["SF", "항해", "기억상실"],
        character_book: {
          entries: [
            {
              keys: ["별빛 지도", "지도"],
              content: "별빛 지도는 은하의 고향 좌표를 숨긴다.",
              comment: "핵심 물건",
              enabled: true
            }
          ]
        }
      }
    });

    expect(result.character).toMatchObject({
      id: "card-eunha",
      name: "은하",
      role: "외부 Character Card에서 가져온 인물",
      publicProfile: "기억을 잃은 항해사. 별빛 지도 없이는 고향을 찾을 수 없다.",
      secret: "작가 승인 전까지 외부 카드의 숨은 설정은 canon이 아닙니다.",
      voiceAnchors: ["냉정하지만 약속을 어기지 않는다."],
      relationshipAxes: ["SF", "항해", "기억상실"]
    });
    expect(result.lorebookEntries).toEqual([
      expect.objectContaining({
        keys: ["별빛 지도", "지도"],
        content: "별빛 지도는 은하의 고향 좌표를 숨긴다.",
        label: "핵심 물건"
      })
    ]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("외부 카드"),
        expect.stringContaining("작가 승인")
      ])
    );
  });

  it("normalizes legacy top-level character cards from community tools", () => {
    const result = parseCharacterCardV2({
      name: "라온",
      description: "탑의 기록을 훔친 정찰자.",
      personality: "가벼운 농담 뒤에 정보를 숨긴다.",
      scenario: "라온은 금지된 탑 지도와 함께 도망친다.",
      first_mes: "들켰네. 그래도 지도는 못 줘.",
      tags: "판타지, 정찰자, 비밀"
    });

    expect(result.character).toMatchObject({
      id: "card-external",
      name: "라온",
      publicProfile: "탑의 기록을 훔친 정찰자.",
      voiceAnchors: ["가벼운 농담 뒤에 정보를 숨긴다."]
    });
    expect(result.source.text).toContain("들켰네. 그래도 지도는 못 줘.");
    expect(result.source.tags).toEqual(expect.arrayContaining(["legacy-character-card", "판타지", "정찰자", "비밀"]));
    expect(result.warnings).toEqual(expect.arrayContaining([expect.stringContaining("legacy")]));
  });

  it("normalizes SillyTavern and RisuAI lorebook community formats", () => {
    const sillyTavernEntries = parseExternalLorebookEntries({
      entries: {
        "0": {
          key: ["검은 반지", "반지"],
          content: "검은 반지는 기록실 출입 권한이다.",
          comment: "핵심 단서",
          disable: false
        },
        "1": {
          key: ["비활성"],
          content: "비활성 항목",
          disable: true
        }
      }
    });
    const risuEntries = parseExternalLorebookEntries({
      data: [
        {
          key: ["제국 항로"],
          secondkey: ["항로"],
          content: "제국 항로는 3화 전에는 공개하지 않는다.",
          comment: "정보 공개 규칙",
          enabled: true
        }
      ]
    });

    expect(sillyTavernEntries).toEqual([
      expect.objectContaining({
        keys: ["검은 반지", "반지"],
        content: "검은 반지는 기록실 출입 권한이다.",
        label: "핵심 단서"
      })
    ]);
    expect(risuEntries).toEqual([
      expect.objectContaining({
        keys: ["제국 항로", "항로"],
        content: "제국 항로는 3화 전에는 공개하지 않는다.",
        label: "정보 공개 규칙"
      })
    ]);
  });

  it("converts lorebook entries into candidate facts with import risk warnings", () => {
    const result = importLorebookEntriesToCanonCandidates({
      sourceLabel: "커뮤니티 로어북 샘플",
      entries: [
        {
          keys: ["별빛 지도", "지도"],
          content: "별빛 지도는 은하의 고향 좌표를 숨긴다.",
          label: "핵심 물건"
        },
        {
          keys: ["제국 항로"],
          content: "제국 항로는 3화 전에는 공개되지 않는다.",
          label: "정보 공개 규칙"
        }
      ]
    });

    expect(result.source).toMatchObject({
      id: "lorebook-community-lorebook-sample",
      label: "커뮤니티 로어북 샘플",
      kind: "clue"
    });
    expect(result.candidates).toEqual([
      expect.objectContaining({
        subject: "별빛 지도",
        predicate: "lorebook-entry",
        object: "별빛 지도는 은하의 고향 좌표를 숨긴다.",
        status: "candidate",
        sourceId: "lorebook-community-lorebook-sample",
        tags: ["lorebook", "별빛 지도", "지도"]
      }),
      expect.objectContaining({
        subject: "제국 항로",
        predicate: "lorebook-entry",
        object: "제국 항로는 3화 전에는 공개되지 않는다.",
        status: "candidate"
      })
    ]);
    expect(result.warnings).toContain("외부 lorebook 항목은 trigger 후보일 뿐이며 작가 승인 전 canon으로 사용하지 않습니다.");
  });

  it("exports Atlas characters as writer profiles without roleplay prompt overrides", () => {
    const profile = exportWriterCharacterProfile({
      id: "c-rin",
      name: "린",
      role: "탑을 오르는 마법사",
      publicProfile: "잃어버린 스승의 흔적을 찾기 위해 탑을 오른다.",
      secret: "스승의 죽음과 탑의 첫 번째 문이 연결되어 있다.",
      voiceAnchors: ["짧은 문장", "정중하지만 경계함"],
      relationshipAxes: ["불신", "부채감"]
    });

    expect(profile).toMatchObject({
      schema: "atlas_writer_character_profile",
      name: "린",
      description: "잃어버린 스승의 흔적을 찾기 위해 탑을 오른다.",
      voiceProfile: ["짧은 문장", "정중하지만 경계함"],
      relationshipAxes: ["불신", "부채감"]
    });
    expect(profile.safetyNotes).toContain("이 export는 작가용 프로필이며 character chat prompt override가 아닙니다.");
    expect(JSON.stringify(profile)).not.toContain("system_prompt");
    expect(JSON.stringify(profile)).not.toContain("post_history_instructions");
  });
});
