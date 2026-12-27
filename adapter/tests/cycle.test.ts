import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OTHER_BYTES, assetKey, seat, startServer, token, type Seat } from "./helpers.ts";

// Every path the file system was asked for, to show that one seat never reaches into another.
const touched = vi.hoisted(() => [] as string[]);
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const spy = <F extends (...args: any[]) => any>(fn: F) =>
    ((...args: any[]) => {
      for (const arg of args.slice(0, 2)) if (typeof arg === "string" && arg.startsWith("/")) touched.push(arg);
      return fn(...args);
    }) as F;
  const names = ["readFileSync", "writeFileSync", "readdirSync", "renameSync", "rmSync", "unlinkSync", "openSync", "existsSync", "statSync", "mkdirSync", "realpathSync"] as const;
  const wrapped = Object.fromEntries(names.map((name) => [name, spy(real[name] as any)]));
  return { ...real, ...wrapped, default: { ...real, ...wrapped } };
});

let server: Awaited<ReturnType<typeof startServer>>;
let a: Seat;
let b: Seat;

beforeEach(async () => {
  server = await startServer();
  a = await seat(server.url, "field", "field");
  b = await seat(server.url, "editor", "editor");
  await a.player.openVideo(a.video);
});
afterEach(async () => {
  a.close();
  b.close();
  await server.stop();
});

