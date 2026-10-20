// Hand-off from the editor ("이 부분 물어보기") to the 물어보기 panel.
// The panel may not be mounted yet when the request is made (the side panel
// opens as a result), so the latest request waits here until it is taken.

import type { AskKind, AskSelection } from "./types";

export const ASK_REQUEST_EVENT = "atlas:ask";

export type AskRequestDetail = { selection: AskSelection; kind?: AskKind; question?: string };

let pending: AskRequestDetail | null = null;

export function requestAsk(detail: AskRequestDetail) {
  pending = detail;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ASK_REQUEST_EVENT, { detail }));
}

/** Returns and clears the request waiting for the panel, if any. */
export function takePendingAsk(): AskRequestDetail | null {
  const next = pending;
  pending = null;
  return next;
}
