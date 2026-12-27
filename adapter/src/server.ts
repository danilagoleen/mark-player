// HTTP client of the reference server (server/openapi.json). Errors never carry the token.
import type { MomentEvent } from "./state.ts";

const TIMEOUT_MS = 10_000;

export type ServerRecord = { seq: number; user_id: string; role: string; event: MomentEvent };
export type Sent =
  | { kind: "stored"; differs: boolean }
  | { kind: "refused"; status: number; code: string }
  | { kind: "later"; reason: string };

/** Answers that will not change on a repeat of the same event. */
const FINAL = new Set([400, 403, 409, 413, 415, 422]);

export function createServerClient(server: string, projectId: string, token: string) {
  const events = `${server}/v1/projects/${encodeURIComponent(projectId)}/events`;
  const call = (url: string, init: RequestInit = {}) =>
    fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { ...init.headers, authorization: `Bearer ${token}` },
    });

  const reason = (error: unknown) => {
    const cause = (error as { cause?: { code?: string } }).cause?.code;
    return cause ?? (error instanceof Error ? error.name : "request failed");
  };

  async function send(event: MomentEvent, to: string[]): Promise<Sent> {
    try {
      const response = await call(events, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ event, to }),
      });
      const body = (await response.json()) as { differs?: boolean; error?: { code?: string } };
      if (response.status === 200 || response.status === 201) return { kind: "stored", differs: body.differs === true };
      const code = body.error?.code ?? "unknown";
      if (FINAL.has(response.status)) return { kind: "refused", status: response.status, code };
      return { kind: "later", reason: `${response.status} ${code}` };
    } catch (error) {
      return { kind: "later", reason: reason(error) };
    }
  }

  async function after(cursor: number): Promise<{ records: ServerRecord[]; next: number; has_more: boolean }> {
    let response: Response;
    try {
      response = await call(`${events}?after=${cursor}&limit=200`);
    } catch (error) {
      throw new Error(`server not reachable: ${reason(error)}`);
    }
    if (!response.ok) throw new Error(`server answered ${response.status} to a read`);
    return (await response.json()) as { records: ServerRecord[]; next: number; has_more: boolean };
  }

  return { send, after };
}
