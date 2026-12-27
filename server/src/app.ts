import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { hashToken, parseConfig, type Config, type Member, type Permission } from "./config.ts";
import { Journal, JournalUnavailable } from "./journal.ts";
import { semanticErrors, validateMomentEvent } from "./schema.ts";

const MAX_BODY = 256 * 1024;
const MAX_PAGE = 500;
/** The player stamps this placeholder on stored markers; it names no project. */
const PLACEHOLDER_PROJECT = "cut_demo";

const readJson = (rel: string): unknown => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Context = {
  config: Config;
  journal: Journal;
  schema: unknown;
  openapi: unknown;
  params: Record<string, string>;
  query: URLSearchParams;
  userId: string;
  member: Member;
  request: IncomingMessage;
};
type Reply = { status?: number; body: unknown };
type Handler = (context: Context) => Reply | Promise<Reply>;
type Access = "open" | "token" | "member";

export type Route = { method: string; path: string; access: Access; handler: Handler };

const permissions = (c: Context): Permission[] => c.config.roles.get(c.member.role) ?? [];

function requirePermission(c: Context, permission: Permission, action: string): void {
  if (!permissions(c).includes(permission)) {
    throw new HttpError(403, "forbidden", `role ${c.member.role} has no "${permission}" permission: it cannot ${action}`);
  }
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "send the body as application/json");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Past the limit the rest is read and thrown away, so that the sender gets the 413.
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size <= MAX_BODY) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY) throw new HttpError(413, "too_large", `the body is larger than ${MAX_BODY} bytes`);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_json", "the body is not valid JSON");
  }
}

const invalid = (message: string) => new HttpError(422, "invalid_event", message);

async function addEvent(c: Context): Promise<Reply> {
  const body = (await readBody(c.request)) as { event?: unknown; to?: unknown } | null;
  const event = body?.event as Record<string, unknown> | undefined;
  if (event === undefined) throw invalid('event: the body must be {"event": {...}, "to": ["role"]}');
  const errors = validateMomentEvent(c.schema, event);
  if (errors.length === 0) errors.push(...semanticErrors(event));
  if (errors.length > 0) throw invalid(errors.join("; "));

  const projectId = c.params.project_id;
  if (event.project_id !== undefined && event.project_id !== projectId && event.project_id !== PLACEHOLDER_PROJECT) {
    throw invalid(`project_id: the event belongs to "${event.project_id}", it was sent to "${projectId}"`);
  }
  const to = body?.to ?? [];
  if (!Array.isArray(to) || to.some((role) => typeof role !== "string" || !role)) {
    throw invalid("to: must be a list of role names");
  }

  // Rights are checked before the id is looked up: a repeat gives nothing to someone without them.
  if (event.kind === "approve" || event.kind === "return") requirePermission(c, "approve", `send "${event.kind}"`);
  else requirePermission(c, "create", "create events");
  if (to.includes("agent")) requirePermission(c, "send_to_agents", "send to agents");
  const refused = (to as string[]).filter(
    (role) => !c.config.routes.some((r) => r.project_id === projectId && r.from === c.member.role && r.to === role),
  );
  if (refused.length > 0) {
    const pairs = refused.map((role) => `${c.member.role} -> ${role}`).join(", ");
    throw new HttpError(403, "route_forbidden", `the route table of ${projectId} has no ${pairs}`);
  }

  const existing = c.journal.find(event.marker_id as string);
  if (existing) {
    if (existing.project_id !== projectId) {
      throw new HttpError(409, "id_taken", "this marker_id is already used by another event");
    }
    const differs = !isDeepStrictEqual(existing.event, event) || !isDeepStrictEqual(existing.to, to);
    return { status: 200, body: { duplicate: true, differs, record: existing } };
  }
  const record = c.journal.append({ project_id: projectId, user_id: c.userId, role: c.member.role, to: to as string[], event });
  return { status: 201, body: { duplicate: false, differs: false, record } };
}

function whole(query: URLSearchParams, key: string, fallback: number): number {
  const raw = query.get(key);
  if (raw === null) return fallback;
  if (!/^\d{1,12}$/.test(raw)) throw new HttpError(400, "bad_query", `${key} must be a whole number`);
  return Number(raw);
}

function readEvents(c: Context): Reply {
  const after = whole(c.query, "after", 0);
  const limit = Math.min(Math.max(whole(c.query, "limit", 100), 1), MAX_PAGE);
  // seq equals the position in the journal plus one.
  const rest = c.journal.records.slice(after).filter((r) => r.project_id === c.params.project_id);
  const records = rest.slice(0, limit);
  return { body: { records, next: records.at(-1)?.seq ?? after, has_more: rest.length > records.length } };
}

function readEvent(c: Context): Reply {
  const record = c.journal.find(c.params.marker_id);
  if (!record || record.project_id !== c.params.project_id) throw new HttpError(404, "not_found", "no such event");
  return { body: { record } };
}

