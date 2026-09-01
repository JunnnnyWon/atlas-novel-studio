import type { Project } from "./atlas2/types";
import type { StudioChatTask } from "./atlas2/models";
import {
  contextMessages,
  extractMessages,
  genesisMessages,
  manuscriptAssistMessages,
  manuscriptOverviewMessages,
  reviewMessages,
} from "./atlas2/prompts";
import { freshApprovedCanon } from "./atlas2/source-lifecycle";

export const ADMIN_PROMPT_TASKS = ["overview", "genesis", "extract", "review", "assist", "context"] as const;
export type AdminPromptTask = (typeof ADMIN_PROMPT_TASKS)[number];

export function isAdminPromptTask(value: string): value is AdminPromptTask {
  return (ADMIN_PROMPT_TASKS as readonly string[]).includes(value);
}

export function reconstructStudioPrompt(input: {
  project: Project;
  task: AdminPromptTask | StudioChatTask;
  question?: string;
  chapterId?: string;
}): { task: string; reconstructed: true; disclaimer: string; messages: Array<{ role: string; content: string }> } {
  const task = input.task;
  const chapter = input.chapterId
    ? input.project.manuscripts.find((item) => item.id === input.chapterId)
    : input.project.manuscripts.filter((item) => !item.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt)[0]
      ?? input.project.manuscripts[0];
  const draft = chapter?.content || "";
  const source = input.project.sources.find((item) => item.spans?.length) ?? input.project.sources[0];
  let messages: Array<{ role: string; content: string }> = [];
  if (task === "overview") messages = manuscriptOverviewMessages(input.project);
  else if (task === "genesis") messages = genesisMessages(input.project.topic || input.project.title || "");
  else if (task === "extract") {
    messages = extractMessages(
      source?.label || "자료",
      (source?.spans ?? []).slice(0, 40).map((span) => ({ id: span.id, text: span.text })),
    );
  } else if (task === "review") {
    messages = reviewMessages(input.project, chapter?.title || "초안", draft.slice(0, 20_000));
  } else if (task === "assist") {
    const selected = draft.trim().slice(0, 800) || "(선택된 문장 없음)";
    messages = manuscriptAssistMessages({
      project: input.project,
      action: "polish",
      selectedText: selected,
      before: "",
      after: "",
    });
  } else if (task === "context") {
    const question = input.question?.trim() || "이 작품의 주인공과 전제는 무엇인가?";
    messages = contextMessages(
      question,
      freshApprovedCanon(input.project).slice(0, 20).map((canon) => ({ canon, score: 1 })),
      (source?.spans ?? []).slice(0, 12).map((span) => ({ span, score: 1, sourceLabel: source?.label || "자료" })),
      input.project.projectSummary?.text || input.project.premise || "",
    );
  }
  return {
    task,
    reconstructed: true,
    disclaimer: "이 시각 원고·설정으로 다시 만든 프롬프트입니다. 과거 호출과 다를 수 있습니다.",
    messages,
  };
}

export type { StudioChatTask };
