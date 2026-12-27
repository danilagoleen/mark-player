// В файл наружу идёт путь к видео или ничего: не адрес, с которого плеер его играет.
import { describe, expect, it } from "vitest";
import { exportToSidecar } from "../srtUtils";
import { decideMarkersImportTarget, readSidecarBinding } from "./markersImport";
import { mediaFsPath } from "./mediaPath";

const PATH = "/footage/episode 1.mov";
const ASSET = `asset://localhost/${encodeURIComponent(PATH)}`;
const ASSET_WIN = `https://asset.localhost/${encodeURIComponent(PATH)}`;
const LOOPBACK = `http://127.0.0.1:51234/media?t=secret-token&p=${encodeURIComponent(PATH)}`;

describe("mediaFsPath", () => {
  it.each([PATH, ASSET, ASSET_WIN, LOOPBACK])("даёт путь: %s", (key) => {
    expect(mediaFsPath(key)).toBe(PATH);
  });
  it.each(["", "blob:http://localhost/x", "https://example.com/clip.mp4", "asset://localhost/%E0%A4%A"])(
    "не выдумывает путь: %s",
    (key) => expect(mediaFsPath(key)).toBeNull(),
  );
});

describe("экспорт маркеров", () => {
  it.each([ASSET, LOOPBACK])("пишет в media_path путь, без адреса и токена: %s", (key) => {
    const json = exportToSidecar([], [], key, null);
    expect(JSON.parse(json).media_path).toBe(PATH);
    expect(json).not.toContain("secret-token");
    expect(json).not.toContain("asset:");
  });
  it("адрес без пути даёт пустой media_path, а не адрес", () => {
    expect(JSON.parse(exportToSidecar([], [], "blob:http://localhost/x", null)).media_path).toBe("");
  });
  it("круг: экспорт открытого видео открывает то же видео при импорте", () => {
    const doc = JSON.parse(exportToSidecar([], [], LOOPBACK, null));
    expect(decideMarkersImportTarget(readSidecarBinding(doc), null, true)).toEqual({ mode: "open", path: PATH });
  });
  it("файл старой версии с адресом в media_path открывает видео по пути", () => {
    expect(readSidecarBinding({ media_path: ASSET }).mediaPath).toBe(PATH);
  });
});
