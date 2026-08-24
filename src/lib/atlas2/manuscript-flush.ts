export type ManuscriptFlushEvent = "visibilitychange" | "pagehide" | "beforeunload";

export type ManuscriptFlushPayload = {
  chapterId: string;
  baseVersion: number;
  title: string;
  content: string;
};

export type VisualViewportBox = {
  offsetTop: number;
  offsetLeft: number;
  height: number;
  width: number;
};

export const MANUSCRIPT_FLUSH_DEDUPE_MS = 1500;
export const MANUSCRIPT_FLUSH_QUEUE_WAIT_MS = 150;
/** Chrome and Safari both cap fetch keepalive bodies; stay under the 64KiB limit. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;
export const SELECTION_TOOLBAR_GAP_PX = 8;
export const SELECTION_TOOLBAR_FALLBACK_HEIGHT_PX = 108;
export const KEYBOARD_VIEWPORT_SHRINK_PX = 80;

/** Same-origin JSON fetch defaults so hide-flush can set keepalive without dropping cookies/auth. */
export function jsonFetchInit(init: RequestInit = {}): RequestInit {
  return {
    credentials: "same-origin",
    ...init,
  };
}

export function manuscriptFlushSignature(payload: ManuscriptFlushPayload): string {
  return `${payload.chapterId}\0${payload.baseVersion}\0${payload.title}\0${payload.content}`;
}

export function shouldFlushManuscriptOnHide(input: {
  dirty: boolean;
  eventType: ManuscriptFlushEvent;
  visibilityState?: DocumentVisibilityState;
}): boolean {
  if (!input.dirty) return false;
  if (input.eventType === "visibilitychange") return input.visibilityState === "hidden";
  return true;
}

export function shouldRunDebouncedAutosave(dirty: boolean, composing: boolean): boolean {
  return dirty && !composing;
}

export function createManuscriptFlushDedupe(windowMs = MANUSCRIPT_FLUSH_DEDUPE_MS) {
  let lastSignature: string | null = null;
  let lastAt = 0;
  return {
    shouldSend(payload: ManuscriptFlushPayload, now = Date.now()): boolean {
      const signature = manuscriptFlushSignature(payload);
      if (lastSignature === signature && now - lastAt < windowMs) return false;
      lastSignature = signature;
      lastAt = now;
      return true;
    },
  };
}

export function payloadByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function canUseKeepaliveBody(serialized: string, maxBytes = KEEPALIVE_MAX_BYTES): boolean {
  return payloadByteLength(serialized) <= maxBytes;
}

export function waitForSaveQueueOrTimeout(
  queue: Promise<unknown>,
  timeoutMs = MANUSCRIPT_FLUSH_QUEUE_WAIT_MS,
): Promise<void> {
  return Promise.race([
    Promise.resolve(queue).then(() => undefined, () => undefined),
    new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs);
    }),
  ]);
}

export function manuscriptVersionFromKeepaliveResponse(data: unknown): number | null {
  if (!data || typeof data !== "object") return null;
  const version = (data as { chapter?: { version?: unknown } }).chapter?.version;
  return typeof version === "number" && Number.isFinite(version) ? version : null;
}

export function isVisualViewportShrunk(visualHeight: number, layoutHeight: number): boolean {
  return visualHeight < layoutHeight - KEYBOARD_VIEWPORT_SHRINK_PX;
}

export function shouldFloatSelectionToolbar(input: {
  hasSelection: boolean;
  visualViewportHeight: number | null;
  layoutViewportHeight: number;
  coarsePointer: boolean;
}): boolean {
  if (!input.hasSelection) return false;
  const keyboardOpen = input.visualViewportHeight != null
    && isVisualViewportShrunk(input.visualViewportHeight, input.layoutViewportHeight);
  return keyboardOpen || input.coarsePointer;
}

export function selectionToolbarOrigin(input: {
  visualViewport: VisualViewportBox;
  toolbarHeight: number;
  writingSurface: { left: number; width: number } | null;
  gap?: number;
}): { top: number; left: number; width: number } {
  const gap = input.gap ?? SELECTION_TOOLBAR_GAP_PX;
  const { visualViewport: vv, toolbarHeight } = input;
  return {
    top: Math.max(vv.offsetTop, vv.offsetTop + vv.height - toolbarHeight - gap),
    left: input.writingSurface?.left ?? vv.offsetLeft,
    width: input.writingSurface?.width ?? vv.width,
  };
}
