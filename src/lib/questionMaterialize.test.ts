import { describe, expect, it } from "vitest";
import {
  agentAuthorFor,
  countMaterializable,
  filterNewMarkers,
  filterNewMarkersBySlot,
  formatRegionSuffix,
  markerDedupKey,
  materializePlaylistQuestions,
  materializeQuestionEntry,
  materializedMarkerId,
  materializedMarkerPrefix,
  MATERIALIZED_LABEL_MAX,
  type MaterializedMarker,
  type QuestionMaterializeIO,
} from "./questionMaterialize";

const CTX = { mediaPath: "asset://video.mov", author: "agent:Beta", now: "2026-10-10T00:00:00.000Z" };

describe("questionMaterialize (tb_1791586270_32802_2)", () => {
  it("запись → in + out + comment с автором agent:<роль>", () => {
    const markers = materializeQuestionEntry(
      {
        question_id: "q03",
        question: "План общий?",
        hypothesis: "FS, камера A",
        in_sec: 12.5,
        out_sec: 18,
        markers: [{ kind: "comment", t_sec: 14, text: "граница плана" }],
      },
      CTX,
    );
    expect(markers).toHaveLength(3);
    const [inM, outM, cM] = markers;
    expect(inM.kind).toBe("in");
    expect(inM.start_sec).toBe(12.5);
    expect(outM.kind).toBe("out");
    expect(outM.start_sec).toBe(18);
    expect(cM.kind).toBe("comment");
    expect(cM.start_sec).toBe(14);
    for (const m of markers) {
      expect(m.author).toBe("agent:Beta");
      expect(m.media_path).toBe("asset://video.mov");
      expect(m.schema_version).toBe("cut_time_marker_v1");
      expect("status" in m).toBe(false);
    }
    expect(cM.label).toBe("План общий?");
    expect(cM.text).toBe("FS, камера A — граница плана");
  });

  it("id детерминированы (повтор не плодит дубли)", () => {
    const entry = { question_id: "q03", in_sec: 1, out_sec: 2, markers: [] };
    const a = materializeQuestionEntry(entry, CTX);
    const b = materializeQuestionEntry(entry, CTX);
    expect(a.map((m) => m.marker_id)).toEqual(b.map((m) => m.marker_id));
    expect(filterNewMarkers(new Set(a.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec))), b)).toHaveLength(0);
  });

  it("tb_1791861762_84020_3: те же question_id на другом видео — новые маркеры", () => {
    const entry = { question_id: "q03", in_sec: 1, out_sec: 2, markers: [] };
    const otherCtx = { ...CTX, mediaPath: "asset://other.mov" };
    const a = materializeQuestionEntry(entry, CTX);
    const b = materializeQuestionEntry(entry, otherCtx);
    expect(a.map((m) => m.marker_id)).toEqual(b.map((m) => m.marker_id));
    expect(filterNewMarkers(new Set(a.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec))), b)).toHaveLength(b.length);
  });

  it("без question_id — пусто", () => {
    expect(materializeQuestionEntry({ in_sec: 1, out_sec: 2 }, CTX)).toEqual([]);
  });

  it("ломаный out (<=in) пропускается, in и комменты пишутся", () => {
    const markers = materializeQuestionEntry(
      { question_id: "q1", in_sec: 5, out_sec: 5, markers: [{ kind: "comment", t_sec: 5 }] },
      CTX,
    );
    expect(markers.map((m) => m.kind)).toEqual(["in", "comment"]);
  });

  it("неизвестный kind маркера → comment", () => {
    const markers = materializeQuestionEntry(
      { question_id: "q1", markers: [{ kind: "wat", t_sec: 1 } as never] },
      CTX,
    );
    // tb_1793480340_10647_1: без in запись получает родителя _whole + свой коммент.
    expect(markers.map((m) => m.marker_id)).toEqual(["qmat_q1_whole", "qmat_q1_c0"]);
    expect(markers[1].kind).toBe("comment");
  });

  it("tb_1793480340_10647_1: запись без скобок (картинка) → маркер-родитель _whole в 0:00", () => {
    const markers = materializeQuestionEntry(
      { question_id: "cap-3", question: "Один ли человек? Слева A, справа B." },
      CTX,
    );
    expect(markers).toHaveLength(1);
    const [whole] = markers;
    expect(whole.marker_id).toBe("qmat_cap-3_whole");
    expect(whole.marker_id.startsWith(materializedMarkerPrefix("cap-3"))).toBe(true);
    expect(whole.kind).toBe("comment");
    expect(whole.question_id).toBe("cap-3");
    expect(whole.anchor_sec).toBe(0);
    expect(whole.text).toBe("Один ли человек? Слева A, справа B.");
    // повторный импорт — без дублей
    const keys = new Set(markers.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec)));
    expect(filterNewMarkers(keys, materializeQuestionEntry({ question_id: "cap-3", question: "x" }, CTX))).toHaveLength(0);
  });

  it("tb_1793480340_10647_1: со скобкой in родитель _whole не пишется", () => {
    const markers = materializeQuestionEntry({ question_id: "q9", in_sec: 3, out_sec: 8 }, CTX);
    expect(markers.map((m) => m.marker_id)).toEqual(["qmat_q9_in", "qmat_q9_out"]);
  });

  it("agentAuthorFor: by → agent:<by>, пусто → agent:agent", () => {
    expect(agentAuthorFor("Beta")).toBe("agent:Beta");
    expect(agentAuthorFor("agent:Beta")).toBe("agent:Beta");
    expect(agentAuthorFor("")).toBe("agent:agent");
    expect(agentAuthorFor(undefined)).toBe("agent:agent");
  });

  it("countMaterializable считает только записи с question_id", () => {
    expect(countMaterializable([{ question_id: "a" }, { path: "x" }, null])).toBe(1);
  });

  it("materializedMarkerId чистит мусор из question_id", () => {
    expect(materializedMarkerId("cam q/03!", "in")).toBe("qmat_cam-q-03_in");
  });

  it("materializedMarkerPrefix — префикс поиска родителя ответа", () => {
    expect(materializedMarkerPrefix("cam q/03!")).toBe("qmat_cam-q-03_");
    expect(materializedMarkerId("q1", "in").startsWith(materializedMarkerPrefix("q1"))).toBe(true);
  });
});