describe("cycle player → server → player", () => {
  it("sends a comment of A with authorship from the adapter configuration", async () => {
    a.player.mark("m1", 12.5, { text: "boom is in the frame" });
    await a.sync();
    const [record] = server.records();
    expect(record).toMatchObject({ user_id: "u_field", role: "field", project_id: "demo_show" });
    expect(record.event).toMatchObject({
      marker_id: "m1",
      kind: "comment",
      anchor_sec: 12.5,
      text: "boom is in the frame",
      author: "Anna",
      user_id: "u_field",
      role: "field",
      station: "field-station",
      asset_id: "demo_asset_1",
      project_id: "demo_show",
      fps: 25,
      contract: "vetka.cut.moment_event/1",
    });
  });

  it("sends no local path and no player URL to the server", async () => {
    a.player.mark("m1", 12.5);
    await a.sync();
    const journal = JSON.stringify(server.records());
    expect(journal).not.toContain("media_path");
    expect(journal).not.toContain("asset://");
    expect(journal).not.toContain(encodeURIComponent(a.root));
    expect(journal).not.toContain(a.root);
  });

  it("shows the comment to B on the same moment within one frame, with author and role", async () => {
    a.player.mark("m1", 12.48);
    await a.sync();
    await b.sync();
    const [seen] = b.player.visible();
    expect(seen).toBeDefined();
    expect(Math.abs(seen.anchor_sec - 12.48)).toBeLessThanOrEqual(1 / seen.fps);
    expect(seen).toMatchObject({ marker_id: "m1", author: "Anna", user_id: "u_field", role: "field", text: "note" });
    expect(b.player.opened).toEqual([b.video]);
    expect(seen.media_path).toBe(assetKey(b.video));
  });

  it("takes user_id and role of others from the server record, not from their claim", async () => {
    a.player.mark("m1", 3, { user_id: "u_producer", role: "producer" });
    await a.sync();
    await b.sync();
    expect(b.player.visible()[0]).toMatchObject({ user_id: "u_field", role: "field" });
  });

  it("puts an event that has only start_sec on its moment, not under the playhead", async () => {
    const answer = await fetch(`${server.url}/v1/projects/demo_show/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${token("producer")}`, "content-type": "application/json" },
      body: JSON.stringify({ event: { marker_id: "phone-1", kind: "comment", start_sec: 42, text: "from a phone" } }),
    });
    expect(answer.status).toBe(201);
    await b.sync();
    expect(b.player.visible()[0]).toMatchObject({ marker_id: "phone-1", anchor_sec: 42 });
  });

  it("repeats make no duplicates and nothing echoes back", async () => {
    a.player.mark("m1", 12.5);
    for (let i = 0; i < 2; i++) {
      await a.sync();
      await b.sync();
    }
    expect(server.records()).toHaveLength(1);
    expect(a.player.markers).toHaveLength(1);
    expect(b.player.markers).toHaveLength(1);
    expect(b.state().incoming).toEqual([]);
    expect(b.player.seen.filter((s) => s.verb === "import_markers")).toHaveLength(1);
  });

  it("keeps approve as approve through the round trip", async () => {
    a.player.mark("m1", 1, { kind: "favorite", event_kind: "approve" });
    const c = await seat(server.url, "producer", "producer");
    await c.player.openVideo(c.video);
    c.player.mark("m2", 2, { kind: "favorite", event_kind: "approve" });
    await c.sync();
    await b.sync();
    expect(server.records()[0].event.kind).toBe("approve");
    expect(b.player.visible()[0]).toMatchObject({ kind: "favorite", event_kind: "approve" });
    c.close();
  });

  it("does not send markers of a video that is not in its media list", async () => {
    const other = join(a.root, "media", "private.mov");
    writeFileSync(other, OTHER_BYTES);
    await a.player.openVideo(other);
    a.player.mark("secret", 1);
    await a.sync();
    expect(server.records()).toEqual([]);
  });

  it("does not switch away from another video the user has marked; delivers later", async () => {
    a.player.mark("m1", 12.5);
    await a.sync();
    const other = join(b.root, "media", "other.mov");
    writeFileSync(other, OTHER_BYTES);
    await b.player.openVideo(other);
    b.player.mark("own", 1);
    await b.sync();
    expect(b.player.open).toBe(other);
    expect(b.state().incoming).toHaveLength(1);
    await b.player.openVideo(b.video);
    b.player.mark("b2", 2);
    await b.sync();
    expect(b.player.visible().map((m) => m.marker_id).sort()).toEqual(["b2", "m1"]);
    expect(b.state().incoming).toEqual([]);
  });

  it("leaves no command, ack or export files of its own behind", async () => {
    a.player.mark("m1", 12.5);
    await a.sync();
    await b.sync();
    await a.sync();
    await b.sync();
    for (const s of [a, b]) {
      for (const sub of ["inbox", "inbox/done", "ack", "exports"]) {
        expect(readdirSync(join(s.player.dir, sub)).filter((n) => n.startsWith("mma-"))).toEqual([]);
      }
    }
  });

  it("A and B work in separate folders and neither reads the other's", async () => {
    a.player.mark("m1", 12.5);
    expect(a.config.data_dir).not.toBe(b.config.data_dir);
    expect(a.config.player_dir).not.toBe(b.config.player_dir);
    // Only one machine's player runs at a time, so that each window holds one seat.
    await b.pause();
    touched.length = 0;
    await a.sync();
    expect(touched.filter((p) => p.startsWith(b.root))).toEqual([]);
    expect(touched.some((p) => p.startsWith(a.dataDir))).toBe(true);
    await a.pause();
    b.resume();
    touched.length = 0;
    await b.sync();
    expect(touched.filter((p) => p.startsWith(a.root))).toEqual([]);
    expect(b.player.visible()).toHaveLength(1);
  });

  it("asks the player quietly, so that it does not notify on every cycle", async () => {
    a.player.mark("m1", 12.5);
    await a.sync();
    await b.sync();
    expect([...a.player.seen, ...b.player.seen].filter((c) => !c.quiet)).toEqual([]);
    expect(b.player.seen.map((c) => c.verb)).toContain("import_markers");
  });

  it("does not switch away from an open video that has no markers yet", async () => {
    const other = join(b.root, "media", "other.mov");
    writeFileSync(other, OTHER_BYTES);
    await b.player.openVideo(other);
    a.player.mark("m1", 12.5);
    await a.sync();
    await b.sync();
    expect(b.player.open).toBe(other);
    expect(b.player.opened).toEqual([]);
    expect(b.state().incoming).toHaveLength(1);
  });
});
