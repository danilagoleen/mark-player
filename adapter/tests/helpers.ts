// Stand for the adapter tests: the real reference server plus a player double.
// The double reads inbox/ and writes ack/ as protocol of step 3 says, and runs the player's
// own pure functions, so that the adapter is checked against what the player really does.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../server/src/app.ts";
import { AgentVerbError, ackErrorFor, buildAck, exportMarkersScope, parseAgentCommand } from "../../src/lib/agentQueue";
import { computeContentHash } from "../../src/lib/contentHash";
import { buildImportedMarkers, extractMarkerEntries } from "../../src/lib/markersJson";
import { decideMarkersImportTarget, readSidecarBinding } from "../../src/lib/markersImport";
import { exportToSidecar } from "../../src/srtUtils";
import { createAdapter } from "../src/sync.ts";

export const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
export const serverConfig = () => readJson(join(import.meta.dirname, "../../server/config.example.json"));
export const token = (user: string) => `example-token-${user}-not-a-secret`;

export const MEDIA_BYTES = new Uint8Array(200_000).map((_, i) => i % 251);
export const OTHER_BYTES = new Uint8Array(150_000).map((_, i) => i % 13);

/** The key the player on macOS uses for an open file: an asset URL, not the path. */
export const assetKey = (path: string) => `asset://localhost/${encodeURIComponent(path)}`;

async function hashOf(bytes: Uint8Array) {
  return computeContentHash(bytes.length, bytes.slice(0, 65536), bytes.slice(-65536));
}

