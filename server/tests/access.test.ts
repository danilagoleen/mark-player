import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EVENTS, event, exampleConfig, startStand, token, type Stand } from "./helpers.ts";

let stand: Stand;
beforeEach(async () => {
  stand = await startStand();
});
afterEach(async () => {
  await stand.destroy();
});

const post = (user: string | undefined, body: unknown) => stand.call("POST", EVENTS, user, body);

describe("tokens", () => {
  it("refuses a missing or unknown token", async () => {
    expect((await stand.call("GET", EVENTS)).status).toBe(401);
    expect((await stand.call("GET", EVENTS, "nobody")).status).toBe(401);
    expect((await post(undefined, { event: event("m1") })).status).toBe(401);
  });

  it("never writes a token to the log", async () => {
    await post("field", { event: event("m1") });
    await stand.call("GET", `${EVENTS}?token=${token("field")}`, "field");
    expect(stand.logs.length).toBeGreaterThan(0);
    expect(stand.logs.join("\n")).not.toContain("example-token");
  });

  it("refuses a config with a repeated token or a password", () => {
    const twice = exampleConfig();
    twice.users[1].token = twice.users[0].token;
    const password = exampleConfig();
    password.users[0].password = "x";
    return Promise.all([
      expect(startStand({ config: twice })).rejects.toThrow(/token/),
      expect(startStand({ config: password })).rejects.toThrow(/password/),
    ]);
  });

  it("hides a project from a user who is not a member", async () => {
    const config = exampleConfig();
    config.members = config.members.filter((m: any) => m.user_id !== "u_client");
    await stand.stop();
    stand = await startStand({ dir: stand.dir, config });
    expect((await stand.call("GET", EVENTS, "client")).status).toBe(404);
    expect((await stand.call("GET", "/v1/projects", "client")).body.projects).toEqual([]);
  });
});

describe("rights by role", () => {
  it("lets a viewer read but not create", async () => {
    expect((await stand.call("GET", EVENTS, "guest")).status).toBe(200);
    const res = await post("guest", { event: event("m1") });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain("create");
  });

  it("lets only an approving role approve or return", async () => {
    for (const kind of ["approve", "return"]) {
      expect((await post("field", { event: event(`f-${kind}`, kind) })).status).toBe(403);
      expect((await post("producer", { event: event(`p-${kind}`, kind) })).status).toBe(201);
    }
  });

  it("lets only a permitted role send to agents", async () => {
    expect((await post("editor", { event: event("m1"), to: ["agent"] })).status).toBe(201);
    const res = await post("field", { event: event("m2"), to: ["agent"] });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain("send_to_agents");
  });

  it("applies the route table and names the forbidden pair", async () => {
    const ok = await post("field", { event: event("m1"), to: ["editor"] });
    expect(ok.status).toBe(201);
    expect(ok.body.record.to).toEqual(["editor"]);
    const no = await post("field", { event: event("m2"), to: ["editor", "producer"] });
    expect(no.status).toBe(403);
    expect(no.body.error.message).toContain("field -> producer");
    expect((await stand.call("GET", EVENTS, "guest")).body.records).toHaveLength(1);
  });

  it("does not return another record when the id is already taken by someone without rights", async () => {
    await post("field", { event: event("m1") });
    expect((await post("guest", { event: event("m1") })).status).toBe(403);
  });
});
