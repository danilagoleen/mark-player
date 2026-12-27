import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeContentHash } from "../../src/lib/contentHash";
import { parseConfig } from "../src/config.ts";
import { contentHashOfFile, pathFromMediaKey } from "../src/media.ts";
import { MEDIA_BYTES, assetKey, readJson, seat, startServer } from "./helpers.ts";

const example = () => readJson(join(import.meta.dirname, "../config.example.json"));

describe("configuration", () => {
  it("takes the token from the environment first", () => {
    const config = parseConfig(example(), { MOMENT_TOKEN: "token-from-environment-1234" });
    expect(config.token).toBe("token-from-environment-1234");
    expect(parseConfig(example(), {}).token).toBe(example().token);
  });

  it("the example carries only an obviously fake token", () => {
    expect(example().token).toMatch(/example-token-.*-not-a-secret/);
  });

  it("names the missing field", () => {
    for (const key of ["server", "project_id", "identity", "media", "player_dir", "data_dir"]) {
      const broken = example();
      delete broken[key];
      expect(() => parseConfig(broken, {})).toThrow(key);
    }
    const noToken = example();
    delete noToken.token;
    expect(() => parseConfig(noToken, {})).toThrow("MOMENT_TOKEN");
  });

  it("does not let the adapter and the player share a folder", () => {
    const same = example();
    same.data_dir = same.player_dir;
    expect(() => parseConfig(same, {})).toThrow("data_dir");
  });

  it("refuses a hidden data folder: the player may not read the import file from it", () => {
    const hidden = example();
    hidden.data_dir = "/Users/me/.mark-moment-adapter";
    expect(() => parseConfig(hidden, {})).toThrow("data_dir");
  });
});

describe("the token stays out of logs and files", () => {
  it("is not written anywhere, with the server up, refusing and away", async () => {
    let server = await startServer();
    const a = await seat(server.url, "field", "field");
    await a.player.openVideo(a.video);
    a.player.mark("m1", 1);
    await a.sync();
    await server.stop();
    a.player.mark("m2", 2);
    await a.sync();
    const secret = a.config.token as string;
    expect(a.logs.length).toBeGreaterThan(0);
    expect(a.logs.join("\n")).not.toContain(secret);
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    for (const file of [...files(a.dataDir), ...files(a.player.dir)]) expect(readFileSync(file, "utf8")).not.toContain(secret);
    a.close();
  });
});

describe("media the player names", () => {
  const path = "/Users/x/Movies/серия 1 & 2.mov";

  it("reads the path out of every form of the player's key", () => {
    expect(pathFromMediaKey(path)).toBe(path);
    expect(pathFromMediaKey(assetKey(path))).toBe(path);
    expect(pathFromMediaKey(`http://asset.localhost/${encodeURIComponent(path)}`)).toBe(path);
    expect(pathFromMediaKey(`http://127.0.0.1:5123/media?t=abc&p=${encodeURIComponent(path)}`)).toBe(path);
    expect(pathFromMediaKey("clip.mov")).toBeNull();
  });

  it("hashes a file exactly as the player does", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mma-hash-"));
    for (const size of [10, 65536, 200_000]) {
      const bytes = MEDIA_BYTES.slice(0, size);
      writeFileSync(join(dir, "f"), bytes);
      expect(contentHashOfFile(join(dir, "f"))).toBe(await computeContentHash(size, bytes.slice(0, 65536), bytes.slice(-65536)));
    }
    rmSync(dir, { recursive: true });
  });
});
