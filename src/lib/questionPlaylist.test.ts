// tb_1791521998_11250_5: схема плейлиста-вопроса + answers.json.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answersFromMarkers,
  appendAnswerRecord,
  buildAnswersDocument,
  countPlaylistAnswers,
  filterAnswersToPlaylist,
  parseAnswersDocument,
  questionAnswerProgress,
  questionFilePosition,
  serializeAnswersDocument,
  readAnswersOutbox,
  writeAnswersOutbox,
  QUESTION_ANSWERS_OUTBOX_KEY,
  findQuestionEntry,
  findQuestionEntryAtTime,
  formatAnswerReplyText,
  isQuestionPlaylist,
  lerpQuestionBox,
  mergeAnswerRecords,
  normalizeQuestionBox,
  normalizeQuestionEntry,
  parseAnswerReplyText,
  parseAnswersFile,
  resolveActiveEntry,
  resolveExportAnswersText,
  resolveAnswers,
  resolveEntryIndex,
  isQuestionAnswered,
  resolveQuestionSnapTime,
  serializeAnswersFile,
  answersPathFor,
  type AnswerRecord,
} from "./questionPlaylist";
import { materializeQuestionEntry } from "./questionMaterialize";
import type { ExtractableMarker as MomentExtractableMarker } from "./questionPlaylist";
import type { Playlist } from "./playlist";

const OLD_PLAYLIST = {
  id: "old",
  name: "old",
  entries: [{ path: "/v/a.mp4", name: "a", duration: 10, addedAt: "x" }],
  createdAt: "x",
} as Playlist;

describe("isQuestionPlaylist", () => {
  it("старый плейлист — не вопрос (открывается как раньше)", () => {
    expect(isQuestionPlaylist(OLD_PLAYLIST)).toBe(false);
  });
  it("запись с question_id — вопрос", () => {
    const pl = {
      ...OLD_PLAYLIST,
      schema: "vetka.cut.question_playlist/1",
      entries: [{ path: "/v/a.mp4", name: "a", duration: 10, addedAt: "x", question_id: "q1" }],
    } as unknown as Playlist;
    expect(isQuestionPlaylist(pl)).toBe(true);
  });
  it("чужой schema — не вопрос", () => {
    expect(isQuestionPlaylist({ ...OLD_PLAYLIST, schema: "other/9" } as Playlist)).toBe(false);
  });
});

describe("normalizeQuestionEntry", () => {
  it("чистит числа и маркеры, чужое отбрасывает", () => {
    const out = normalizeQuestionEntry({
      question_id: " q1 ",
      question: "План общий?",
      in_sec: "12.5",
      out_sec: -3,
      markers: [
        { kind: "comment", t_sec: 14, text: "граница" },
        { kind: "nope", t_sec: 15 },
        { kind: "favorite", t_sec: "мусор" },
      ],
      ref: { layer: "camera", id: "shot-7" },
      choices: ["pan", "truck", "", 42],
      garbage: true,
    });
    expect(out.question_id).toBe("q1");
    expect(out.in_sec).toBe(12.5);
    expect(out.out_sec).toBeUndefined();
    expect(out.markers).toEqual([
      { kind: "comment", t_sec: 14, text: "граница" },
      { kind: "comment", t_sec: 15 },
    ]);
    expect(out.ref).toEqual({ layer: "camera", id: "shot-7" });
    expect(out.choices).toEqual(["pan", "truck"]);
    expect(out).not.toHaveProperty("garbage");
  });
  it("не-объект — пусто", () => {
    expect(normalizeQuestionEntry(null)).toEqual({});
  });
  // tb_1792547382_5133_1: подпись поверх кадра — необязательное поле записи.
  it("caption едет строкой, пустое и нестроковое отбрасывается", () => {
    expect(normalizeQuestionEntry({ question_id: "q1", caption: "  Кадр 12 — вход  " }).caption).toBe("Кадр 12 — вход");
    expect(normalizeQuestionEntry({ question_id: "q1", caption: "   " })).not.toHaveProperty("caption");
    expect(normalizeQuestionEntry({ question_id: "q1", caption: 42 })).not.toHaveProperty("caption");
    expect(normalizeQuestionEntry({ question_id: "q1" })).not.toHaveProperty("caption");
  });
});

