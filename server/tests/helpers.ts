import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";

export const readJson = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
export const exampleConfig = () => readJson("../config.example.json");
export const token = (user: string) => `example-token-${user}-not-a-secret`;

export type Stand = Awaited<ReturnType<typeof startStand>>;

export async function startStand(options: { dir?: string; config?: unknown } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), "moment-server-"));
  const journalPath = join(dir, "journal.jsonl");
  const logs: string[] = [];
  const server = createApp({ config: options.config ?? exampleConfig(), journalPath, log: (l) => logs.push(l) });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, path: string, user?: string, body?: unknown) {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${token(user)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  }

  const stop = () => new Promise<void>((done) => server.close(() => done()));
  const destroy = async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, journalPath, logs, base, call, stop, destroy };
}

export const EVENTS = "/v1/projects/demo_show/events";
export const event = (id: string, kind = "comment", extra: Record<string, unknown> = {}) => ({
  marker_id: id,
  kind,
  anchor_sec: 12.5,
  text: "note",
  ...extra,
});
