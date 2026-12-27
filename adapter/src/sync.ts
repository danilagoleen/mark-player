// One cycle: take the human's markers out of the player, send them, take the others' events
// from the server, put them into the player. Each step keeps its result on disk before the next.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { parseConfig, type Media } from "./config.ts";
import { writeAtomic } from "./files.ts";
import { contentHashOfFile, pathFromMediaKey } from "./media.ts";
import { PlayerUnavailable, createPlayer } from "./player.ts";
import { createServerClient } from "./server.ts";
import { openState, type MomentEvent } from "./state.ts";

export type Options = { log?: (line: string) => void; ackTimeoutMs?: number; env?: Record<string, string | undefined> };

const CONTRACT = "vetka.cut.moment_event/1";

export function createAdapter(raw: unknown, options: Options = {}) {
  const config = parseConfig(raw, options.env ?? process.env);
  const log = options.log ?? ((line: string) => console.log(line));
  const player = createPlayer(config.player_dir, options.ackTimeoutMs ?? 10_000);
  const server = createServerClient(config.server, config.project_id, config.token);
  const { state, save } = openState(config.data_dir);

  const hashes = new Map<string, string | null>();
  /** Hash of a configured video; a file that is not there yet is asked again next time. */
  function hashOf(media: Media): string | null {
    let hash = hashes.get(media.path);
    if (!hash) {
      try {
        hash = contentHashOfFile(media.path);
        hashes.set(media.path, hash);
      } catch {
        log(`media: cannot read ${media.asset_id}`);
        return null;
      }
    }
    return hash;
  }

  const mediaOf = (key: unknown, hash: unknown): Media | undefined => {
    const path = typeof key === "string" ? pathFromMediaKey(key) : null;
    return (
      (typeof hash === "string" && hash ? config.media.find((m) => hashOf(m) === hash) : undefined) ??
      config.media.find((m) => m.path === path)
    );
  };

  /** Puts the player's new markers into the outbox. Returns the video open in the player, if it says. */
  async function collect(): Promise<{ open: Media | "other" | null }> {
    const ack = await player.run("export_markers", { scope: "current", quiet: true });
    if (ack.status !== "done") {
      const code = ack.error?.code ?? ack.status;
      if (code !== "need_video" && code !== "no_markers") log(`player: export_markers ${code}`);
      // A video with no markers yet is still a video somebody is watching.
      const { media_path, content_hash } = ack.error ?? {};
      return { open: media_path || content_hash ? (mediaOf(media_path, content_hash) ?? "other") : null };
    }
    const doc = player.readExport(String(ack.result?.path)) as {
      media_path?: unknown;
      content_hash?: unknown;
      markers?: Record<string, unknown>[];
    };
    const media = mediaOf(doc.media_path, doc.content_hash);
    // A video outside the list is private: nothing about it leaves the machine.
    if (!media) return { open: "other" };
    const queued = new Set([...state.outbox, ...state.incoming].map((e) => e.marker_id));
    for (const marker of doc.markers ?? []) {
      const id = marker.marker_id;
      if (typeof id !== "string" || !id || Object.hasOwn(state.known, id) || queued.has(id)) continue;
      const { media_path: _path, ...fields } = marker;
      const hash = hashOf(media);
      state.outbox.push({
        ...config.identity,
        ...(media.fps ? { fps: media.fps } : {}),
        ...fields,
        marker_id: id,
        contract: CONTRACT,
        project_id: config.project_id,
        asset_id: media.asset_id,
        ...(hash ? { content_hash: hash } : {}),
      });
    }
    save();
    return { open: media };
  }

  async function push(): Promise<void> {
    while (state.outbox.length > 0) {
      const event = state.outbox[0];
      const sent = await server.send(event, config.to);
      if (sent.kind === "later") {
        log(`server: ${sent.reason}; ${state.outbox.length} event(s) wait in the queue`);
        return;
      }
      state.outbox.shift();
      if (sent.kind === "stored") {
        state.known[event.marker_id] = "sent";
        if (sent.differs) log(`server: ${event.marker_id} is stored in an earlier form; the change was not applied`);
      } else {
        state.known[event.marker_id] = "rejected";
        state.rejected.push({ marker_id: event.marker_id, status: sent.status, code: sent.code });
        log(`server: refused ${event.marker_id}: ${sent.status} ${sent.code}`);
      }
      save();
    }
  }

  async function pull(): Promise<void> {
    for (let more = true; more; ) {
      const page = await server.after(state.cursor);
      const queued = new Set([...state.outbox, ...state.incoming].map((e) => e.marker_id));
      for (const record of page.records) {
        const id = record.event.marker_id;
        if (Object.hasOwn(state.known, id) || queued.has(id)) continue;
        // Who wrote it is what the server saw by the token, not what the event claims.
        state.incoming.push({ ...record.event, user_id: record.user_id, role: record.role });
      }
      state.cursor = page.next;
      more = page.has_more;
      save();
    }
  }

  const targetOf = (event: MomentEvent): Media | undefined =>
    config.media.find((m) => m.asset_id === event.asset_id) ??
    (typeof event.content_hash === "string" ? config.media.find((m) => hashOf(m) === event.content_hash) : undefined) ??
    (event.asset_id === undefined && config.media.length === 1 ? config.media[0] : undefined);

  /** Imports the waiting events of one video. Another video the user has marked is left in place. */
  async function deliver(open: Media | "other" | null): Promise<void> {
    const waiting = state.incoming.map((event) => ({ event, media: targetOf(event) }));
    const target = open === null ? waiting.find((w) => w.media)?.media : waiting.find((w) => w.media === open)?.media;
    if (!target) {
      if (waiting.length > 0) log(`player: ${waiting.length} event(s) wait for their video to be opened`);
      return;
    }
    const batch = waiting.filter((w) => w.media === target).map((w) => w.event);
    const file = join(config.data_dir, "import.markers.json");
    const hash = hashOf(target);
    if (!hash) return;
    writeAtomic(
      file,
      JSON.stringify({
        media_path: target.path,
        content_hash: hash,
        // The player takes the place from anchor_sec and would use the playhead without it.
        markers: batch.map(({ media_path: _path, content_hash: _hash, ...event }) => ({ anchor_sec: event.start_sec, ...event })),
      }),
    );
    const ack = await player.run("import_markers", { path: file, quiet: true });
    if (ack.status !== "done") {
      log(`player: import_markers ${ack.error?.code ?? ack.status}; ${batch.length} event(s) stay in the queue`);
      return;
    }
    const done = new Set(batch.map((e) => e.marker_id));
    for (const id of done) state.known[id] = "received";
    state.incoming = state.incoming.filter((e) => !done.has(e.marker_id));
    save();
    rmSync(file, { force: true });
    log(`player: ${done.size} event(s) imported`);
  }

  async function cycle(): Promise<void> {
    player.sweep();
    let open: Media | "other" | null = null;
    let playerIsThere = true;
    const withoutPlayer = (error: unknown) => {
      if (!(error instanceof PlayerUnavailable)) throw error;
      playerIsThere = false;
      log(`player: ${error.message}`);
    };
    try {
      ({ open } = await collect());
    } catch (error) {
      withoutPlayer(error);
    }
    await push();
    try {
      await pull();
    } catch (error) {
      log(error instanceof Error ? error.message : String(error));
    }
    if (playerIsThere) await deliver(open).catch(withoutPlayer);
    player.sweep();
  }

  let running: Promise<void> | null = null;
  return {
    pollSec: config.poll_sec,
    /** Never two cycles at once: a second call joins the running one. */
    syncOnce: (): Promise<void> => (running ??= cycle().finally(() => (running = null))),
  };
}