describe("normalizeQuestionBox (tb_1791754893_1275_4)", () => {
  it("валидная рамка чистится", () => {
    expect(normalizeQuestionBox({ x: "0.31", y: 0.22, w: 0.18, h: 0.24 })).toEqual({ x: 0.31, y: 0.22, w: 0.18, h: 0.24 });
  });
  it("мусор отбрасывается целиком", () => {
    expect(normalizeQuestionBox({ x: 0.3, y: 0.2, w: 0, h: 0.2 })).toBeUndefined();
    expect(normalizeQuestionBox({ x: 0.9, y: 0.2, w: 0.2, h: 0.2 })).toBeUndefined();
    expect(normalizeQuestionBox({ x: -0.1, y: 0, w: 0.2, h: 0.2 })).toBeUndefined();
    expect(normalizeQuestionBox({ x: 0, y: 0, w: 1.5, h: 0.2 })).toBeUndefined();
    expect(normalizeQuestionBox(null)).toBeUndefined();
    expect(normalizeQuestionBox("0.1,0.2,0.3,0.4")).toBeUndefined();
  });
  it("bbox/bbox_end едут через normalizeQuestionEntry", () => {
    const out = normalizeQuestionEntry({
      question_id: "pq1",
      bbox: { x: 0.3, y: 0.2, w: 0.2, h: 0.3 },
      bbox_end: { x: 0.32, y: 0.21, w: 0.2, h: 0.3 },
    });
    expect(out.bbox).toEqual({ x: 0.3, y: 0.2, w: 0.2, h: 0.3 });
    expect(out.bbox_end).toEqual({ x: 0.32, y: 0.21, w: 0.2, h: 0.3 });
    expect(normalizeQuestionEntry({ question_id: "pq2", bbox: { x: 2, y: 0, w: 1, h: 1 } })).not.toHaveProperty("bbox");
  });
  it("tolerant-read (tb_1791764026_23730_1): bbox из markers[0], как у Беты", () => {
    const out = normalizeQuestionEntry({
      question_id: "mrg-01",
      in_sec: 257.75,
      out_sec: 261.75,
      markers: [
        {
          kind: "comment",
          t_sec: 259.75,
          text: "merge P254+P278",
          bbox: { x: 0.3844, y: 0.2, w: 0.0698, h: 0.1963 },
          bbox_end: { x: 0.3302, y: 0.0556, w: 0.07, h: 0.19 },
        },
      ],
    });
    expect(out.bbox).toEqual({ x: 0.3844, y: 0.2, w: 0.0698, h: 0.1963 });
    expect(out.bbox_end).toEqual({ x: 0.3302, y: 0.0556, w: 0.07, h: 0.19 });
  });
  it("tolerant-read: своя рамка записи побеждает маркерную", () => {
    const out = normalizeQuestionEntry({
      question_id: "q3",
      bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
      markers: [{ kind: "comment", t_sec: 1, bbox: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 } }],
    });
    expect(out.bbox).toEqual({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  });
  it("tolerant-read: мусор в маркерах не даёт рамку", () => {
    const out = normalizeQuestionEntry({
      question_id: "q4",
      markers: [{ kind: "comment", t_sec: 1, bbox: { x: 5, y: 0, w: 1, h: 1 } }],
    });
    expect(out).not.toHaveProperty("bbox");
  });
});

describe("lerpQuestionBox (tb_1791754893_1275_4)", () => {
  const a = { x: 0.3, y: 0.2, w: 0.2, h: 0.3 };
  const b = { x: 0.4, y: 0.3, w: 0.2, h: 0.3 };
  it("края и середина", () => {
    expect(lerpQuestionBox(a, b, 0)).toEqual(a);
    expect(lerpQuestionBox(a, b, 1)).toEqual(b);
    expect(lerpQuestionBox(a, b, 0.5)).toEqual({ x: 0.35, y: 0.25, w: 0.2, h: 0.3 });
  });
  it("k клампится", () => {
    expect(lerpQuestionBox(a, b, -2)).toEqual(a);
    expect(lerpQuestionBox(a, b, 99)).toEqual(b);
  });
});

describe("formatAnswerReplyText (tb_1791754893_1275_4)", () => {
  it("choice + comment + verdict", () => {
    expect(formatAnswerReplyText({ verdict: "favorite", choice: "same", comment: "сошлось" })).toBe("[answer] same: сошлось (favorite)");
  });
  it("только verdict", () => {
    expect(formatAnswerReplyText({ verdict: "negative" })).toBe("[answer] (negative)");
  });
  it("пустые строки не едут", () => {
    expect(formatAnswerReplyText({ verdict: "comment", choice: "  ", comment: "" })).toBe("[answer] (comment)");
  });
});
describe("findQuestionEntry", () => {
  const pl = {
    ...OLD_PLAYLIST,
    entries: [
      { path: "/v/a.mp4", name: "a", duration: 10, addedAt: "x" },
      { path: "/v/b.mp4", name: "b", duration: 10, addedAt: "x", question_id: "q2" },
    ],
  } as unknown as Playlist;
  it("по question_id", () => {
    expect(findQuestionEntry(pl, { questionId: "q2" })?.path).toBe("/v/b.mp4");
  });
  it("по path — только запись с вопросом", () => {
    expect(findQuestionEntry(pl, { path: "/v/a.mp4" })).toBeNull();
    expect(findQuestionEntry(pl, { path: "/v/b.mp4" })?.question_id).toBe("q2");
  });
});

describe("answers.json", () => {
  const a1: AnswerRecord = { question_id: "q1", verdict: "negative", answered_at: "2026-10-09T01:00:00Z" };
  const a2: AnswerRecord = { question_id: "q1", verdict: "favorite", choice: "pan", answered_at: "2026-10-09T02:00:00Z" };
  it("append-only + действует последний по answered_at", () => {
    const list = appendAnswerRecord(appendAnswerRecord([], a1), a2);
    expect(list).toHaveLength(2);
    expect(resolveAnswers(list).get("q1")?.verdict).toBe("favorite");
  });
  it("round-trip через файл", () => {
    const back = parseAnswersFile(serializeAnswersFile([a1, a2]));
    expect(back).toHaveLength(2);
    expect(resolveAnswers(back).get("q1")?.choice).toBe("pan");
  });
  it("битый файл — пусто, плеер не падает", () => {
    expect(parseAnswersFile("{nope")).toEqual([]);
    expect(parseAnswersFile(null)).toEqual([]);
  });
  it("путь ответов — рядом с плейлистом", () => {
    expect(answersPathFor("/idx/cal.json")).toBe("/idx/cal.json.answers.json");
  });
});

describe("parseAnswerReplyText (tb_1791809796_24701_1)", () => {
  it("полная грамматика choice: comment (verdict)", () => {
    expect(parseAnswerReplyText("[answer] same: сошлось (favorite)")).toEqual({
      verdict: "favorite",
      choice: "same",
      comment: "сошлось",
    });
  });
  it("голый вердикт", () => {
    expect(parseAnswerReplyText("[answer] (negative)")).toEqual({ verdict: "negative" });
  });
  it("одиночный head — single, разберёт выжимка", () => {
    expect(parseAnswerReplyText("[answer] pan (favorite)")).toEqual({ verdict: "favorite", single: "pan" });
  });
  it("без префикса и мусор — null", () => {
    expect(parseAnswerReplyText("просто текст")).toBeNull();
    expect(parseAnswerReplyText("[answer] x (unknown)")).toBeNull();
    expect(parseAnswerReplyText(null)).toBeNull();
  });
});

describe("answersFromMarkers (tb_1791809796_24701_1: выжимка вместо второго пути)", () => {
  const qmat = {
    marker_id: "qmat_mrg-01_in",
    kind: "comment",
    start_sec: 10,
    end_sec: 12,
    anchor_sec: 10,
    text: "Кто это?",
    author: "agent:Beta",
    question_id: "mrg-01",
  };
  const reply = (over: Record<string, unknown> = {}) => ({
    marker_id: "reply_1",
    kind: "comment",
    start_sec: 10,
    end_sec: 12,
    anchor_sec: 11.5,
    text: "[answer] pan: сошлось (favorite)",
    author: "operator",
    reply_to: "qmat_mrg-01_in",
    created_at: "2026-10-12T02:00:00Z",
    ...over,
  });
  it("прямой ребёнок qmat с префиксом — запись со всеми полями", () => {
    const [r] = answersFromMarkers([qmat, reply()]);
    expect(r.question_id).toBe("mrg-01");
    expect(r.verdict).toBe("favorite");
    expect(r.choice).toBe("pan");
    expect(r.comment).toBe("сошлось");
    expect(r.t_sec).toBe(11.5);
    expect(r.answered_at).toBe("2026-10-12T02:00:00Z");
    expect(r.in_sec).toBe(10);
    expect(r.out_sec).toBe(12);
    expect(r.confirmed_by).toBe("operator");
  });
  it("свободный текст без префикса — verdict comment", () => {
    const [r] = answersFromMarkers([qmat, reply({ text: "сомневаюсь, переснять" })]);
    expect(r.verdict).toBe("comment");
    expect(r.comment).toBe("сомневаюсь, переснять");
  });
  it("одиночный head: в вариантах — choice, иначе comment", () => {
    const m = [qmat, reply({ text: "[answer] pan (favorite)" })];
    expect(answersFromMarkers(m, { choicesOf: () => ["pan", "tilt"] })[0].choice).toBe("pan");
    expect(answersFromMarkers(m, { choicesOf: () => ["tilt"] })[0].comment).toBe("pan");
    expect(answersFromMarkers(m)[0].comment).toBe("pan");
  });
  it("обычный тред (родитель не qmat) — мимо, даже с префиксом", () => {
    const plain = { marker_id: "comment_1", kind: "comment", start_sec: 5, end_sec: 5, anchor_sec: 5, text: "x" };
    expect(answersFromMarkers([plain, reply({ reply_to: "comment_1" })])).toEqual([]);
  });
  it("родитель потерян / пустой текст — мимо", () => {
    expect(answersFromMarkers([reply({ reply_to: "nope" })])).toEqual([]);
    expect(answersFromMarkers([qmat, reply({ text: "  " })])).toEqual([]);
  });
  it("легаси qmat без поля — через resolveLegacyQuestionId", () => {
    const { question_id: _drop, ...legacy } = qmat;
    const withId = { ...legacy, marker_id: "qmat_mrg-02_in" };
    const opts = { resolveLegacyQuestionId: (id: string) => (id.startsWith("qmat_mrg-02_") ? "mrg-02" : undefined) };
    const child = reply({ reply_to: "qmat_mrg-02_in" });
    expect(answersFromMarkers([withId, child], opts)[0].question_id).toBe("mrg-02");
    expect(answersFromMarkers([withId, child])).toEqual([]);
  });
  it("пустой автор — confirmed_by operator, как раньше", () => {
    const [r] = answersFromMarkers([qmat, reply({ author: "" })]);
    expect(r.confirmed_by).toBe("operator");
  });
});

describe("findQuestionEntryAtTime (tb_1791819024_26192_2: follow playhead)", () => {
  const entries = [
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m1", in_sec: 0, out_sec: 10 },
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m2", in_sec: 10, out_sec: 20 },
    { path: "/v/d.mp4", name: "d", duration: 50, addedAt: "x", question_id: "s1", in_sec: 15, out_sec: 35 },
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m3" },
  ];
  it("внутри скобок — своя запись того же файла", () => {
    expect(findQuestionEntryAtTime(entries, "/v/c.mp4", 5)?.question_id).toBe("m1");
    expect(findQuestionEntryAtTime(entries, "/v/c.mp4", 15)?.question_id).toBe("m2");
    expect(findQuestionEntryAtTime(entries, "/v/d.mp4", 20)?.question_id).toBe("s1");
  });
  it("вне скобок / чужой файл / без скобок — null (держим последнюю)", () => {
    expect(findQuestionEntryAtTime(entries, "/v/c.mp4", 25)).toBeNull();
    expect(findQuestionEntryAtTime(entries, "/v/e.mp4", 5)).toBeNull();
    expect(findQuestionEntryAtTime(entries, "/v/c.mp4", NaN)).toBeNull();
    expect(findQuestionEntryAtTime([], "/v/c.mp4", 5)).toBeNull();
  });
});

describe("mergeAnswerRecords (tb_1791819024_26192_2: не стирает)", () => {
  const old1: AnswerRecord = { question_id: "q1", verdict: "favorite", answered_at: "t1" };
  const dup: AnswerRecord = { question_id: "q1", verdict: "favorite", answered_at: "t1" };
  const fresh: AnswerRecord = { question_id: "q1", verdict: "negative", comment: "x", answered_at: "t2" };
  it("старое цело, новое дописывается, дубли нет", () => {
    const merged = mergeAnswerRecords([old1], [dup, fresh]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(old1);
    expect(merged[1].verdict).toBe("negative");
  });
  it("пустой вход — как есть", () => {
    expect(mergeAnswerRecords([], [fresh])).toHaveLength(1);
    expect(mergeAnswerRecords([old1], [])).toEqual([old1]);
  });
});

describe("resolveQuestionSnapTime (tb_1791848907_63972_2: рывок только из щели)", () => {
  const entries = [
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m1", in_sec: 0, out_sec: 10 },
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m2", in_sec: 10, out_sec: 20 },
  ];
  const m1 = { question_id: "m1", in_sec: 0, out_sec: 10 };
  it("внутри своего — null (не дёргаем)", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 5, m1)).toBeNull();
  });
  it("внутри ЧУЖОГО — null (баунс cmd/shift-вперёд чинится: follow подхватит)", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 15, m1)).toBeNull();
  });
  it("щель (вне всех) — рывок к in активного", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1)).toBe(0);
  });
  it("без активного / без in — null", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, null)).toBeNull();
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, { question_id: "m9" })).toBeNull();
  });
  it("tb_1791871361_84020_1: ножницы ON — за OUT молчим (владения tail), щель до in — рывок", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, true)).toBeNull();
    const m9 = { question_id: "m9", in_sec: 30, out_sec: 40 };
    const entries9 = [{ path: "/v/c.mp4", question_id: "m9", in_sec: 30, out_sec: 40 }];
    expect(resolveQuestionSnapTime(entries9, "/v/c.mp4", 25, m9, true)).toBe(30);
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, false)).toBe(0);
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1)).toBe(0);
  });
});