describe("questionMaterialize bbox (tb_1791754893_1275_4)", () => {
  const BOX = { x: 0.31, y: 0.22, w: 0.18, h: 0.24 };
  const BOX_END = { x: 0.33, y: 0.23, w: 0.18, h: 0.24 };
  it("formatRegionSuffix: статика и трек", () => {
    expect(formatRegionSuffix(undefined)).toBe("");
    expect(formatRegionSuffix(BOX)).toBe(" [region 0.310,0.220,0.180,0.240]");
    expect(formatRegionSuffix(BOX, BOX_END)).toBe(" [region 0.310,0.220,0.180,0.240 → 0.330,0.230,0.180,0.240]");
  });
  it("регион едет текстом в in/out (экспорт видит, Premiere читает)", () => {
    const markers = materializeQuestionEntry(
      { question_id: "pq1", question: "Кто это?", in_sec: 5, out_sec: 9, bbox: BOX, bbox_end: BOX_END },
      CTX,
    );
    expect(markers.map((m) => m.kind)).toEqual(["in", "out"]);
    expect(markers[0].text).toBe("Кто это? [region 0.310,0.220,0.180,0.240 → 0.330,0.230,0.180,0.240]");
    expect(markers[1].text).toContain("[region");
  });
  it("без bbox — суффикса нет, текст чистый", () => {
    const markers = materializeQuestionEntry({ question_id: "pq2", question: "Кто?", in_sec: 1, out_sec: 2 }, CTX);
    expect(markers[0].text).toBe("Кто?");
  });
  it(`label режется на ${MATERIALIZED_LABEL_MAX} (манифест §5.1)`, () => {
    expect(MATERIALIZED_LABEL_MAX).toBe(80);
    const long = "x".repeat(200);
    const markers = materializeQuestionEntry({ question_id: long, question: long, in_sec: 1, out_sec: 2 }, CTX);
    for (const m of markers) expect(m.label.length).toBeLessThanOrEqual(80);
  });
  it("tb_1791809796_24701_1: каждый маркер несёт question_id полем", () => {
    const markers = materializeQuestionEntry(
      { question_id: "mrg-01", question: "Кто?", in_sec: 1, out_sec: 2, markers: [{ kind: "comment", t_sec: 1.5 }] },
      CTX,
    );
    expect(markers.length).toBeGreaterThan(0);
    for (const m of markers) expect(m.question_id).toBe("mrg-01");
  });
});

