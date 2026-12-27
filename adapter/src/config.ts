import { isAbsolute, resolve, sep } from "node:path";

export type Media = { asset_id: string; path: string; fps?: number };
export type Config = {
  server: string;
  project_id: string;
  token: string;
  identity: { user_id: string; role: string; station: string };
  to: string[];
  media: Media[];
  player_dir: string;
  data_dir: string;
  poll_sec: number;
};

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

function text(source: Raw, key: string, name = key): string {
  const value = source[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`config: ${name} is required`);
  return value.trim();
}

function folder(source: Raw, key: string): string {
  const value = text(source, key);
  if (!isAbsolute(value)) throw new Error(`config: ${key} must be an absolute path`);
  return resolve(value);
}

export function parseConfig(raw: unknown, env: Record<string, string | undefined>): Config {
  if (!isObject(raw)) throw new Error("config: must be a JSON object");
  const server = text(raw, "server").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(server)) throw new Error("config: server must start with http:// or https://");

  const identity = raw.identity;
  if (!isObject(identity)) throw new Error("config: identity is required");

  const token = env.MOMENT_TOKEN?.trim() || (typeof raw.token === "string" ? raw.token.trim() : "");
  if (!token) throw new Error("config: no token; set MOMENT_TOKEN or the token field of a config outside the repository");

  if (!Array.isArray(raw.media) || raw.media.length === 0) throw new Error("config: media is required");
  const media = raw.media.map((item, i): Media => {
    if (!isObject(item)) throw new Error(`config: media[${i}] must be an object`);
    const path = text(item, "path", `media[${i}].path`);
    if (!isAbsolute(path)) throw new Error(`config: media[${i}].path must be an absolute path`);
    const fps = item.fps;
    if (fps !== undefined && !(typeof fps === "number" && fps > 0)) throw new Error(`config: media[${i}].fps must be a positive number`);
    return { asset_id: text(item, "asset_id", `media[${i}].asset_id`), path, ...(typeof fps === "number" ? { fps } : {}) };
  });

  const to = raw.to ?? [];
  if (!Array.isArray(to) || to.some((role) => typeof role !== "string" || !role)) throw new Error("config: to must be a list of role names");

  const player_dir = folder(raw, "player_dir");
  const data_dir = folder(raw, "data_dir");
  // The player reads the import file under its fs scope, which does not match hidden folders.
  if (data_dir.split(sep).some((part) => part.startsWith("."))) throw new Error("config: data_dir must not be inside a hidden folder");
  if (player_dir === data_dir) throw new Error("config: data_dir must not be the player_dir");

  const poll = raw.poll_sec ?? 15;
  if (typeof poll !== "number" || !(poll >= 1)) throw new Error("config: poll_sec must be a number of seconds, 1 or more");

  return {
    server,
    project_id: text(raw, "project_id"),
    token,
    identity: {
      user_id: text(identity, "user_id", "identity.user_id"),
      role: text(identity, "role", "identity.role"),
      station: text(identity, "station", "identity.station"),
    },
    to: to as string[],
    media,
    player_dir,
    data_dir,
    poll_sec: poll,
  };
}