describe("resolveQuestionSnapTime (tb_1795483272_27036_3: ножницы выключены, черта только метка)", () => {
  const entries = [
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m1", in_sec: 0, out_sec: 10 },
    { path: "/v/c.mp4", name: "c", duration: 300, addedAt: "x", question_id: "m2", in_sec: 10, out_sec: 20 },
  ];
  const m1 = { question_id: "m1", in_sec: 0, out_sec: 10 };
  const entries9 = [{ path: "/v/c.mp4", question_id: "m9", in_sec: 30, out_sec: 40 }];
  const m9 = { question_id: "m9", in_sec: 30, out_sec: 40 };
  const SCISSORS_OFF = false;
  const SCISSORS_ON = true;
  const PLAYBACK = false; // плейхед сам идёт (timeupdate), вопрос не меняли
  const ACTIVATION = true; // вопрос только что выбрали (клик по карточке, открытие записи)

  it("S выкл, игра за OUT в щель: плейхед не отбрасывается к IN (шёл спокойно)", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, SCISSORS_OFF, PLAYBACK)).toBeNull();
  });
  it("S выкл, игра в щели ДО IN: плейхед не затягивается на черту", () => {
    expect(resolveQuestionSnapTime(entries9, "/v/c.mp4", 25, m9, SCISSORS_OFF, PLAYBACK)).toBeNull();
  });
  it("S выкл, выбор вопроса из щели (клик по карточке): прыжок на IN остаётся", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, SCISSORS_OFF, ACTIVATION)).toBe(0);
    expect(resolveQuestionSnapTime(entries9, "/v/c.mp4", 25, m9, SCISSORS_OFF, ACTIVATION)).toBe(30);
  });
  it("S выкл, внутри окна или внутри другого вопроса: null и при выборе, и при игре", () => {
    for (const mode of [PLAYBACK, ACTIVATION]) {
      expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 5, m1, SCISSORS_OFF, mode)).toBeNull();
      expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 15, m1, SCISSORS_OFF, mode)).toBeNull();
    }
  });
  it("S вкл не меняется (правило 17.11): щель до IN тянет на черту и при игре, за OUT молчим (tail)", () => {
    expect(resolveQuestionSnapTime(entries9, "/v/c.mp4", 25, m9, SCISSORS_ON, PLAYBACK)).toBe(30);
    expect(resolveQuestionSnapTime(entries9, "/v/c.mp4", 25, m9, SCISSORS_ON, ACTIVATION)).toBe(30);
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, SCISSORS_ON, PLAYBACK)).toBeNull();
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, SCISSORS_ON, ACTIVATION)).toBeNull();
  });
  it("без шестого аргумента режим как раньше: это выбор вопроса (старые вызовы не ломаются)", () => {
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1, SCISSORS_OFF)).toBe(0);
    expect(resolveQuestionSnapTime(entries, "/v/c.mp4", 25, m1)).toBe(0);
  });
});

