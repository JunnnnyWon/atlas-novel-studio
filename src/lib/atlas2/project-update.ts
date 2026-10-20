import { Atlas2WriteConflictError, getProject, saveProject } from "./store";
import type { Project } from "./types";

/**
 * Apply a change to the latest saved project, retrying on concurrent saves.
 * Long requests (AI answers, reviews) load the project, wait for the model and
 * then save; an autosave in between would otherwise drop their result.
 * `change` must be safe to run again on a fresh copy and returns false to skip.
 */
export async function updateProjectWithRetry(
  projectId: string,
  externalUserId: string,
  change: (project: Project) => boolean | void,
  attempts = 4,
): Promise<Project | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const latest = await getProject(projectId);
    if (!latest) return null;
    if (change(latest) === false) return latest;
    try {
      return await saveProject(latest, externalUserId);
    } catch (error) {
      if (!(error instanceof Atlas2WriteConflictError) || attempt === attempts - 1) throw error;
    }
  }
  return null;
}
