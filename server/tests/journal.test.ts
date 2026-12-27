import { appendFileSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EVENTS, event, startStand, type Stand } from "./helpers.ts";

let stand: Stand;
beforeEach(async () => {
  stand = await startStand();
});
afterEach(async () => {
  await stand.destroy();
});

describe("append and read", () => {
  it("adds an event and records who the server saw, not who the event claims", async () => {
    const res = await stand.call("POST", EVENTS, "field", {
      event: event("m1", "favorite", { author: "someone else", user_id: "u_editor", role: "editor" }),
    });
    expect(res.status).toBe(201);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.record).toMatchObject({ seq: 1, project_id: "demo_show", user_id: "u_field", role: "field" });
    expect(res.body.record.event.user_id).toBe("u_editor");
  });

  it("is idempotent by marker_id and says when the repeated content differs", async () => {
    const first = await stand.call("POST", EVENTS, "field", { event: event("m1") });
    const again = await stand.call("POST", EVENTS, "field", { event: event("m1") });
    const changed = await stand.call("POST", EVENTS, "field", { event: event("m1", "comment", { text: "other" }) });
    expect([first.status, again.status, changed.status]).toEqual([201, 200, 200]);
    expect(again.body).toMatchObject({ duplicate: true, differs: false, record: first.body.record });
    expect(changed.body).toMatchObject({ duplicate: true, differs: true, record: first.body.record });
    expect(readFileSync(stand.journalPath, "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("reads by cursor", async () => {
    for (const id of ["a", "b", "c"]) await stand.call("POST", EVENTS, "field", { event: event(id) });
    const page = await stand.call("GET", `${EVENTS}?limit=2`, "guest");
    expect(page.status).toBe(200);
    expect(page.body.records.map((r: any) => r.event.marker_id)).toEqual(["a", "b"]);
    expect(page.body).toMatchObject({ next: 2, has_more: true });
    const rest = await stand.call("GET", `${EVENTS}?after=${page.body.next}`, "guest");
    expect(rest.body.records.map((r: any) => r.event.marker_id)).toEqual(["c"]);
    expect(rest.body).toMatchObject({ next: 3, has_more: false });
    const bad = await stand.call("GET", `${EVENTS}?after=x`, "guest");
    expect(bad.status).toBe(400);
  });

  it("has no way to change or delete a record", async () => {
    await stand.call("POST", EVENTS, "field", { event: event("m1") });
    for (const path of [EVENTS, `${EVENTS}/m1`]) {
      for (const method of ["PUT", "DELETE", "PATCH"]) {
        const res = await stand.call(method, path, "editor", method === "DELETE" ? undefined : {});
        expect([method, path, res.status]).toEqual([method, path, 405]);
        expect(res.headers.get("allow")).toBeTruthy();
      }
    }
    const one = await stand.call("GET", `${EVENTS}/m1`, "guest");
    expect(one.body.record.event.text).toBe("note");
  });

  it("serves projects, assets, members and route rules", async () => {
    expect((await stand.call("GET", "/v1/projects", "field")).body.projects).toEqual([
      { project_id: "demo_show", title: "Demo show", role: "field", permissions: ["view", "create"] },
    ]);
    expect((await stand.call("GET", "/v1/projects/demo_show/assets", "guest")).body.assets[0].asset_id).toBe("demo_asset_1");
    expect((await stand.call("GET", "/v1/projects/demo_show/routes", "guest")).body.routes).toHaveLength(8);
    const members = await stand.call("GET", "/v1/projects/demo_show/members", "guest");
    expect(members.body.members).toHaveLength(6);
    expect(JSON.stringify(members.body)).not.toContain("example-token");
  });
});

describe("restart", () => {
  it("restores the journal from the file and continues the sequence", async () => {
    await stand.call("POST", EVENTS, "field", { event: event("m1") });
    await stand.stop();
    stand = await startStand({ dir: stand.dir });
    const repeat = await stand.call("POST", EVENTS, "field", { event: event("m1") });
    expect(repeat.body.duplicate).toBe(true);
    const next = await stand.call("POST", EVENTS, "field", { event: event("m2") });
    expect(next.body.record.seq).toBe(2);
  });

  it("drops a half-written last line and keeps the rest", async () => {
    await stand.call("POST", EVENTS, "field", { event: event("m1") });
    await stand.stop();
    appendFileSync(stand.journalPath, '{"seq":2,"eve');
    stand = await startStand({ dir: stand.dir });
    expect(stand.logs.join("\n")).toContain("half-written");
    const next = await stand.call("POST", EVENTS, "field", { event: event("m2") });
    expect(next.body.record.seq).toBe(2);
    expect(readFileSync(stand.journalPath, "utf8")).not.toContain('"eve{');
  });

  it("refuses to start on a damaged line in the middle", async () => {
    await stand.stop();
    appendFileSync(stand.journalPath, 'garbage\n');
    await expect(startStand({ dir: stand.dir })).rejects.toThrow(/line 1/);
    stand = await startStand();
  });
});

describe("odd request lines", () => {
  it("survives a path that is not a URL path", async () => {
    const { request } = await import("node:http");
    const port = Number(new URL(stand.base).port);
    const status = (path: string) =>
      new Promise<number>((done, fail) => {
        const req = request({ host: "127.0.0.1", port, path, timeout: 1000 }, (res) => {
          res.resume();
          done(res.statusCode!);
        });
        req.on("timeout", () => req.destroy(new Error(`no answer for ${path}`)));
        req.on("error", fail);
        req.end();
      });
    expect(await status("//")).toBe(404);
    expect(await status("//elsewhere/health")).toBe(404);
  });
});