describe("tb_1791876286_57716_1: сиблинги A/B делят question_id — активация по точной записи", () => {
  // v07: пара = два entry с одним qid; trk-10 A/B делят и path (два окна).
  const v07like = [
    { path: "/v/trk-01A.mp4", name: "A", duration: 3, question_id: "trk-01", in_sec: 0, out_sec: 3.02 },
    { path: "/v/P1755043.MOV", name: "B", duration: 22.6, question_id: "trk-01", in_sec: 4.75, out_sec: 7.75 },
    { path: "/v/P1755050.mov", name: "trk-10 A", duration: 3426, question_id: "trk-10", in_sec: 104.75, out_sec: 107.75 },
    { path: "/v/P1755050.mov", name: "trk-10 B", duration: 3426, question_id: "trk-10", in_sec: 2919.75, out_sec: 2922.75 },
  ];
  const pl = { entries: v07like };
  it("findQuestionEntry: пара path+qid бьёт first-match по qid (клик на B — запись B)", () => {
    expect(findQuestionEntry(pl as never, { questionId: "trk-01", path: "/v/P1755043.MOV" })?.name).toBe("B");
    expect(findQuestionEntry(pl as never, { questionId: "trk-01", path: "/v/trk-01A.mp4" })?.name).toBe("A");
  });
  it("findQuestionEntry: только qid — как раньше, первая (совместимость)", () => {
    expect(findQuestionEntry(pl as never, { questionId: "trk-01", path: null })?.name).toBe("A");
  });
  it("findQuestionEntry: entryIndex валидный — точная запись trk-10 B", () => {
    expect(findQuestionEntry(pl as never, { questionId: "trk-10", path: "/v/P1755050.mov", entryIndex: 3 })?.in_sec).toBe(2919.75);
  });
  it("findQuestionEntry: entryIndex чужой (путь не сошёлся) — fallback на пару", () => {
    expect(findQuestionEntry(pl as never, { questionId: "trk-01", path: "/v/P1755043.MOV", entryIndex: 0 })?.name).toBe("B");
  });
  it("resolveEntryIndex: поля entry различают сиблингов одного path+qid", () => {
    expect(resolveEntryIndex(v07like, { path: "/v/P1755050.mov", questionId: "trk-10", entry: { path: "/v/P1755050.mov", question_id: "trk-10", in_sec: 2919.75, out_sec: 2922.75 } })).toBe(3);
    expect(resolveEntryIndex(v07like, { path: "/v/P1755050.mov", questionId: "trk-10", entry: { path: "/v/P1755050.mov", question_id: "trk-10", in_sec: 104.75, out_sec: 107.75 } })).toBe(2);
  });
  it("resolveEntryIndex: entryIndex валидный — сразу он; мусор — -1", () => {
    expect(resolveEntryIndex(v07like, { path: "/v/P1755050.mov", questionId: "trk-10", entryIndex: 3 })).toBe(3);
    expect(resolveEntryIndex(v07like, { path: "/v/P1755050.mov", questionId: "trk-10", entryIndex: 99 })).toBe(-1);
    expect(resolveEntryIndex(v07like, { path: "/v/P1755050.mov", questionId: "trk-10" })).toBe(-1);
  });
  it("resolveActiveEntry: клик на B даёт окно B (in=4.75, не 0.0 записи A)", () => {
    const { entry, index } = resolveActiveEntry(v07like, { path: "/v/P1755043.MOV", questionId: "trk-01" });
    expect(index).toBe(1);
    expect((entry as { in_sec: number }).in_sec).toBe(4.75);
  });
  it("commander-acceptance: 3 записи, один путь, разные окна — каждая резолвится в своё", () => {
    const same = [
      { path: "/v/same.mov", question_id: "q", in_sec: 10, out_sec: 12 },
      { path: "/v/same.mov", question_id: "q", in_sec: 100, out_sec: 102 },
      { path: "/v/same.mov", question_id: "q", in_sec: 1000, out_sec: 1002 },
    ];
    for (const [i, w] of [[0, 10], [1, 100], [2, 1000]] as const) {
      const r = resolveActiveEntry(same, { path: "/v/same.mov", questionId: "q", entryIndex: i });
      expect(r.index).toBe(i);
      expect((r.entry as { in_sec: number }).in_sec).toBe(w);
      // и снап с нуля ведёт на СВОЙ in, а не на окно сиблинга
      expect(resolveQuestionSnapTime(same, "/v/same.mov", 0, r.entry as never)).toBe(w);
    }
  });
});

