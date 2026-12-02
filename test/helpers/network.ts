/**
 * A stand-in for the network. While it is installed, every fetch() goes to
 * the answers a test registered, each request is recorded, and a request
 * no test planned for fails loudly, so nothing can reach a real server.
 */

export interface RecordedRequest {
  url: string;
  method: string;
  /** Header names in lower case. */
  headers: Record<string, string>;
  /** The body parsed as JSON when it is JSON, otherwise as it was sent. */
  body: unknown;
  /** The body as text, when it was sent as text. */
  text?: string;
  /** The body as bytes, when it was sent as bytes. */
  bytes?: Uint8Array;
}

type Answer = (request: RecordedRequest) => Response | Promise<Response>;

interface Route {
  match: string | RegExp;
  answer: Answer;
}

const routes: Route[] = [];

/** Every request made since the last reset, in order. */
export const requests: RecordedRequest[] = [];

let original: typeof fetch | null = null;

async function dispatch(input: unknown, init?: RequestInit): Promise<Response> {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : (input as { url: string }).url;
  // A data: address carries its own content and reaches no server. The MP3
  // encoder loads itself this way, so it goes to the real fetch.
  if (url.startsWith("data:") && original) {
    return original(input as Parameters<typeof fetch>[0], init);
  }
  const headers: Record<string, string> = {};
  new Headers(init?.headers ?? {}).forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  const recorded: RecordedRequest = {
    url,
    method: (init?.method ?? "GET").toUpperCase(),
    headers,
    body: undefined,
  };
  const body = init?.body;
  if (typeof body === "string") {
    recorded.text = body;
    try {
      recorded.body = JSON.parse(body);
    } catch {
      recorded.body = body;
    }
  } else if (body instanceof URLSearchParams) {
    recorded.text = body.toString();
    recorded.body = Object.fromEntries(body);
  } else if (body instanceof Uint8Array) {
    recorded.bytes = body;
    recorded.body = body;
  } else if (body !== undefined && body !== null) {
    recorded.body = body;
  }
  requests.push(recorded);
  for (const route of routes) {
    const hit =
      typeof route.match === "string"
        ? url.includes(route.match)
        : route.match.test(url);
    if (hit) return route.answer(recorded);
  }
  throw new Error(`unexpected request in a test: ${recorded.method} ${url}`);
}

/**
 * Put the stand-in in place of fetch. Call it once per test file, before
 * anything that builds a client: some clients keep the fetch they find
 * when they are created.
 */
export function installNetwork(): void {
  if (original) return;
  original = globalThis.fetch;
  globalThis.fetch = dispatch as typeof fetch;
}

/** Give fetch back. */
export function restoreNetwork(): void {
  if (!original) return;
  globalThis.fetch = original;
  original = null;
  resetNetwork();
}

/** Forget the registered answers and the recorded requests. */
export function resetNetwork(): void {
  routes.length = 0;
  requests.length = 0;
}

/** Forget the recorded requests and keep the registered answers. */
export function clearRequests(): void {
  requests.length = 0;
}

/**
 * Answer requests whose address contains `match` (or matches it, for a
 * regular expression). The first registered match wins.
 */
export function respond(match: string | RegExp, answer: Answer): void {
  routes.push({ match, answer });
}

/** A JSON response. */
export function json(body: unknown, status = 200, statusText = ""): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "content-type": "application/json" },
  });
}

/** A plain-text response, for errors that are not JSON. */
export function text(body: string, status = 200, statusText = ""): Response {
  return new Response(body, {
    status,
    statusText,
    headers: { "content-type": "text/plain" },
  });
}

/** The requests sent to addresses containing `match`. */
export function requestsTo(match: string): RecordedRequest[] {
  return requests.filter((request) => request.url.includes(match));
}
