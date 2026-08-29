import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const apply = process.argv.includes("--apply");
const rollback = process.argv.includes("--rollback");
const dryRun = process.argv.includes("--dry-run") || (!apply && !rollback);
const dataArg = process.argv.find((arg) => arg.startsWith("--data-dir="));
const dataDir = resolve(dataArg?.slice("--data-dir=".length) || process.env.ATLAS2_DATA_DIR || ".atlas-data");
const backupRoot = join(dataDir, "backups");

function lineageKey(source) {
  if (source.lineageKey) return source.lineageKey;
  if (source.manuscriptChapterId) return `chapter:${source.manuscriptChapterId}`;
  return `upload:${source.id}`;
}

function backfill(project) {
  const chapters = Array.isArray(project.manuscripts) ? project.manuscripts : [];
  const live = new Set(chapters.filter((chapter) => !chapter.deletedAt).map((chapter) => chapter.id));
  const all = new Set(chapters.map((chapter) => chapter.id));
  const sources = Array.isArray(project.sources) ? project.sources.map((source) => {
    const key = lineageKey(source);
    let state = source.state || "active";
    const manuscript = source.kind === "manuscript" || Boolean(source.manuscriptChapterId);
    if (manuscript && (!source.manuscriptChapterId || !all.has(source.manuscriptChapterId))) state = "deleted_history";
    else if (manuscript && source.manuscriptChapterId && !live.has(source.manuscriptChapterId)) state = "deleted_history";
    return { ...source, lineageKey: key, state };
  }) : [];
  const grouped = new Map();
  for (const source of sources) {
    if (source.state === "deleted_history" || source.state === "archived") continue;
    const list = grouped.get(source.lineageKey) || [];
    list.push(source);
    grouped.set(source.lineageKey, list);
  }
  const winners = new Map();
  for (const [key, list] of grouped) {
    list.sort((a, b) => (b.manuscriptVersion || 0) - (a.manuscriptVersion || 0) || b.createdAt - a.createdAt);
    winners.set(key, list[0]?.id);
  }
  const nextSources = sources.map((source) => {
    if (source.state === "deleted_history" || source.state === "archived") return source;
    const winner = winners.get(source.lineageKey);
    if (source.id === winner) return { ...source, state: "active", supersededBySourceId: undefined, deactivatedAt: undefined };
    return { ...source, state: "superseded", supersededBySourceId: winner, deactivatedAt: source.deactivatedAt || source.createdAt };
  });
  const active = new Set(nextSources.filter((source) => source.state === "active").map((source) => source.id));
  const spanToSource = new Map();
  for (const source of nextSources) {
    for (const span of source.spans || []) spanToSource.set(span.id, source.id);
  }
  let canonRevalidated = 0;
  const nextCandidates = (project.candidates || []).map((candidate) => {
    const evidenceSourceIds = candidate.evidenceSourceIds?.length
      ? candidate.evidenceSourceIds
      : Array.from(new Set((candidate.evidence || []).map((id) => spanToSource.get(id)).filter(Boolean)));
    const allActive = evidenceSourceIds.length > 0 && evidenceSourceIds.every((id) => active.has(id));
    if (candidate.status === "approved" && !allActive) {
      canonRevalidated += 1;
      return { ...candidate, evidenceSourceIds, status: "needs_revalidation", revalidationReason: candidate.revalidationReason || "source-superseded" };
    }
    if (candidate.status === "pending" && evidenceSourceIds.length > 0 && !allActive) {
      return { ...candidate, evidenceSourceIds, status: "superseded" };
    }
    return { ...candidate, evidenceSourceIds };
  });
  const nextAnswers = (project.answers || []).map((answer) => {
    if (answer.sourceSnapshot?.length) return answer;
    return { ...answer, stale: true, staleReason: "legacy-no-snapshot" };
  });
  return {
    project: { ...project, sources: nextSources, candidates: nextCandidates, answers: nextAnswers },
    report: {
      projectId: project.id,
      sourcesActive: nextSources.filter((source) => source.state === "active").length,
      sourcesSuperseded: nextSources.filter((source) => source.state === "superseded").length,
      canonRevalidated,
    },
  };
}

const files = (await readdir(dataDir).catch(() => [])).filter((file) => file.endsWith(".json") && !file.endsWith(".vectors.json"));
const reports = [];
await mkdir(backupRoot, { recursive: true });
for (const file of files) {
  const path = join(dataDir, file);
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw);
  if (rollback) {
    const backups = (await readdir(join(backupRoot, parsed.id)).catch(() => [])).sort().reverse();
    if (!backups[0]) continue;
    if (apply) await copyFile(join(backupRoot, parsed.id, backups[0]), path);
    reports.push({ projectId: parsed.id, restored: backups[0] });
    continue;
  }
  const { project, report } = backfill(parsed);
  reports.push(report);
  if (apply) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await mkdir(join(backupRoot, project.id), { recursive: true });
    await writeFile(join(backupRoot, project.id, `${stamp}.json`), raw, "utf8");
    await writeFile(path, JSON.stringify(project, null, 2), "utf8");
  }
}

console.log(JSON.stringify({ dryRun: dryRun && !rollback, apply, rollback, reports }, null, 2));