describe("tb_1791885959_77379_1: экспорт везёт ответы (resolveExportAnswersText)", () => {
  it("файл у исходника важнее аутбокса", () => {
    expect(resolveExportAnswersText('{"answers":[]}', [{ question_id: "q" } as never])).toBe('{"answers":[]}');
  });
  it("файла нет — сериализованный аутбокс", () => {
    const text = resolveExportAnswersText(null, [{ question_id: "q1", answered_at: "t", verdict: "comment" } as never]);
    expect(typeof text).toBe("string");
    expect(parseAnswersFile(text).map((r) => r.question_id)).toEqual(["q1"]);
  });
  it("пусто везде — null (уезжают голые entries)", () => {
    expect(resolveExportAnswersText(null, [])).toBeNull();
    expect(resolveExportAnswersText("   ", [])).toBeNull();
  });
});


describe("answers outbox keyed by playlist (tb_1792431205_48582_4)", () => {
  const rec = (id: string): AnswerRecord => ({
    question_id: id,
    verdict: "favorite",
    confirmed_by: "operator",
    answered_at: "2026-10-19T21:00:00.000Z",
  });

  function memoryStorage(): Storage {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
      setItem: (k: string, v: string) => { data.set(k, String(v)); },
      removeItem: (k: string) => { data.delete(k); },
      clear: () => { data.clear(); },
      key: (i: number) => Array.from(data.keys())[i] ?? null,
      get length() { return data.size; },
    } as Storage;
  }

  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("у каждого плейлиста свой ключ: чужие ответы не видны", () => {
    const own = rec("ear-q01");
    const foreign = rec("scn-02");
    writeAnswersOutbox([own], "/idx/earcheck.question_playlist.json");
    writeAnswersOutbox([foreign], "/idx/scene.question_playlist.json");
    expect(readAnswersOutbox("/idx/earcheck.question_playlist.json")).toEqual([own]);
    expect(readAnswersOutbox("/idx/scene.question_playlist.json")).toEqual([foreign]);
    expect(readAnswersOutbox("/idx/other.question_playlist.json")).toEqual([]);
  });

  it("легаси-массив без ключа не достаётся плейлисту с путём", () => {
    localStorage.setItem(QUESTION_ANSWERS_OUTBOX_KEY, JSON.stringify([rec("rot-5304")]));
    expect(readAnswersOutbox("/idx/earcheck.question_playlist.json")).toEqual([]);
    expect(readAnswersOutbox(null).map((r) => r.question_id)).toEqual(["rot-5304"]);
  });

  it("файл-пример: из чужого в ответы плейлиста не проходит ничего", () => {
    const own = Array.from({ length: 13 }, (_, i) => rec(`ear-q${String(i + 1).padStart(2, "0")}`));
    const foreign = [
      rec("rot-5304"), rec("rot-5089"), rec("scn-02"), rec("scn-03"), rec("scn-04"),
      ...Array.from({ length: 20 }, (_, i) => rec(`scv2-${String(i + 1).padStart(2, "0")}`)),
      ...Array.from({ length: 20 }, (_, i) => rec(`trk-${String(i + 1).padStart(2, "0")}`)),
    ];
    const ids = own.map((r) => r.question_id);
    const kept = filterAnswersToPlaylist([...foreign, ...own], ids);
    expect(kept.map((r) => r.question_id).sort()).toEqual(ids.slice().sort());
    expect(parseAnswersFile(resolveExportAnswersText(null, kept))).toHaveLength(13);
  });
});

