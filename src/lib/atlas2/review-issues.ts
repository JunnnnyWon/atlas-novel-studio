import type { Project, ReviewIssue, ReviewIssueResolution } from "./types";

const RESOLUTIONS: ReviewIssueResolution[] = ["open", "ignored", "resolved", "reported"];

export function isReviewIssueResolution(value: unknown): value is ReviewIssueResolution {
  return typeof value === "string" && RESOLUTIONS.includes(value as ReviewIssueResolution);
}

export function patchReviewIssue(
  project: Project,
  reviewId: string,
  issueId: string,
  resolution: ReviewIssueResolution,
): ReviewIssue | null {
  const review = project.reviews.find((item) => item.id === reviewId);
  if (!review) return null;
  const issue = review.issues.find((item) => item.id === issueId);
  if (!issue) return null;
  issue.resolution = resolution;
  return issue;
}
