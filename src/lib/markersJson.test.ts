import { describe, expect, it } from "vitest";
import { normalizeImportedMarker } from "./markersJson";

// tb_1791146800_70644_20: текст едет у маркера любого вида —
// round-trip JSON (экспорт полных объектов → импорт) обязан сохранять text на fav/neg.

describe("normalizeImportedMarker", () => {
  it("keeps kind + text for favorite/negative", () => {
    expect(normalizeImportedMarker({ kind: "favorite", text: "почему fav" })).toMatchObject({
      kind: "favorite",
      text: "почему fav",
    });
    expect(normalizeImportedMarker({ kind: "negative", text: "брак" })).toMatchObject({
      kind: "negative",
      text: "брак",
    });
  });

  it("falls back to label when text is missing, empty string when both missing", () => {
    expect(normalizeImportedMarker({ kind: "in", label: "точка" })?.text).toBe("точка");
    expect(normalizeImportedMarker({ kind: "out" })?.text).toBe("");
  });

  it("maps unknown kind to favorite, drops non-objects", () => {
    expect(normalizeImportedMarker({ kind: "note", text: "x" })?.kind).toBe("favorite");
    expect(normalizeImportedMarker(null)).toBeNull();
    expect(normalizeImportedMarker("fav")).toBeNull();
    expect(normalizeImportedMarker(42)).toBeNull();
  });

  it("takes anchor from anchor_sec ?? time, drops garbage times", () => {
    expect(normalizeImportedMarker({ kind: "comment", anchor_sec: 5 })?.anchorSec).toBe(5);
    expect(normalizeImportedMarker({ kind: "comment", time: 7 })?.anchorSec).toBe(7);
    expect(normalizeImportedMarker({ kind: "comment", anchor_sec: "abc" })?.anchorSec).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "comment", start_sec: "" })?.startSec).toBeUndefined();
  });

  it("JSON round-trip: fav/neg with text survive stringify → parse → normalize", () => {    const exported = JSON.stringify([
      { marker_id: "f1", kind: "favorite", start_sec: 1, end_sec: 2, anchor_sec: 1.5, label: "Favorite", text: "держать — свет" },
      { marker_id: "n1", kind: "negative", start_sec: 9, end_sec: 10, anchor_sec: 9.5, label: "Negative", text: "фокус ушёл" },
    ]);
    const parsed = JSON.parse(exported);
    const norms = parsed.map(normalizeImportedMarker);
    expect(norms[0]).toMatchObject({ kind: "favorite", text: "держать — свет", anchorSec: 1.5, startSec: 1, endSec: 2 });
    expect(norms[1]).toMatchObject({ kind: "negative", text: "фокус ушёл", anchorSec: 9.5, startSec: 9, endSec: 10 });
  });

  // tb_1791583578_64923_1: автор из файла (agent:<роль> — пометка «ИИ»).
  it("passes author through, drops garbage", () => {
    expect(normalizeImportedMarker({ kind: "comment", text: "x", author: "agent:Beta" })?.author).toBe("agent:Beta");
    expect(normalizeImportedMarker({ kind: "comment", text: "x", author: "  Danila " })?.author).toBe("Danila");
    expect(normalizeImportedMarker({ kind: "comment", text: "x" })?.author).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "comment", text: "x", author: "   " })?.author).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "comment", text: "x", author: 42 })?.author).toBeUndefined();
  });

  // tb_1791585558_31907_1: ссылка ответа.
  it("passes reply_to through, drops garbage", () => {
    expect(normalizeImportedMarker({ kind: "comment", text: "y", reply_to: "q03-c1" })?.reply_to).toBe("q03-c1");
    expect(normalizeImportedMarker({ kind: "comment", text: "y" })?.reply_to).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "comment", text: "y", reply_to: "a b" })?.reply_to).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "comment", text: "y", reply_to: "" })?.reply_to).toBeUndefined();
  });

  // tb_1791809796_24701_1: id вопроса едет через импорт (выжимка ответов).
  it("passes question_id through, drops garbage", () => {
    expect(normalizeImportedMarker({ kind: "in", text: "q", question_id: "mrg-01" })?.question_id).toBe("mrg-01");
    expect(normalizeImportedMarker({ kind: "in", text: "q" })?.question_id).toBeUndefined();
    expect(normalizeImportedMarker({ kind: "in", text: "q", question_id: "   " })?.question_id).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Шаг 3 «общего контракта» (tb_1798301973_26771_3): глаголы export_markers / import_markers.
// Импорт вынесен из меню в чистые функции, чтобы меню и глагол очереди делали одно и то же.
// approve и return: вид в плеере прежний (favorite / negative, новых иконок нет),
// но в данных и обмене остаются исходные виды (поле event_kind).
// ---------------------------------------------------------------------------
import Ajv2020 from "ajv/dist/2020";
import schema from "../../docs/schemas/moment_event.v1.schema.json";
import { exportToSidecar } from "../srtUtils";
import { buildPlaylistMarkersJson } from "./playlistMediaExports";
import { buildImportedMarkers, extractMarkerEntries, markerWireKind } from "./markersJson";

function ctx(over: Partial<Parameters<typeof buildImportedMarkers>[1]> = {}): Parameters<typeof buildImportedMarkers>[1] {
  let n = 0;
  return {
    media: "/v/clip.mp4",
    hash: "h1",
    playhead: 10,
    now: "2026-12-27T10:00:00.000Z",
    seenIds: new Set<string>(),
    fallbackAuthor: "Danila",
    createId: () => `gen_${++n}`,
    labelFor: (k) => `L:${k}`,
    ...over,
  };
}

describe("approve и return в импорте", () => {
  it("approve читается как favorite, return как negative, исходный вид остаётся в eventKind", () => {
    expect(normalizeImportedMarker({ kind: "approve", text: "ок" })).toMatchObject({ kind: "favorite", eventKind: "approve" });
    expect(normalizeImportedMarker({ kind: "return", text: "переделать" })).toMatchObject({ kind: "negative", eventKind: "return" });
  });

  it("старые виды и неизвестный вид eventKind не получают (неизвестный по-прежнему favorite)", () => {
    for (const kind of ["favorite", "negative", "in", "out", "comment", "chat", "note", "", 7]) {
      expect(normalizeImportedMarker({ kind })?.eventKind).toBeUndefined();
    }
    expect(normalizeImportedMarker({ kind: "note" })?.kind).toBe("favorite");
  });

  it("markerWireKind: в обмене вид события, а без него вид маркера", () => {
    expect(markerWireKind({ kind: "favorite", event_kind: "approve" })).toBe("approve");
    expect(markerWireKind({ kind: "negative", event_kind: "return" })).toBe("return");
    expect(markerWireKind({ kind: "comment" })).toBe("comment");
    expect(markerWireKind({ kind: "favorite", event_kind: "star" as never })).toBe("favorite");
  });
});

describe("extractMarkerEntries", () => {
  it("достаёт массив из объекта с markers и из голого массива, остальное пусто", () => {
    expect(extractMarkerEntries({ markers: [{ a: 1 }] })).toHaveLength(1);
    expect(extractMarkerEntries([{ a: 1 }, { b: 2 }])).toHaveLength(2);
    expect(extractMarkerEntries({ markers: "x" })).toEqual([]);
    expect(extractMarkerEntries(null)).toEqual([]);
    expect(extractMarkerEntries(5)).toEqual([]);
  });
});

describe("buildImportedMarkers", () => {
  it("кладёт маркеры на видео, id из файла сохраняет, пустому даёт новый", () => {
    const c = ctx();
    const out = buildImportedMarkers(
      [{ marker_id: "m_a", kind: "comment", anchor_sec: 3, text: "t" }, { kind: "favorite", anchor_sec: 4 }],
      c,
    );
    expect(out.added.map((m) => m.marker_id)).toEqual(["m_a", "gen_1"]);
    expect(out.dupes).toBe(0);
    expect(out.added[0]).toMatchObject({
      media_path: "/v/clip.mp4",
      content_hash: "h1",
      kind: "comment",
      anchor_sec: 3,
      start_sec: 2.5,
      end_sec: 3.5,
      text: "t",
      author: "Danila",
      project_id: "cut_demo",
      schema_version: "cut_time_marker_v1",
      created_at: "2026-12-27T10:00:00.000Z",
    });
  });

  it("маркер без времени встаёт на playhead; без вида метка по умолчанию", () => {
    const out = buildImportedMarkers([{ marker_id: "m1", kind: "negative" }], ctx({ playhead: 7 }));
    expect(out.added[0]).toMatchObject({ anchor_sec: 7, label: "L:negative" });
  });

  it("повторная доставка того же файла не даёт дублей (по marker_id)", () => {
    const seen = new Set<string>();
    const entries = [{ marker_id: "m1", kind: "favorite", anchor_sec: 1 }, { marker_id: "m2", kind: "comment", anchor_sec: 2, text: "x" }];
    const first = buildImportedMarkers(entries, ctx({ seenIds: seen }));
    expect(first.added).toHaveLength(2);
    const second = buildImportedMarkers(entries, ctx({ seenIds: seen }));
    expect(second.added).toHaveLength(0);
    expect(second.dupes).toBe(2);
  });

  it("не-объекты считаются пропущенными, id внутри файла не повторяются", () => {
    const out = buildImportedMarkers(
      [null, "x", { marker_id: "same", kind: "favorite" }, { marker_id: "same", kind: "favorite" }],
      ctx(),
    );
    expect(out.added).toHaveLength(1);
    expect(out.dupes).toBe(1);
    expect(out.skipped).toBe(2);
  });

  it("approve и return: вид favorite и negative, event_kind хранится; у старых видов ключа нет", () => {
    const out = buildImportedMarkers(
      [
        { marker_id: "a", kind: "approve", anchor_sec: 1 },
        { marker_id: "r", kind: "return", anchor_sec: 2, text: "правка" },
        { marker_id: "f", kind: "favorite", anchor_sec: 3 },
      ],
      ctx(),
    );
    const [a, r, f] = out.added;
    expect(a).toMatchObject({ kind: "favorite", event_kind: "approve" });
    expect(r).toMatchObject({ kind: "negative", event_kind: "return" });
    expect("event_kind" in f).toBe(false);
  });

  it("ответ, вопрос, автор агента и поля момента едут как в меню (настоящий project_id перекрывает заглушку)", () => {
    const out = buildImportedMarkers(
      [{ marker_id: "x", kind: "comment", anchor_sec: 5, reply_to: "p", question_id: "q1", author: "agent:Omega", project_id: "show_1", asset_id: "A1", fps: 25 }],
      ctx(),
    );
    expect(out.added[0]).toMatchObject({ reply_to: "p", question_id: "q1", author: "agent:Omega", project_id: "show_1", asset_id: "A1", fps: 25 });
  });
});

describe("круг: хранилище → export (sidecar) → import на чистом хранилище", () => {
  const stored = [
    { marker_id: "m1", kind: "favorite", event_kind: "approve", start_sec: 1, end_sec: 2, anchor_sec: 1.5, label: "ok", text: "", author: "Rev", created_at: "2026-12-27T09:00:00.000Z", asset_id: "A1", user_id: "u1" },
    { marker_id: "m2", kind: "negative", event_kind: "return", start_sec: 3, end_sec: 4, anchor_sec: 3.5, label: "fix", text: "поправить", author: "Rev", created_at: "2026-12-27T09:01:00.000Z", reply_to: "m1" },
    { marker_id: "m3", kind: "comment", start_sec: 5, end_sec: 6, anchor_sec: 5.5, label: "c", text: "ответ", author: "agent:Omega", created_at: "2026-12-27T09:02:00.000Z", reply_to: "m2", question_id: "q1" },
    { marker_id: "m4", kind: "in", start_sec: 7, end_sec: 8, anchor_sec: 7, label: "in", text: "", author: "Rev", created_at: "2026-12-27T09:03:00.000Z", project_id: "cut_demo" },
  ];

  it("sidecar пишет исходные виды approve и return, старые виды без изменений", () => {
    const doc = JSON.parse(exportToSidecar(stored, [], "/v/clip.mp4", "h1"));
    expect(doc.markers.map((m: { kind: string }) => m.kind)).toEqual(["approve", "return", "comment", "in"]);
  });

  it("плейлист-экспорт тоже пишет исходные виды", () => {
    const doc = JSON.parse(buildPlaylistMarkersJson("pl", [{ file: "clip.mp4", markers: stored, provisional_events: [] }])) as { files: { markers: { kind: string }[] }[] };
    const kinds = doc.files.flatMap((f) => f.markers.map((m) => m.kind));
    expect(kinds).toContain("approve");
    expect(kinds).toContain("return");
  });

  it("импорт возвращает то же: id, вид события, ответы, поля момента; повтор не плодит дубли", () => {
    const json = exportToSidecar(stored, [], "/v/clip.mp4", "h1");
    const seen = new Set<string>();
    const first = buildImportedMarkers(extractMarkerEntries(JSON.parse(json)), ctx({ seenIds: seen }));
    expect(first.added.map((m) => m.marker_id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(first.added.map((m) => markerWireKind(m))).toEqual(["approve", "return", "comment", "in"]);
    expect(first.added[1].reply_to).toBe("m1");
    expect(first.added[2]).toMatchObject({ reply_to: "m2", question_id: "q1", author: "agent:Omega" });
    expect(first.added[0]).toMatchObject({ asset_id: "A1", user_id: "u1" });
    // повторная доставка того же файла
    const again = buildImportedMarkers(extractMarkerEntries(JSON.parse(json)), ctx({ seenIds: seen }));
    expect(again.added).toHaveLength(0);
    expect(again.dupes).toBe(4);
    // второй круг: экспорт того, что импортировано, равен первому по событиям
    const second = JSON.parse(exportToSidecar(first.added, [], "/v/clip.mp4", "h1"));
    const orig = JSON.parse(json);
    const pick = (d: { markers: Record<string, unknown>[] }) =>
      d.markers.map((m) => ({ id: m.marker_id, kind: m.kind, reply_to: m.reply_to, question_id: m.question_id, asset_id: m.asset_id }));
    expect(pick(second)).toEqual(pick(orig));
  });

  it("экспорт проходит схему контракта шага 1 на каждом событии, approve и return тоже", () => {
    const ajv = new Ajv2020({ strict: true, strictRequired: false, allErrors: true });
    ajv.addKeyword("x-semantic-rules");
    ajv.addKeyword("x-contract");
    ajv.addSchema(schema as object);
    const check = ajv.getSchema(String((schema as { $id: string }).$id));
    expect(check).toBeTruthy();
    const doc = JSON.parse(exportToSidecar(stored, [], "/v/clip.mp4", "h1"));
    for (const ev of doc.markers) expect({ id: ev.marker_id, ok: check?.(ev) }).toEqual({ id: ev.marker_id, ok: true });
  });

  it("старый файл (легаси): неизвестный вид уходит в favorite без event_kind, второй экспорт пишет favorite", () => {
    const legacy = { sos_version: "0.3", markers: [{ marker_id: "old1", kind: "note", anchor_sec: 2, text: "x" }] };
    const out = buildImportedMarkers(extractMarkerEntries(legacy), ctx());
    expect(out.added[0].kind).toBe("favorite");
    expect("event_kind" in out.added[0]).toBe(false);
    expect(JSON.parse(exportToSidecar(out.added, [], "/v/clip.mp4", "h1")).markers[0].kind).toBe("favorite");
  });
});

describe("маркер без anchor_sec", () => {
  it("встаёт на start_sec, а не на playhead", () => {
    const out = buildImportedMarkers([{ marker_id: "s1", start_sec: 12, end_sec: 14 }], ctx({ playhead: 99 }));
    expect(out.added[0]).toMatchObject({ anchor_sec: 12, start_sec: 12, end_sec: 14 });
  });
});