// tb_1792634443_73606_2: контракт answers.json для агента.
describe("answers.json для агента (v03-4c + v03-final)", () => {
  const rec = (qid: string, verdict: "favorite" | "negative" | "comment" = "comment"): AnswerRecord =>
    ({ question_id: qid, verdict, answered_at: "2026-10-22T01:50:20.162Z" });

  it("чужие ответы не проходят, прогресс честный", () => {
    const doc = buildAnswersDocument(
      [rec("mrg-01"), rec("v03-4c"), rec("vc-17"), rec("v03-final", "favorite")],
      { playlistId: "queue_commander-promo-v03-1", questionIds: ["v03-4c", "v03-final"], updatedAt: "2026-10-22T02:00:00Z" },
    );
    expect(doc.answers.map((r) => r.question_id)).toEqual(["v03-4c", "v03-final"]);
    expect(doc.answered_question_ids).toEqual(["v03-4c", "v03-final"]);
    expect(doc.pending_question_ids).toEqual([]);
    expect(doc.complete).toBe(true);
    expect(doc.answers_version).toBe(2);
    expect(doc.playlist_id).toBe("queue_commander-promo-v03-1");
  });

  it("неполный плейлист: pending виден, complete=false", () => {
    const doc = buildAnswersDocument([rec("v03-4c")], {
      playlistId: "queue_x",
      questionIds: ["v03-4c", "v03-final"],
    });
    expect(doc.answered_question_ids).toEqual(["v03-4c"]);
    expect(doc.pending_question_ids).toEqual(["v03-final"]);
    expect(doc.complete).toBe(false);
  });

  it("сериализация/разбор сохраняют прогресс, легаси-файл тоже читается", () => {
    const doc = buildAnswersDocument([rec("v03-4c"), rec("v03-final")], {
      playlistId: "queue_x",
      questionIds: ["v03-4c", "v03-final"],
    });
    const parsed = parseAnswersDocument(serializeAnswersDocument(doc));
    expect(parsed?.complete).toBe(true);
    expect(parsed?.question_ids).toEqual(["v03-4c", "v03-final"]);
    // Легаси без question_ids не считается документом: полного списка нет,
    // complete=true соврал бы агенту.
    expect(parseAnswersDocument(JSON.stringify({ answers: [rec("v03-4c")] }))).toBeNull();
  });

  it("questionAnswerProgress: последний ответ по answered_at главнее", () => {
    const older: AnswerRecord = { question_id: "q", verdict: "comment", answered_at: "2026-10-22T00:00:00Z" };
    const newer: AnswerRecord = { question_id: "q", verdict: "favorite", answered_at: "2026-10-22T01:00:00Z" };
    const progress = questionAnswerProgress([newer, older], ["q", "q2"]);
    expect(progress.answeredQuestionIds).toEqual(["q"]);
    expect(progress.pendingQuestionIds).toEqual(["q2"]);
  });

  it("questionFilePosition: два вопроса на одном файле", () => {
    const entries = [
      { path: "/v.mp4", question_id: "v03-4c" },
      { path: "/v.mp4", question_id: "v03-final" },
      { path: "/other.mp4", question_id: "other" },
    ];
    const pos = questionFilePosition(entries, "/v.mp4", "v03-4c", ["v03-4c"]);
    expect(pos?.index).toBe(1);
    expect(pos?.total).toBe(2);
    expect(pos?.answered).toBe(true);
    expect(pos?.next?.question_id).toBe("v03-final");
  });
});

