import { createHash } from "node:crypto";

export const PERMISSIONS = ["view", "create", "approve", "send_to_agents"] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type User = { user_id: string; name: string };
export type Project = { project_id: string; title: string };
export type Asset = { asset_id: string; project_id: string; title: string; content_hash?: string };
export type Member = { project_id: string; user_id: string; role: string };
export type RouteRule = { project_id: string; from: string; to: string };

export type Config = {
  roles: Map<string, Permission[]>;
  users: Map<string, User>;
  /** sha256 of the token -> user_id; the tokens themselves are not kept. */
  tokens: Map<string, string>;
  projects: Project[];
  assets: Asset[];
  members: Member[];
  routes: RouteRule[];
};

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function fail(message: string): never {
  throw new Error(`config: ${message}`);
}

function list(raw: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const value = raw[key];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "object" || v === null)) fail(`${key} must be a list of objects`);
  return value as Record<string, unknown>[];
}

function text(item: Record<string, unknown>, key: string, where: string): string {
  const value = item[key];
  if (typeof value !== "string" || !value) fail(`${where}: ${key} must be a non-empty string`);
  return value;
}

export function parseConfig(raw: unknown): Config {
  if (typeof raw !== "object" || raw === null) fail("must be a JSON object");
  const source = raw as Record<string, unknown>;

  const roles = new Map<string, Permission[]>();
  for (const [role, permissions] of Object.entries((source.roles ?? {}) as Record<string, unknown>)) {
    if (!Array.isArray(permissions) || permissions.some((p) => !PERMISSIONS.includes(p))) {
      fail(`role ${role}: permissions must be a list of ${PERMISSIONS.join(", ")}`);
    }
    roles.set(role, permissions as Permission[]);
  }

  const users = new Map<string, User>();
  const tokens = new Map<string, string>();
  for (const item of list(source, "users")) {
    const user_id = text(item, "user_id", "users");
    if ("password" in item) fail(`user ${user_id}: a password is not accepted, only a token`);
    if (users.has(user_id)) fail(`user ${user_id} is listed twice`);
    const token = text(item, "token", `user ${user_id}`);
    // The message never carries the token value.
    if (token.length < 16) fail(`user ${user_id}: token is shorter than 16 characters`);
    const hash = hashToken(token);
    if (tokens.has(hash)) fail(`user ${user_id}: token is already used by another user`);
    tokens.set(hash, user_id);
    users.set(user_id, { user_id, name: text(item, "name", `user ${user_id}`) });
  }

  const projects = list(source, "projects").map((p) => ({
    project_id: text(p, "project_id", "projects"),
    title: text(p, "title", "projects"),
  }));
  const knownProject = (id: string, where: string) => {
    if (!projects.some((p) => p.project_id === id)) fail(`${where}: unknown project ${id}`);
    return id;
  };

  const assets = list(source, "assets").map((a): Asset => ({
    asset_id: text(a, "asset_id", "assets"),
    project_id: knownProject(text(a, "project_id", "assets"), "assets"),
    title: text(a, "title", "assets"),
    ...(typeof a.content_hash === "string" ? { content_hash: a.content_hash } : {}),
  }));

  const members: Member[] = [];
  for (const m of list(source, "members")) {
    const member = {
      project_id: knownProject(text(m, "project_id", "members"), "members"),
      user_id: text(m, "user_id", "members"),
      role: text(m, "role", "members"),
    };
    if (!users.has(member.user_id)) fail(`members: unknown user ${member.user_id}`);
    if (!roles.has(member.role)) fail(`members: unknown role ${member.role}`);
    if (members.some((o) => o.project_id === member.project_id && o.user_id === member.user_id)) {
      fail(`members: ${member.user_id} has two roles in ${member.project_id}`);
    }
    members.push(member);
  }

  const routes = list(source, "routes").map((r) => {
    const rule = {
      project_id: knownProject(text(r, "project_id", "routes"), "routes"),
      from: text(r, "from", "routes"),
      to: text(r, "to", "routes"),
    };
    for (const role of [rule.from, rule.to]) if (!roles.has(role)) fail(`routes: unknown role ${role}`);
    return rule;
  });

  return { roles, users, tokens, projects, assets, members, routes };
}