// tb_1791840835_63972_1: общая материализация на оба пути импорта.
describe("materializePlaylistQuestions", () => {
  const QP = {
    entries: [
      { question_id: "mrg-01", question: "Один?", in_sec: 1, out_sec: 2, path: "a.mp4" },
      { question_id: "mrg-02", question: "Два?", in_sec: 3, out_sec: 4, path: "a.mp4" },
    ],
  };
  function fakeIO(stored: MaterializedMarker[] = []): QuestionMaterializeIO & { appended: MaterializedMarker[]; notified: number } {
    const keys = new Set(stored.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec)));
    const io = {
      appended: [] as MaterializedMarker[],
      notified: 0,
      readStoredKeys: () => keys,
      appendMarkers: (ms: MaterializedMarker[]) => { io.appended.push(...ms); },
      resolveMediaUrl: async (p: string) => `asset://${p}`,
      notifyChanged: () => { io.notified += 1; },
    };
    return io;
  }
  it("вопросы → маркеры + строка статуса с именем файла", async () => {
    const io = fakeIO();
    const line = await materializePlaylistQuestions(QP as never, "cap.json", io, "2026-10-12T00:00:00Z");
    expect(io.appended.length).toBeGreaterThan(0);
    expect(io.notified).toBe(1);
    expect(line).toContain("cap.json");
    expect(line).toContain("2 questions");
    expect(line).not.toContain("undefined");
    for (const m of io.appended) expect(m.media_path).toBe("asset://a.mp4");
  });
  it("повтор — без дублей, строка already", async () => {
    const io = fakeIO();
    await materializePlaylistQuestions(QP as never, "cap.json", io);
    const before = io.appended.length;
    for (const m of io.appended) io.readStoredKeys().add(markerDedupKey(m.marker_id, m.media_path, m.anchor_sec));
    const line = await materializePlaylistQuestions(QP as never, "cap.json", io);
    expect(io.appended.length).toBe(before);
    expect(line).toContain("already in markers");
  });
  it("не вопрос-плейлист — только счётчик записей", async () => {
    const io = fakeIO();
    const line = await materializePlaylistQuestions({ entries: [{ path: "a.mp4" }] } as never, "plain.json", io);
    expect(line).toBe("Loaded plain.json: 1 entries.");
    expect(io.appended).toHaveLength(0);
    expect(io.notified).toBe(0);
  });
  it("запись без path считается вопросом, но маркеров не даёт", async () => {
    const io = fakeIO();
    const line = await materializePlaylistQuestions(
      { entries: [{ question_id: "q1", question: "Без пути" }] } as never,
      "nopath.json",
      io,
    );
    expect(line).toContain("1 questions already in markers");
    expect(io.appended).toHaveLength(0);
  });
  it("tb_1791861762_84020_3: новый файл поверх открытого (те же qid, другое видео) — маркеры есть", async () => {
    const io = fakeIO();
    await materializePlaylistQuestions(QP as never, "first.json", io);
    const before = io.appended.length;
    expect(before).toBeGreaterThan(0);
    for (const m of io.appended) io.readStoredKeys().add(markerDedupKey(m.marker_id, m.media_path, m.anchor_sec));
    const QP2 = {
      entries: [
        { question_id: "mrg-01", question: "Один?", in_sec: 1, out_sec: 2, path: "b.mp4" },
        { question_id: "mrg-02", question: "Два?", in_sec: 3, out_sec: 4, path: "b.mp4" },
      ],
    };
    const line = await materializePlaylistQuestions(QP2 as never, "second.json", io);
    expect(io.appended.length).toBeGreaterThan(before);
    expect(line).toContain("2 questions →");
    for (const m of io.appended.slice(before)) expect(m.media_path).toBe("asset://b.mp4");
  });
});