// tb_1794869634_47995_9: поле answers в session.json считалось по всем маркерам
// хранилища (339 при «answered 0 из 4» в answers.json). Теперь — по вопросам
// ЭТОГО плейлиста, тем же правилом, что answered_question_ids в answers.json.
describe("countPlaylistAnswers: поле answers в session.json = ответы этого плейлиста", () => {
  const rec = (question_id: string, answered_at: string, verdict: AnswerRecord["verdict"] = "favorite"): AnswerRecord => ({
    question_id,
    verdict,
    answered_at,
  });

  it("ответы чужих плейлистов не считаются", () => {
    const records = [rec("old_a", "2026-11-01T10:00:00Z"), rec("old_b", "2026-11-02T10:00:00Z"), rec("q1", "2026-11-17T10:00:00Z")];
    expect(countPlaylistAnswers(records, ["q1", "q2", "q3", "q4"])).toBe(1);
  });

  it("плейлист без своих ответов даёт 0, сколько бы чужих ни лежало в хранилище", () => {
    const foreign = Array.from({ length: 339 }, (_, i) => rec(`old_${i}`, "2026-11-01T10:00:00Z"));
    expect(countPlaylistAnswers(foreign, ["q1", "q2", "q3", "q4"])).toBe(0);
  });

  it("повторный ответ на тот же вопрос — один", () => {
    const records = [rec("q1", "2026-11-17T10:00:00Z"), rec("q1", "2026-11-17T10:05:00Z", "negative")];
    expect(countPlaylistAnswers(records, ["q1", "q2"])).toBe(1);
  });

  it("comment тоже ответ — как в answers.json", () => {
    const records = [rec("q2", "2026-11-17T10:00:00Z", "comment")];
    expect(countPlaylistAnswers(records, ["q1", "q2"])).toBe(1);
  });

  it("совпадает с answered_question_ids в answers.json на тех же данных", () => {
    const records = [rec("q1", "2026-11-17T10:00:00Z"), rec("q3", "2026-11-17T10:01:00Z"), rec("old", "2026-11-01T10:00:00Z")];
    const ids = ["q1", "q2", "q3", "q4"];
    const doc = buildAnswersDocument(records, { playlistId: "p", questionIds: ids });
    expect(countPlaylistAnswers(records, ids)).toBe(doc.answered_question_ids.length);
  });

  it("пустой список вопросов, пустые id и дубли id не ломают подсчёт", () => {
    const records = [rec("q1", "2026-11-17T10:00:00Z")];
    expect(countPlaylistAnswers(records, [])).toBe(0);
    expect(countPlaylistAnswers(records, ["", "q1", "q1"])).toBe(1);
    expect(countPlaylistAnswers([], ["q1"])).toBe(0);
  });
});

