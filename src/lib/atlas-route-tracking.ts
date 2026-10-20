// Route-level product analytics. Wraps a Next.js route handler and records one
// event per request: `<name>` on success, `<name>.failed` (with status) on
// errors. The authenticated user is remembered by requireAtlas2Actor, so the
// wrapper never re-authenticates.

import { trackServerEvent } from "./atlas-analytics";

const actors = new WeakMap<Request, string>();

export function rememberRequestActor(request: Request, userId: string) {
  actors.set(request, userId);
}

export function requestActor(request: Request): string | null {
  return actors.get(request) ?? null;
}

type JsonObject = Record<string, unknown>;

export type RouteEventContext = {
  request: Request;
  params: Record<string, string>;
  status: number;
  requestBody: JsonObject | null;
  responseBody: JsonObject | null;
  url: URL;
};

export type TrackRouteOptions = {
  props?: (context: RouteEventContext) => Record<string, unknown>;
  /** Override the event name per request (return null to skip). */
  name?: (context: RouteEventContext) => string | null;
  /** Ids not present in the route params (e.g. a project created by this request). */
  ids?: (context: RouteEventContext) => { projectId?: unknown; chapterId?: unknown };
  requestJson?: boolean;
  responseJson?: boolean;
};

const MAX_RESPONSE_JSON_BYTES = 2_000_000;

function asObject(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

async function readJson(source: Request | Response): Promise<JsonObject | null> {
  const type = source.headers.get("content-type") || "";
  if (!type.includes("application/json")) return null;
  const length = Number(source.headers.get("content-length") || 0);
  if (length > MAX_RESPONSE_JSON_BYTES) return null;
  try {
    return asObject(await source.clone().json());
  } catch {
    return null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RouteHandler = (request: Request, ...rest: any[]) => Promise<Response>;

/** Returns a handler with exactly the wrapped handler's signature (Next.js route type checks). */
export function trackRoute<H extends RouteHandler>(name: string, handler: H, options: TrackRouteOptions = {}): H {
  const wrapped = async (request: Request, context?: unknown): Promise<Response> => {
    const started = Date.now();
    const requestBody = options.requestJson ? await readJson(request) : null;
    const response = await handler(request, context);
    void (async () => {
      try {
        const rawParams = (context as { params?: Promise<Record<string, string>> } | undefined)?.params;
        const params = rawParams ? await rawParams : {};
        const responseBody = options.responseJson ? await readJson(response) : null;
        const eventContext: RouteEventContext = {
          request,
          params,
          status: response.status,
          requestBody,
          responseBody,
          url: new URL(request.url),
        };
        const base = options.name ? options.name(eventContext) : name;
        if (!base) return;
        const ok = response.status < 400;
        let extra: Record<string, unknown> = {};
        let ids: { projectId?: unknown; chapterId?: unknown } = {};
        if (ok && options.props) {
          try { extra = options.props(eventContext) ?? {}; } catch { extra = {}; }
        }
        if (options.ids) {
          try { ids = options.ids(eventContext) ?? {}; } catch { ids = {}; }
        }
        const pick = (value: unknown) => (typeof value === "string" ? value : null);
        await trackServerEvent(request, ok ? base : `${base}.failed`, {
          userId: requestActor(request),
          projectId: pick(ids.projectId) ?? params.id ?? null,
          chapterId: pick(ids.chapterId) ?? params.chapterId ?? null,
          props: { ...extra, status: response.status, latencyMs: Date.now() - started },
        });
      } catch {
        // Analytics never affects the response.
      }
    })();
    return response;
  };
  return wrapped as unknown as H;
}

/** Small typed readers for props callbacks. */
export function field<T = unknown>(body: JsonObject | null | undefined, ...path: string[]): T | undefined {
  let current: unknown = body;
  for (const key of path) {
    if (Array.isArray(current) && /^\d+$/.test(key)) {
      current = current[Number(key)];
      continue;
    }
    const object = asObject(current);
    if (!object) return undefined;
    current = object[key];
  }
  return current as T;
}

export function lengthOf(value: unknown): number | undefined {
  return Array.isArray(value) || typeof value === "string" ? value.length : undefined;
}