describe("tb_1791885959_77379_1: сиблинги одного path+qid не режутся дедупом", () => {
  const io = (): QuestionMaterializeIO & { appended: MaterializedMarker[] } => {
    const box: QuestionMaterializeIO & { appended: MaterializedMarker[] } = {
      appended: [],
      readStoredKeys: () => new Set(box.appended.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec))),
      appendMarkers: (fresh) => { box.appended.push(...fresh); },
      resolveMediaUrl: async (p) => `asset://${p}`,
      notifyChanged: () => {},
    };
    return box;
  };
  it("trk-10 A/B (один qid, один файл, разные окна) — оба окна + оба коммента", async () => {
    const qp = {
      schema: "vetka.cut.question_playlist/1",
      entries: [
        { path: "/v/big.mov", question_id: "trk-10", in_sec: 104.75, out_sec: 107.75, markers: [{ kind: "comment", t_sec: 106.25, text: "A" }] },
        { path: "/v/big.mov", question_id: "trk-10", in_sec: 2919.75, out_sec: 2922.75, markers: [{ kind: "comment", t_sec: 2921.25, text: "B" }] },
      ],
    };
    const store = io();
    const line = await materializePlaylistQuestions(qp as never, "cap.json", store, "2026-10-13T00:00:00Z");
    expect(line).toMatch(/6 markers/);
    const anchors = store.appended.map((m) => m.anchor_sec).sort((a, b) => (a as number) - (b as number));
    expect(anchors).toEqual([104.75, 106.25, 107.75, 2919.75, 2921.25, 2922.75]);
  });
  it("повторный импорт того же — ноль свежих (якорь в ключе работает)", async () => {
    const qp = {
      schema: "vetka.cut.question_playlist/1",
      entries: [
        { path: "/v/big.mov", question_id: "trk-10", in_sec: 104.75, out_sec: 107.75, markers: [] },
      ],
    };
    const store = io();
    await materializePlaylistQuestions(qp as never, "cap.json", store, "2026-10-13T00:00:00Z");
    expect(store.appended).toHaveLength(2);
    const line2 = await materializePlaylistQuestions(qp as never, "cap.json", store, "2026-10-13T00:00:00Z");
    expect(line2).toMatch(/already in markers/);
    expect(store.appended).toHaveLength(2);
  });
});

// tb_1794800630_73214_1: дефект 2 оператора 16.11 (gold_keys_v1) — сдвинутый
// out «возвращался»: ключ дедупа содержал текущий якорь, повторная
// материализация дописывала исходный qmat с тем же marker_id. Теперь маркер
// определяется СЛОТОМ (marker_id + файл), а не положением.
describe("(c) слот-дедуп: сдвинутый маркер не плодит исходный", () => {
  const MEDIA = "asset://P1755075.mov";
  const built = (qid: string, inSec: number, outSec: number, media = MEDIA) =>
    materializeQuestionEntry({ question_id: qid, question: "?", in_sec: inSec, out_sec: outSec }, { ...CTX, mediaPath: media });
  const ref = (m: MaterializedMarker, anchor = m.anchor_sec) => ({ marker_id: m.marker_id, media_path: m.media_path, anchor_sec: anchor });

  it("out сдвинут 97 → 90.54: исходный out не дописывается", () => {
    const fresh = built("gold_P1755075", 0, 97);
    const [inM, outM] = fresh;
    expect(filterNewMarkersBySlot([ref(inM), ref(outM, 90.54)], fresh)).toHaveLength(0);
  });
  it("сдвинуты и in, и out", () => {
    const fresh = built("gold_P1755075", 0, 97);
    const [inM, outM] = fresh;
    expect(filterNewMarkersBySlot([ref(inM, 12.75), ref(outM, 90.54)], fresh)).toHaveLength(0);
  });
  it("в хранилище нет ни одного маркера слота — дописываем оба", () => {
    expect(filterNewMarkersBySlot([], built("gold_P1755075", 0, 97))).toHaveLength(2);
  });
  it("тот же вопрос на другом видео — новые маркеры", () => {
    const old = built("gold_P1755075", 0, 97);
    const other = built("gold_P1755075", 0, 97, "asset://other.mov");
    expect(filterNewMarkersBySlot(old.map((m) => ref(m)), other)).toHaveLength(2);
  });
  it("сиблинги одного qid: A сдвинут, B на месте — ничего нового", () => {
    const a = built("trk-10", 10, 20);
    const b = built("trk-10", 30, 40);
    const stored = [ref(a[0], 12), ref(a[1], 22), ref(b[0]), ref(b[1])];
    expect(filterNewMarkersBySlot(stored, [...a, ...b])).toHaveLength(0);
  });
  it("сиблинги: окно B удалено, A сдвинут — дописывается только B", () => {
    const a = built("trk-10", 10, 20);
    const b = built("trk-10", 30, 40);
    const fresh = filterNewMarkersBySlot([ref(a[0], 12), ref(a[1], 22)], [...a, ...b]);
    expect(fresh.map((m) => [m.marker_id, m.anchor_sec])).toEqual([
      ["qmat_trk-10_in", 30],
      ["qmat_trk-10_out", 40],
    ]);
  });
  it("после двух сиблингов в одном импорте повтор — ноль свежих, без схлопывания B в A", async () => {
    const stored: MaterializedMarker[] = [];
    const store: QuestionMaterializeIO = {
      readStoredKeys: () => new Set(stored.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec))),
      readStoredMarkers: () => stored.map((m) => ref(m)),
      appendMarkers: (fresh) => { stored.push(...fresh); },
      resolveMediaUrl: async (p) => `asset://${p}`,
      notifyChanged: () => {},
    };
    const qp = {
      schema: "vetka.cut.question_playlist/1",
      entries: [
        { path: "/v/big.mov", question_id: "trk-10", in_sec: 10, out_sec: 20 },
        { path: "/v/big.mov", question_id: "trk-10", in_sec: 30, out_sec: 40 },
      ],
    };
    await materializePlaylistQuestions(qp as never, "cap.json", store, "2026-10-13T00:00:00Z");
    expect(stored.map((m) => m.anchor_sec).sort((x, y) => x - y)).toEqual([10, 20, 30, 40]);
    await materializePlaylistQuestions(qp as never, "cap.json", store, "2026-10-13T00:00:00Z");
    expect(stored).toHaveLength(4);
  });
  it("материализация: оператор сдвинул out → повторный импорт и самоисцеление не плодят маркеры", async () => {
    const stored: MaterializedMarker[] = [];
    const store: QuestionMaterializeIO = {
      readStoredKeys: () => new Set(stored.map((m) => markerDedupKey(m.marker_id, m.media_path, m.anchor_sec))),
      readStoredMarkers: () => stored.map((m) => ref(m)),
      appendMarkers: (fresh) => { stored.push(...fresh); },
      resolveMediaUrl: async (p) => `asset://${p}`,
      notifyChanged: () => {},
    };
    const qp = {
      schema: "vetka.cut.question_playlist/1",
      entries: [{ path: "/v/P1755075.mov", question_id: "gold_P1755075", in_sec: 0, out_sec: 97 }],
    };
    await materializePlaylistQuestions(qp as never, "gold.json", store, "2026-11-16T02:00:00Z");
    expect(stored).toHaveLength(2);
    const outM = stored.find((m) => m.kind === "out")!;
    outM.anchor_sec = 90.54;
    outM.start_sec = 90.04;
    outM.end_sec = 91.04;
    const line = await materializePlaylistQuestions(qp as never, "gold.json", store, "2026-11-16T03:00:00Z");
    expect(stored).toHaveLength(2);
    expect(stored.filter((m) => m.kind === "out").map((m) => m.anchor_sec)).toEqual([90.54]);
    expect(line).toMatch(/already in markers/);
  });
});