describe("isQuestionAnswered (tb_1795483216_27036_1: тот же ответ, что в questionAnswerProgress)", () => {
  const rec = (over: Record<string, unknown>) =>
    ({ question_id: "q1", verdict: "favorite", answered_at: "2026-11-24T02:00:00.000Z", ...over }) as never;
  it("вердикт, комментарий и operator_range — ответ", () => {
    expect(isQuestionAnswered([rec({ verdict: "favorite" })], "q1")).toBe(true);
    expect(isQuestionAnswered([rec({ verdict: "negative" })], "q1")).toBe(true);
    expect(isQuestionAnswered([rec({ verdict: "comment", comment: "не уверен" })], "q1")).toBe(true);
    expect(
      isQuestionAnswered(
        [rec({ verdict: "comment", origin: "operator_range", marker_start_sec: 12, marker_end_sec: 15 })],
        "q1",
      ),
    ).toBe(true);
  });
  it("нет записей или ответ на чужой вопрос — не ответ", () => {
    expect(isQuestionAnswered([], "q1")).toBe(false);
    expect(isQuestionAnswered([rec({ question_id: "q2" })], "q1")).toBe(false);
  });
  it("пустой question_id и мусор вместо записей — не ответ, не падаем", () => {
    expect(isQuestionAnswered([rec({})], "")).toBe(false);
    expect(isQuestionAnswered(null as never, "q1")).toBe(false);
  });
});

// Шаг 2 «общего контракта» (tb_1798301940_26771_2): выжимка answers.json несёт
// необязательные поля момента (user_id, role, station, asset_id, source, project_id,
// fps, contract) маркера-ответа; запись-вопрос плейлиста сохраняет их при разборе
// и отдаёт маркерам, которые из неё материализуются. Чего нет, того в записи нет.
describe("поля момента в answers.json и в записи вопроса (шаг 2)", () => {
  const FIELDS = {
    contract: "vetka.cut.moment_event/1",
    project_id: "proj_demo_1",
    asset_id: "asset_demo_7",
    source: "camera_a",
    fps: 25,
    user_id: "u_demo_1",
    role: "client",
    station: "phone_1",
  };
  const qmat = {
    marker_id: "qmat_q1_in",
    kind: "comment",
    start_sec: 10,
    end_sec: 12,
    anchor_sec: 10,
    text: "Кто это?",
    author: "agent:Check1",
    question_id: "q1",
  };
  const reply = (over: Record<string, unknown> = {}) => ({
    marker_id: "reply_1",
    kind: "comment",
    start_sec: 10,
    end_sec: 12,
    anchor_sec: 11.5,
    text: "[answer] pan: ok (favorite)",
    author: "reviewer_a",
    reply_to: "qmat_q1_in",
    created_at: "2026-10-12T02:00:00Z",
    ...over,
  });

  it("запись-ответ несёт поля маркера-ответа", () => {
    const [r] = answersFromMarkers([qmat, reply(FIELDS)]);
    expect(r).toMatchObject(FIELDS);
  });

  it("ответ без полей: ни одного нового ключа (старый файл тот же)", () => {
    const [r] = answersFromMarkers([qmat, reply()]);
    for (const k of ["contract", "project_id", "asset_id", "source", "fps", "user_id", "role", "station"]) {
      expect(k in r).toBe(false);
    }
  });

  it("заглушка project_id cut_demo в запись ответа не попадает", () => {
    const [r] = answersFromMarkers([qmat, reply({ project_id: "cut_demo", role: "editor" })]);
    expect("project_id" in r).toBe(false);
    expect(r.role).toBe("editor");
  });

  it("собственный маркер оператора внутри черты: запись несёт его поля", () => {
    const agent = materializeQuestionEntry(
      { question_id: "q9", question: "Годится?", in_sec: 0, out_sec: 20 },
      { mediaPath: "/media/demo/a.mp4", author: "agent:Check1", now: "2026-11-10T20:00:00.000Z" },
    ) as unknown as MomentExtractableMarker[];
    const own = {
      marker_id: "comment_own_1",
      kind: "negative",
      media_path: "/media/demo/a.mp4",
      anchor_sec: 5,
      start_sec: 5,
      end_sec: 5,
      author: "reviewer_a",
      reply_to: null,
      question_id: null,
      created_at: "2026-11-10T20:05:00.000Z",
      text: "",
      user_id: "u_demo_2",
      role: "client",
      station: "phone_2",
    } as unknown as MomentExtractableMarker;
    const recs = answersFromMarkers([...agent, own]);
    const hit = recs.find((r) => r.marker_id === "comment_own_1");
    expect(hit).toMatchObject({ user_id: "u_demo_2", role: "client", station: "phone_2" });
  });

  it("answers.json: поля записи доезжают через сборку документа и обратный разбор", () => {
    const records = answersFromMarkers([qmat, reply(FIELDS)]);
    const doc = buildAnswersDocument(records, { playlistId: "p1", questionIds: ["q1"] });
    const again = parseAnswersDocument(serializeAnswersDocument(doc));
    expect(again?.answers[0]).toMatchObject(FIELDS);
  });

  it("запись плейлиста: нормализация оставляет поля момента и ничего не добавляет", () => {
    const withFields = normalizeQuestionEntry({ question_id: "q1", question: "Q?", asset_id: "asset_demo_7", fps: "25", role: " agent ", station: "" });
    expect(withFields).toMatchObject({ question_id: "q1", asset_id: "asset_demo_7", fps: 25, role: "agent" });
    expect("station" in withFields).toBe(false);
    const plain = normalizeQuestionEntry({ question_id: "q1", question: "Q?" });
    expect(Object.keys(plain).sort()).toEqual(["question", "question_id"]);
  });
});