const inProject = <T extends { project_id: string }>(c: Context, items: T[]) =>
  items.filter((item) => item.project_id === c.params.project_id);

/** 503 once the journal is locked, so that the stand does not look healthy while it takes nothing. */
const health = (c: Context): Reply => ({
  status: c.journal.broken ? 503 : 200,
  body: { status: c.journal.broken ? "journal_unavailable" : "ok", records: c.journal.records.length },
});

const P = "/v1/projects/{project_id}";

export const ROUTES: Route[] = [
  { method: "GET", path: "/health", access: "open", handler: health },
  { method: "GET", path: "/openapi.json", access: "open", handler: (c) => ({ body: c.openapi }) },
  {
    method: "GET",
    path: "/v1/projects",
    access: "token",
    handler: (c) => ({
      body: {
        projects: c.config.members
          .filter((m) => m.user_id === c.userId)
          .map((m) => ({
            ...c.config.projects.find((p) => p.project_id === m.project_id)!,
            role: m.role,
            permissions: c.config.roles.get(m.role)!,
          })),
      },
    }),
  },
  { method: "GET", path: `${P}/assets`, access: "member", handler: (c) => ({ body: { assets: inProject(c, c.config.assets) } }) },
  { method: "GET", path: `${P}/routes`, access: "member", handler: (c) => ({ body: { routes: inProject(c, c.config.routes) } }) },
  {
    method: "GET",
    path: `${P}/members`,
    access: "member",
    handler: (c) => ({
      body: { members: inProject(c, c.config.members).map((m) => ({ ...m, name: c.config.users.get(m.user_id)!.name })) },
    }),
  },
  { method: "GET", path: `${P}/events`, access: "member", handler: readEvents },
  { method: "POST", path: `${P}/events`, access: "member", handler: addEvent },
  { method: "GET", path: `${P}/events/{marker_id}`, access: "member", handler: readEvent },
];

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split("/");
  const actual = path.split("/");
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < expected.length; i++) {
    if (expected[i].startsWith("{")) {
      if (!actual[i]) return null;
      try {
        params[expected[i].slice(1, -1)] = decodeURIComponent(actual[i]);
      } catch {
        return null;
      }
    } else if (expected[i] !== actual[i]) return null;
  }
  return params;
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  response.end(JSON.stringify(body));
}

export type AppOptions = { config: unknown; journalPath: string; log?: (line: string) => void };

export function createApp(options: AppOptions): Server {
  const log = options.log ?? ((line: string) => console.log(line));
  const config = parseConfig(options.config);
  const schema = readJson("../../docs/schemas/moment_event.v1.schema.json");
  const openapi = readJson("../openapi.json");
  const journal = new Journal(options.journalPath, log);

  const server = createServer(async (request, response) => {
    // Only the path is logged: a query string or a header could carry a token.
    // Concatenated, not resolved against a base: "//x" must stay a path, not become a host.
    const url = new URL(`http://localhost${request.url?.startsWith("/") ? request.url : "/-"}`);
    let userId = "";
    let status = 500;
    try {
      const matches = ROUTES.map((route) => ({ route, params: matchPath(route.path, url.pathname) })).filter((m) => m.params);
      if (matches.length === 0) throw new HttpError(404, "not_found", "no such path");
      const match = matches.find((m) => m.route.method === request.method);
      if (!match) {
        status = 405;
        const allow = matches.map((m) => m.route.method).join(", ");
        send(response, status, { error: { code: "method_not_allowed", message: `allowed here: ${allow}` } }, { allow });
        return;
      }
      const params = match.params!;
      let member: Member | undefined;
      if (match.route.access !== "open") {
        const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
        userId = (token && config.tokens.get(hashToken(token))) || "";
        if (!userId) throw new HttpError(401, "unauthorized", "a valid bearer token is required");
      }
      if (match.route.access === "member") {
        member = config.members.find((m) => m.user_id === userId && m.project_id === params.project_id);
        // A stranger learns nothing about the project, not even that it exists.
        if (!member) throw new HttpError(404, "not_found", "no such project");
      }
      const context: Context = {
        config, journal, schema, openapi, params, userId, request,
        query: url.searchParams,
        member: member!,
      };
      if (member && request.method === "GET") requirePermission(context, "view", "read the project");
      const reply = await match.route.handler(context);
      status = reply.status ?? 200;
      send(response, status, reply.body);
    } catch (thrown) {
      const error = thrown instanceof JournalUnavailable ? new HttpError(503, "journal_unavailable", thrown.message) : thrown;
      const known = error instanceof HttpError;
      status = known ? error.status : 500;
      if (!known) log(`error: ${error instanceof Error ? error.message : String(error)}`);
      send(response, status, {
        error: { code: known ? error.code : "internal", message: known ? error.message : "internal error" },
      });
    } finally {
      log(`${request.method} ${url.pathname} ${status} ${userId || "-"}`);
    }
  });
  server.on("close", () => journal.close());
  return server;
}