// Шаг 2 «общего контракта» (tb_1798301940_26771_2): агент в плейлисте-вопросе задаёт
// поля момента на записи; материализованные маркеры несут их, настоящий project_id
// перекрывает заглушку cut_demo. Плеер сам ничего не заполняет.
describe("материализация несёт поля момента записи (шаг 2)", () => {
  const ENTRY = {
    question_id: "q7",
    question: "Тот же план?",
    in_sec: 1,
    out_sec: 4,
    markers: [{ kind: "comment" as const, t_sec: 2, text: "граница" }],
  };

  it("все маркеры записи (in, out, комментарий) получают поля записи", () => {
    const got = materializeQuestionEntry(
      { ...ENTRY, project_id: "proj_demo_1", asset_id: "asset_demo_7", source: "camera_a", fps: 25, user_id: "agent_u_1", role: "agent", station: "agent_host_1", contract: "vetka.cut.moment_event/1" } as never,
      CTX,
    );
    expect(got).toHaveLength(3);
    for (const m of got) {
      expect(m).toMatchObject({
        project_id: "proj_demo_1",
        asset_id: "asset_demo_7",
        source: "camera_a",
        fps: 25,
        user_id: "agent_u_1",
        role: "agent",
        station: "agent_host_1",
        contract: "vetka.cut.moment_event/1",
      });
    }
  });

  it("запись без полей: прежняя заглушка и ни одного нового ключа", () => {
    const got = materializeQuestionEntry(ENTRY, CTX);
    for (const m of got) {
      expect(m.project_id).toBe("cut_demo");
      for (const k of ["contract", "asset_id", "source", "fps", "user_id", "role", "station"]) {
        expect(k in m).toBe(false);
      }
    }
  });

  it("негодные значения отбрасываются, остальное едет", () => {
    const got = materializeQuestionEntry({ ...ENTRY, asset_id: "  ", fps: -3, role: "editor" } as never, CTX);
    for (const m of got) {
      expect("asset_id" in m).toBe(false);
      expect("fps" in m).toBe(false);
      expect(m).toMatchObject({ role: "editor", project_id: "cut_demo" });
    }
  });
});