export async function startServer(dir = mkdtempSync(join(tmpdir(), "mma-server-")), port = 0) {
  const journalPath = join(dir, "journal.jsonl");
  const app = createApp({ config: serverConfig(), journalPath, log: () => {} });
  await new Promise<void>((done) => app.listen(port, "127.0.0.1", done));
  const actual = (app.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${actual}`;
  const records = () =>
    existsSync(journalPath)
      ? readFileSync(journalPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
      : [];
  const stop = () =>
    new Promise<void>((done) => {
      app.close(() => done());
      app.closeAllConnections();
    });
  return { dir, port: actual, url, records, stop };
}

export function playerDouble(root: string) {
  const dir = join(root, "player");
  for (const sub of ["inbox/done", "ack", "exports"]) mkdirSync(join(dir, sub), { recursive: true });
  const player = {
    dir,
    /** Raw path of the open video, null when nothing is open. */
    open: null as string | null,
    hash: null as string | null,
    markers: [] as any[],
    /** Every path the player was made to open by an import. */
    opened: [] as string[],
    seen: [] as { verb: string; status: string; quiet: boolean }[],
    async openVideo(path: string) {
      player.open = path;
      player.hash = await hashOf(readFileSync(path));
    },
    mark(id: string, anchor: number, extra: Record<string, unknown> = {}) {
      player.markers.push({
        marker_id: id,
        kind: "comment",
        project_id: "cut_demo",
        media_path: assetKey(player.open!),
        content_hash: player.hash,
        start_sec: anchor - 0.5,
        end_sec: anchor + 0.5,
        anchor_sec: anchor,
        label: "Comment",
        text: "note",
        author: "Anna",
        created_at: "2026-12-27T10:00:00.000Z",
        ...extra,
      });
    },
    visible: () => player.markers.filter((m) => m.content_hash === player.hash),
    async tick() {
      for (const name of readdirSync(join(dir, "inbox"))) {
        if (!name.endsWith(".cmd.json")) continue;
        const stem = name.slice(0, -".cmd.json".length);
        const ackPath = join(dir, "ack", `${stem}.ack.json`);
        const cmdPath = join(dir, "inbox", name);
        if (existsSync(ackPath)) {
          renameSync(cmdPath, join(dir, "inbox/done", name));
          continue;
        }
        const parsed = parseAgentCommand(JSON.parse(readFileSync(cmdPath, "utf8")));
        if (!parsed.ok) throw new Error(`the player would refuse the command: ${parsed.code}`);
        const { id, verb, args } = parsed.cmd;
        const done = (result: any) => buildAck({ id, verb, status: "done", result });
        const fail = (code: string) => buildAck({ id, verb, status: "error", error: { code, message: code } });
        let ack;
        if (verb === "export_markers") {
          const mine = player.visible();
          if (exportMarkersScope(args) === null) ack = fail("invalid_args");
          else if (!player.open) ack = fail("need_video");
          else if (!mine.length) {
            const error = new AgentVerbError("no_markers", "no_markers", { media_path: player.open, content_hash: player.hash });
            ack = buildAck({ id, verb, status: "error", error: ackErrorFor(error) });
          }
          else {
            const file = join(dir, "exports", `${id}.markers.json`);
            writeFileSync(file, exportToSidecar(mine, [], assetKey(player.open), player.hash));
            ack = done({ path: file, markers: mine.length, media_path: assetKey(player.open) });
          }
        } else if (verb === "import_markers") {
          const doc = JSON.parse(readFileSync(args.path as string, "utf8"));
          const binding = readSidecarBinding(doc);
          const target = decideMarkersImportTarget(binding, player.open, true);
          if (target.mode === "need-video") ack = fail("need_video");
          else if (target.mode === "open" && !existsSync(target.path)) ack = fail("open_failed");
          else {
            if (target.mode === "open") {
              await player.openVideo(target.path);
              player.opened.push(target.path);
            }
            const built = buildImportedMarkers(extractMarkerEntries(doc), {
              media: assetKey(player.open!),
              hash: player.hash,
              playhead: 0,
              now: new Date().toISOString(),
              seenIds: new Set(player.markers.map((m) => m.marker_id)),
              fallbackAuthor: "local",
              createId: () => "created",
              labelFor: (kind) => kind,
            });
            player.markers.push(...built.added);
            ack = done({ added: built.added.length, duplicates: built.dupes, skipped: built.skipped, media_path: assetKey(player.open!) });
          }
        } else ack = fail("unknown_verb");
        player.seen.push({ verb, status: ack.status, quiet: args.quiet === true });
        writeFileSync(ackPath, JSON.stringify(ack));
      }
    },
  };
  let busy: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const run = () => {
    timer ??= setInterval(() => (busy ??= player.tick().finally(() => (busy = null))), 5);
  };
  const stop = async () => {
    clearInterval(timer);
    timer = undefined;
    await busy;
  };
  run();
  return { player, run, stop };
}

export type Seat = Awaited<ReturnType<typeof seat>>;

/** One user's machine: its own player, its own copy of the video, its own adapter. */
export async function seat(serverUrl: string, user: string, role: string, options: { config?: Record<string, unknown>; player?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), `mma-${user}-`));
  mkdirSync(join(root, "media"));
  const video = join(root, "media", "episode 1.mov");
  writeFileSync(video, MEDIA_BYTES);
  const double = playerDouble(root);
  if (options.player === false) double.stop();
  const dataDir = join(root, "adapter");
  const config = {
    server: serverUrl,
    project_id: "demo_show",
    token: token(user),
    identity: { user_id: `u_${user}`, role, station: `${user}-station` },
    media: [{ asset_id: "demo_asset_1", path: video, fps: 25 }],
    player_dir: double.player.dir,
    data_dir: dataDir,
    ...options.config,
  };
  const logs: string[] = [];
  const start = () => createAdapter(config, { log: (line: string) => logs.push(line), ackTimeoutMs: 500, env: {} });
  let adapter = start();
  return {
    root,
    video,
    config,
    logs,
    dataDir,
    player: double.player,
    /** The player stops polling its inbox, as if it were closed. */
    pause: double.stop,
    resume: double.run,
    sync: () => adapter.syncOnce(),
    restart: () => void (adapter = start()),
    state: () => readJson(join(dataDir, "state.json")),
    close() {
      double.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
