// tb_1791521998_11250_5: плейлист-вопрос vetka.cut.question_playlist/1.
// Агент отдаёт одним файлом «вот N мест для проверки»: запись = ссылка на
// файл + вопрос + гипотеза + скобки in/out + маркеры-подсказки. Пользователь
// отвечает маркерами (favorite = угадал, negative = нет, comment = спорно),
// ответы дописываются в <playlist>.answers.json рядом с плейлистом — агент
// читает их без плеера. Все поля необязательные: старый плейлист без них
// открывается как раньше. Время — СЕКУНДЫ от начала файла, не таймкод.

import type { Playlist, PlaylistEntry } from "./playlist";
import { isAgentAuthor } from "./commentAuthor";
import { pairInOutRanges } from "./selectionDuration";
import { momentFieldsOf, pickMomentFields, type MomentFields } from "./momentFields";

export const QUESTION_PLAYLIST_SCHEMA = "vetka.cut.question_playlist/1";

/** ref — то, по чему агент запишет ответ обратно в базу (confirmed/rejected + confirmed_by). */
export interface QuestionRef {
  layer: string;
  id: string;
}

export type QuestionMarkerKind = "favorite" | "negative" | "in" | "out" | "comment" | "chat";

export interface QuestionMarker {
  kind: QuestionMarkerKind;
  /** секунды от начала файла */
  t_sec: number;
  text?: string;
}

const QUESTION_MARKER_KINDS: QuestionMarkerKind[] = [
  "favorite",
  "negative",
  "in",
  "out",
  "comment",
  "chat",
];

/**
 * Необязательные поля записи-вопроса (живут прямо в PlaylistEntry). Поля момента из
 * docs/MOMENT_EVENT_CONTRACT.md (asset_id, source, project_id, fps, user_id, role, station,
 * contract) агент может задать на записи: они уедут в материализованные маркеры.
 */
export interface QuestionEntryFields extends MomentFields {
  /** локальный ключ плейлиста (не путать с ref — ключом базы) */
  question_id?: string;
  question?: string;
  hypothesis?: string;
  /** секунды от начала файла */
  in_sec?: number;
  /** секунды от начала файла */
  out_sec?: number;
  markers?: QuestionMarker[];
  ref?: QuestionRef;
  /** варианты ответа (калибровка камеры); ответ несёт choice */
  choices?: string[];
  // tb_1791754893_1275_4: регион-лицо в долях кадра (x,y — левый верхний
  // угол, w,h — размер; всё 0..1, x+w<=1, y+h<=1). Плеер рисует рамку,
  // пока активен вопрос; Premiere видит регион текстом (§5.1 манифеста).
  bbox?: QuestionBox;
  /** рамка на out_sec: плеер линейно едет bbox→bbox_end за in..out. */
  bbox_end?: QuestionBox;
  // tb_1792547382_5133_1: подпись/титр поверх кадра на in..out записи
  // (разведка §2, «Подпись/титр поверх кадра»). Показ — только плеером;
  // в Premiere и в SRT-маркеры НЕ уезжает: полей под текстовую подпись там нет.
  caption?: string;
}

/** Рамка региона в долях кадра. */
export interface QuestionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type QuestionEntry = PlaylistEntry & QuestionEntryFields;

export interface QuestionPlaylistSource {
  /** кто спросил: agent | Beta | … */
  by?: string;
  task?: string;
  /** о чём: camera | people | reel */
  layer?: string;
}

export type QuestionPlaylist = Playlist & {
  schema?: string;
  source?: QuestionPlaylistSource;
};

export type AnswerVerdict = "favorite" | "negative" | "comment";

/**
 * Запись answers.json. Поля момента (user_id, role, station, asset_id, source, project_id, fps,
 * contract) маркера-ответа едут в запись, если у маркера они есть; плеер сам их не заполняет.
 */
export interface AnswerRecord extends MomentFields {
  question_id: string;
  verdict: AnswerVerdict;
  comment?: string;
  /** позиция ответа, секунды от начала файла */
  t_sec?: number;
  /** скобки, если пользователь их сдвинул */
  in_sec?: number;
  /** скобки, если пользователь их сдвинул */
  out_sec?: number;
  choice?: string;
  /** кто ответил, по умолчанию "operator" */
  confirmed_by?: string;
  answered_at: string;
  /**
   * tb_1794347727_83767_1: "operator_marker" — запись сделана из СОБСТВЕННОГО
   * маркера оператора (favorite / negative / comment), который он поставил
   * внутри in/out записи, а не кнопкой карточки. У ответов карточки поля нет.
   */
  origin?: "operator_marker" | "operator_range";
  /**
   * id маркера оператора (origin = operator_marker) либо id его скобки IN
   * (origin = operator_range, id скобки OUT — в marker_out_id).
   */
  marker_id?: string;
  /** id скобки OUT собственной пары оператора (только origin = operator_range). */
  marker_out_id?: string;
  /** границы маркера-диапазона (negative с длиной); у точечного маркера нет. */
  marker_start_sec?: number;
  marker_end_sec?: number;
}

export const DEFAULT_CONFIRMED_BY = "operator";

/** Путь файла плейлиста-вопроса — помнит та сторона, что открыла его из файла. */
export const QUESTION_PLAYLIST_PATH_KEY = "vetka_player_lab_question_playlist_path_v1";
/** Web/outbox ответов (нет Tauri fs): агент в десктопе читает файл, не это. */
export const QUESTION_ANSWERS_OUTBOX_KEY = "vetka_player_lab_question_answers_outbox_v1";

function finiteOrUndefined(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function textOrUndefined(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length > 0 ? t : undefined;
}

function stringArrayOrUndefined(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
  return out.length > 0 ? out : undefined;
}

// tb_1791754893_1275_4: рамка в долях кадра. Мусор (не числа, вне 0..1,
// нулевой размер, вылезание за кадр) — отбрасывается целиком: лучше без
// рамки, чем рамка мимо лица.
function fractionOrUndefined(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
}

export function normalizeQuestionBox(raw: unknown): QuestionBox | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const m = raw as Record<string, unknown>;
  const x = fractionOrUndefined(m.x);
  const y = fractionOrUndefined(m.y);
  const w = fractionOrUndefined(m.w);
  const h = fractionOrUndefined(m.h);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  if (w <= 0 || h <= 0) return undefined;
  if (x + w > 1 || y + h > 1) return undefined;
  return { x, y, w, h };
}

/** Линейная езда рамки a→b за долю k (0..1, кламп) — «трекинг для бедных». */
export function lerpQuestionBox(a: QuestionBox, b: QuestionBox, k: number): QuestionBox {
  const t = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 0;
  const mix = (p: number, q: number) => p + (q - p) * t;
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), w: mix(a.w, b.w), h: mix(a.h, b.h) };
}

// tb_1791754893_1275_4: текст reply-маркера, который карточка пишет в
// Comments (§6.2: choice + comment + verdict). Читается и человеком, и
// парсится глазами агента: `[answer] same: сошлось (favorite)`.
export function formatAnswerReplyText(input: { verdict: AnswerVerdict; choice?: string; comment?: string }): string {
  const parts: string[] = [];
  const choice = typeof input.choice === "string" ? input.choice.trim() : "";
  const comment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (choice) parts.push(choice);
  if (comment) parts.push(comment);
  const head = parts.length > 0 ? parts.join(": ") : "";
  return head ? `[answer] ${head} (${input.verdict})` : `[answer] (${input.verdict})`;
}

// tb_1791809796_24701_1: обратная разборка текста ответа (канон «одна правда —
// маркеры»): `[answer] choice: comment (verdict)`. Без префикса — null
// (свободный текст трактует answersFromMarkers, не парсер).
const ANSWER_RE = /^\[answer\]\s*([\s\S]*?)\s*\((favorite|negative|comment)\)\s*$/;

export interface ParsedAnswerReply {
  verdict: AnswerVerdict;
  choice?: string;
  comment?: string;
  /** одиночный head `[answer] X (v)`: разобрать позже по вариантам вопроса. */
  single?: string;
}

export function parseAnswerReplyText(text: string | null | undefined): ParsedAnswerReply | null {
  if (typeof text !== "string") return null;
  const m = ANSWER_RE.exec(text.trim());
  if (!m) return null;
  const verdict = m[2] as AnswerVerdict;
  const head = (m[1] ?? "").trim().replace(/\s+/g, " ");
  if (!head) return { verdict };
  const sep = head.indexOf(": ");
  if (sep < 0) return { verdict, single: head };
  const choice = head.slice(0, sep).trim();
  const comment = head.slice(sep + 2).trim();
  const out: ParsedAnswerReply = { verdict };
  if (choice) out.choice = choice;
  if (comment) out.comment = comment;
  return out;
}

/** Минимум маркера, нужный выжимке (оба окна структурно подходят). */
export interface ExtractableMarker extends MomentFields {
  marker_id: string;
  text?: string | null;
  author?: string | null;
  anchor_sec?: number | null;
  start_sec?: number | null;
  end_sec?: number | null;
  reply_to?: string | null;
  created_at?: string | null;
  /** поле qmat-маркера; у старых — только id-префикс (см. legacy). */
  question_id?: string | null;
  // tb_1794347727_83767_1: для собственных маркеров оператора — вид маркера,
  // файл (media_path тот же, что у маркеров вопроса) и время правки.
  kind?: string | null;
  media_path?: string | null;
  updated_at?: string | null;
}

export interface AnswersExtractOptions {
  /** Старые qmat-маркеры без поля: id-префикс → question_id (плейлист того же окна). */
  resolveLegacyQuestionId?: (parentId: string) => string | undefined;
  /** Одиночный head `[answer] X (v)`: X — choice, если в списке вариантов вопроса. */
  choicesOf?: (questionId: string) => string[] | undefined;
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * tb_1793480340_10647_1: суффикс маркера-родителя для вопроса БЕЗ скобок
 * (картинка, запись «на весь файл»): id = qmat_<вопрос>_whole. Без него у такой
 * записи нет маркера вопроса, и ответ на карточке некуда прикрепить.
 */
export const WHOLE_FILE_MARKER_SUFFIX = "whole";

/** Значение AnswerRecord.origin для записи из собственного маркера оператора. */
export const OPERATOR_MARKER_ORIGIN = "operator_marker" as const;

/**
 * tb_1794800630_73214_1 / tb_1794865760_47995_3: запись из пары скобок оператора
 * внутри черты вопроса: в плейлисте опроса скобки оператора — ответ агенту, а не
 * набросок монтажа (ножницы там играют только черту). Нейтральный диапазон
 * (marker_start_sec/marker_end_sec) без вердикта:
 * что он значит — «в фокусе», «не в фокусе» — определяет вопрос; verdict у
 * записи формально "comment" (поле обязательное), оценкой не является.
 */
export const OPERATOR_RANGE_ORIGIN = "operator_range" as const;

/**
 * Черта вопроса (in_sec/out_sec) по маркеру-родителю ответа: in = start родителя,
 * out = текущая позиция маркера <префикс>_out (читается и сдвинутая старым
 * плеером), у легаси-родителя — конец его диапазона. Вопрос на весь файл
 * (_whole) черты не имеет.
 */
function parentLine(
  parentId: string,
  parent: ExtractableMarker,
  byId: Map<string, ExtractableMarker>,
): { in_sec?: number; out_sec?: number } {
  const bracket: { in_sec?: number; out_sec?: number } = {};
  if (parentId.endsWith(`_${WHOLE_FILE_MARKER_SUFFIX}`)) return bracket;
  const inSec = finiteNum(parent.start_sec);
  const outMarker = parentId.endsWith("_in") ? byId.get(`${parentId.slice(0, -3)}_out`) : undefined;
  let outSec = finiteNum(outMarker?.start_sec) ?? finiteNum(outMarker?.anchor_sec);
  if (outSec === undefined) {
    const rangeEnd = finiteNum(parent.end_sec);
    if (rangeEnd !== undefined && inSec !== undefined && rangeEnd > inSec) outSec = rangeEnd;
  }
  if (inSec !== undefined && inSec >= 0) bracket.in_sec = inSec;
  if (outSec !== undefined && outSec >= 0 && (inSec === undefined || outSec > inSec)) bracket.out_sec = outSec;
  return bracket;
}

/**
 * tb_1794347727_83767_1: участок файла, на котором живёт вопрос плейлиста, —
 * выводится из ЕГО ЖЕ маркеров (qmat_<вопрос>_in/_out/_whole): у них тот же
 * media_path, что у собственных маркеров оператора на этом файле, а черта —
 * по текущим маркерам как есть (до 0.26.12 её можно было сдвинуть, теперь нет).
 * Плейлист для этого не нужен.
 */
interface QuestionScope {
  qid: string;
  mediaPath: string;
  /** скобки; у вопроса «на весь файл» — whole, границ нет */
  whole: boolean;
  inSec: number;
  /** одинокий IN — до конца файла */
  outSec: number;
  /** когда вопрос задан (created_at его маркера); NaN — неизвестно */
  askedMs: number;
}

function collectQuestionScopes(
  markers: ExtractableMarker[],
  byId: Map<string, ExtractableMarker>,
  opts?: AnswersExtractOptions,
): QuestionScope[] {
  const scopes: QuestionScope[] = [];
  const seen = new Set<string>();
  for (const m of markers) {
    if (!m || typeof m !== "object" || typeof m.marker_id !== "string") continue;
    const id = m.marker_id;
    if (!id.startsWith("qmat_")) continue;
    const whole = id.endsWith(`_${WHOLE_FILE_MARKER_SUFFIX}`);
    if (!whole && !id.endsWith("_in")) continue;
    const fieldQid = typeof m.question_id === "string" ? m.question_id.trim() : "";
    const legacyQid = fieldQid ? undefined : opts?.resolveLegacyQuestionId?.(id);
    const qid = fieldQid || (typeof legacyQid === "string" ? legacyQid : "");
    const mediaPath = typeof m.media_path === "string" ? m.media_path : "";
    if (!qid || !mediaPath) continue;
    const key = `${qid}\u0000${mediaPath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bracket = whole ? {} : parentLine(id, m, byId);
    scopes.push({
      qid,
      mediaPath,
      whole,
      inSec: bracket.in_sec ?? 0,
      outSec: bracket.out_sec ?? Number.POSITIVE_INFINITY,
      askedMs: typeof m.created_at === "string" ? Date.parse(m.created_at) : Number.NaN,
    });
  }
  return scopes;
}

/**
 * Вопросы, чьи маркеры-родители лежат в переданных маркерах. Только по ним
 * mergeAnswerRecords вправе зеркалить маркеры оператора (правка, удаление):
 * если маркеров вопроса в хранилище нет (недогруженное хранилище, другая
 * машина), записи оператора в файле остаются как были.
 */
export function questionScopeFromMarkers(
  markers: ExtractableMarker[],
  opts?: AnswersExtractOptions,
): string[] {
  if (!Array.isArray(markers)) return [];
  const byId = new Map<string, ExtractableMarker>();
  for (const m of markers) {
    if (m && typeof m === "object" && typeof m.marker_id === "string") byId.set(m.marker_id, m);
  }
  return [...new Set(collectQuestionScopes(markers, byId, opts).map((s) => s.qid))];
}

const OPERATOR_VERDICT_KINDS: readonly string[] = ["favorite", "negative", "comment"];

/**
 * Время собственного маркера: created_at; у comment-маркеров его нет — время
 * зашито в id (`comment_<base36 Date.now()>_<rand>`); затем updated_at.
 * null — времени не узнать (запись всё равно берём, answered_at пустой).
 */
function operatorMarkerTime(m: ExtractableMarker): { ms: number; iso: string } | null {
  if (typeof m.created_at === "string" && m.created_at) {
    const ms = Date.parse(m.created_at);
    if (Number.isFinite(ms)) return { ms, iso: m.created_at };
  }
  const fromId = /^[A-Za-z]+_([0-9a-z]{6,10})_[0-9a-z]+$/.exec(m.marker_id)?.[1];
  if (fromId) {
    const ms = parseInt(fromId, 36);
    // разумное окно 2001..2100: случайный хвост id за время не принимаем
    if (Number.isFinite(ms) && ms > 1e12 && ms < 4.1e12) return { ms, iso: new Date(ms).toISOString() };
  }
  if (typeof m.updated_at === "string" && m.updated_at) {
    const ms = Date.parse(m.updated_at);
    if (Number.isFinite(ms)) return { ms, iso: m.updated_at };
  }
  return null;
}

/** Какому вопросу на файле принадлежит точка t: окно, которое НАЧИНАЕТСЯ, затем «весь файл», затем закрытый конец. */
function scopeAt(scopes: QuestionScope[], t: number): QuestionScope | null {
  let halfOpen: QuestionScope | null = null;
  let whole: QuestionScope | null = null;
  let closedEnd: QuestionScope | null = null;
  for (const s of scopes) {
    if (s.whole) {
      whole ??= s;
    } else if (t >= s.inSec && t < s.outSec) {
      halfOpen ??= s;
    } else if (t === s.outSec) {
      closedEnd ??= s;
    }
  }
  return halfOpen ?? whole ?? closedEnd;
}

/**
 * tb_1794347727_83767_1: СОБСТВЕННЫЕ маркеры оператора (favorite / negative /
 * comment без reply_to, не agent:, не qmat_), поставленные внутри in/out записи
 * на её файле, — ответы на этот вопрос. Раньше в answers.json шли только
 * ответы на маркеры агента, а свои заметки оператора жили лишь в
 * <видео>.sos.json (кейс reelsD-201336, 11.11: ig_D висел pending при своём
 * negative + comment). Маркер старше самого вопроса (прошлый прогон на том же
 * файле) вопросу не приписывается. in/out/chat — навигация, не вердикт.
 */
function operatorMarkerRecords(
  markers: ExtractableMarker[],
  byId: Map<string, ExtractableMarker>,
  opts?: AnswersExtractOptions,
): AnswerRecord[] {
  const byMedia = new Map<string, QuestionScope[]>();
  for (const s of collectQuestionScopes(markers, byId, opts)) {
    const list = byMedia.get(s.mediaPath);
    if (list) list.push(s);
    else byMedia.set(s.mediaPath, [s]);
  }
  if (byMedia.size === 0) return [];
  const out: AnswerRecord[] = [];
  for (const m of markers) {
    if (!m || typeof m !== "object" || typeof m.marker_id !== "string") continue;
    if (m.marker_id.startsWith("qmat_")) continue;
    if (typeof m.reply_to === "string" && m.reply_to) continue;
    if (typeof m.question_id === "string" && m.question_id.trim()) continue;
    if (isAgentAuthor(m.author)) continue;
    const kind = typeof m.kind === "string" ? m.kind : "";
    if (!OPERATOR_VERDICT_KINDS.includes(kind)) continue;
    const text = typeof m.text === "string" ? m.text.trim() : "";
    if (kind === "comment" && !text) continue;
    const scopes = typeof m.media_path === "string" ? byMedia.get(m.media_path) : undefined;
    if (!scopes) continue;
    const t = finiteNum(m.anchor_sec) ?? finiteNum(m.start_sec);
    if (t === undefined || t < 0) continue;
    const scope = scopeAt(scopes, t);
    if (!scope) continue;
    const when = operatorMarkerTime(m);
    if (when && Number.isFinite(scope.askedMs) && when.ms < scope.askedMs) continue;
    const record: AnswerRecord = {
      question_id: scope.qid,
      verdict: kind as AnswerVerdict,
      answered_at: when?.iso ?? "",
    };
    if (text) record.comment = text;
    record.t_sec = t;
    const start = finiteNum(m.start_sec);
    const end = finiteNum(m.end_sec);
    if (start !== undefined && end !== undefined && end > start) {
      record.marker_start_sec = start;
      record.marker_end_sec = end;
    }
    const author = typeof m.author === "string" ? m.author.trim() : "";
    record.confirmed_by = author || DEFAULT_CONFIRMED_BY;
    record.origin = OPERATOR_MARKER_ORIGIN;
    record.marker_id = m.marker_id;
    Object.assign(record, momentFieldsOf(m));
    out.push(record);
  }
  out.push(...operatorRangeRecords(markers, byMedia));
  return out;
}

/**
 * tb_1794800630_73214_1: пара скобок in/out оператора (не qmat, не агент, без
 * question_id) внутри черты вопроса на её файле — нейтральный диапазон
 * (origin = operator_range, marker_start_sec/marker_end_sec) без вердикта: что он
 * значит («в фокусе», «не в фокусе»), определяет сам вопрос. Пара принадлежит
 * черте, в которой НАЧИНАЕТСЯ. Одинокая скобка и пара вне черт не доставляются; пара
 * старше вопроса (прошлый прогон на том же файле) вопросу не приписывается.
 */
function operatorRangeRecords(
  markers: ExtractableMarker[],
  byMedia: Map<string, QuestionScope[]>,
): AnswerRecord[] {
  const ownByMedia = new Map<string, { id: string; kind: "in" | "out"; t: number; m: ExtractableMarker }[]>();
  for (const m of markers) {
    if (!m || typeof m !== "object" || typeof m.marker_id !== "string") continue;
    if (m.marker_id.startsWith("qmat_")) continue;
    if (typeof m.reply_to === "string" && m.reply_to) continue;
    if (typeof m.question_id === "string" && m.question_id.trim()) continue;
    if (isAgentAuthor(m.author)) continue;
    const kind: "in" | "out" | null = m.kind === "in" ? "in" : m.kind === "out" ? "out" : null;
    if (!kind || typeof m.media_path !== "string" || !byMedia.has(m.media_path)) continue;
    const t = finiteNum(m.anchor_sec) ?? finiteNum(m.start_sec);
    if (t === undefined || t < 0) continue;
    const list = ownByMedia.get(m.media_path);
    const entry = { id: m.marker_id, kind, t, m };
    if (list) list.push(entry);
    else ownByMedia.set(m.media_path, [entry]);
  }
  const out: AnswerRecord[] = [];
  for (const [mediaPath, list] of ownByMedia) {
    const scopes = byMedia.get(mediaPath);
    if (!scopes) continue;
    const byId = new Map(list.map((e) => [e.id, e.m]));
    const { pairs } = pairInOutRanges(list.map((e) => ({ marker_id: e.id, kind: e.kind, anchor_sec: e.t })));
    for (const pair of pairs) {
      const scope = scopeAt(scopes, pair.start);
      if (!scope) continue;
      const inM = byId.get(pair.inId);
      const outM = byId.get(pair.outId);
      if (!inM || !outM) continue;
      const times = [operatorMarkerTime(inM), operatorMarkerTime(outM)];
      if (Number.isFinite(scope.askedMs) && times.some((w) => w !== null && w.ms < scope.askedMs)) continue;
      const known = times.filter((w): w is { ms: number; iso: string } => w !== null);
      const latest = known.length > 0 ? known.reduce((a, b) => (b.ms > a.ms ? b : a)) : null;
      const author = typeof inM.author === "string" ? inM.author.trim() : "";
      out.push({
        question_id: scope.qid,
        verdict: "comment",
        answered_at: latest?.iso ?? "",
        t_sec: pair.start,
        marker_start_sec: pair.start,
        marker_end_sec: pair.end,
        confirmed_by: author || DEFAULT_CONFIRMED_BY,
        origin: OPERATOR_RANGE_ORIGIN,
        marker_id: pair.inId,
        marker_out_id: pair.outId,
        ...momentFieldsOf(inM),
      });
    }
  }
  return out;
}

/**
 * tb_1791809796_24701_1: answers.json = выжимка из маркеров. Прямые дети qmat —
 * ответы: с префиксом [answer] — разбор вердикта/choice/comment, без — свободный
 * текст (verdict comment, Commander). t_sec = anchor ответа (карточка ставит
 * playhead), answered_at = created_at, in_sec/out_sec = текущая черта родителя
 * (по маркерам как есть; сдвинутую старым плеером читаем, новый не двигает).
 * Несколько ответов на вопрос — все (последний
 * главнее — дело потребителя, см. resolveAnswers). Плеер ответы не стирает.
 * tb_1794347727_83767_1: следом — собственные маркеры оператора внутри in/out
 * записи (origin = operator_marker), см. operatorMarkerRecords.
 */
export function answersFromMarkers(
  markers: ExtractableMarker[],
  opts?: AnswersExtractOptions,
): AnswerRecord[] {
  if (!Array.isArray(markers)) return [];
  const byId = new Map<string, ExtractableMarker>();
  for (const m of markers) {
    if (m && typeof m === "object" && typeof m.marker_id === "string") byId.set(m.marker_id, m);
  }
  const out: AnswerRecord[] = [];
  for (const m of markers) {
    if (!m || typeof m !== "object") continue;
    const parentId = typeof m.reply_to === "string" ? m.reply_to : "";
    if (!parentId) continue;
    const parent = byId.get(parentId);
    if (!parent) continue;
    const fieldQid = typeof parent.question_id === "string" ? parent.question_id.trim() : "";
    const legacyQid = !fieldQid && typeof parentId === "string" && parentId.startsWith("qmat_")
      ? opts?.resolveLegacyQuestionId?.(parentId)
      : undefined;
    // Родитель — вопрос только с полем или легаси-резолвом: обычный тред
    // (родитель не qmat) в выжимку не идёт, даже с префиксом.
    const qid = fieldQid || (typeof legacyQid === "string" ? legacyQid : "");
    if (!qid) continue;
    const rawText = typeof m.text === "string" ? m.text.trim() : "";
    const parsed = parseAnswerReplyText(rawText);
    const record: AnswerRecord = {
      question_id: qid,
      verdict: parsed?.verdict ?? "comment",
      answered_at: typeof m.created_at === "string" && m.created_at ? m.created_at : "",
    };
    if (parsed) {
      if (parsed.choice) record.choice = parsed.choice;
      else if (parsed.single) {
        const known = opts?.choicesOf?.(qid);
        if (known && known.includes(parsed.single)) record.choice = parsed.single;
        else record.comment = parsed.single;
      }
      if (parsed.comment) record.comment = parsed.comment;
    } else if (rawText) {
      record.comment = rawText;
    } else {
      continue;
    }
    const t = finiteNum(m.anchor_sec) ?? finiteNum(parent.anchor_sec);
    if (t !== undefined && t >= 0) record.t_sec = t;
    // tb_1793480340_10647_1: родитель ответа — ТОЧКА in (start==end), и out_sec
    // брался из неё же: в answers.json было in==out во всех ответах. OUT
    // вопроса — отдельный маркер <префикс>_out (текущая позиция: человек мог
    // его сдвинуть); легаси-родитель с настоящим диапазоном — как раньше.
    // Вопрос на весь файл (_whole) скобок не имеет — in/out не пишем.
    Object.assign(record, parentLine(parentId, parent, byId));
    const author = typeof m.author === "string" ? m.author.trim() : "";
    record.confirmed_by = author || DEFAULT_CONFIRMED_BY;
    // Шаг 2 «общего контракта»: кто и откуда ответил, если маркер-ответ это несёт.
    Object.assign(record, momentFieldsOf(m));
    out.push(record);
  }
  return [...out, ...operatorMarkerRecords(markers, byId, opts)];
}

/**
 * tb_1791819024_26192_2: карточка следует за playhead внутри файла — запись
 * текущего файла, чьи скобки содержат t. Без скобок — null (не вопрос follow).
 * Чистая, тестируем.
 */
export function findQuestionEntryAtTime(
  entries: unknown,
  path: string | null | undefined,
  t: number | null | undefined,
  preferQuestionId?: string | null,
): QuestionEntry | null {
  if (!Array.isArray(entries) || typeof path !== "string" || typeof t !== "number" || !Number.isFinite(t)) return null;
  // tb_1793480340_10647_1: границы соседних окон (0–10 и 10–20) делят точку
  // 10 — раньше выигрывала первая запись списка, карточка прыгала туда-сюда.
  // Теперь: текущий вопрос держится на своей границе (preferQuestionId), иначе
  // побеждает окно, которое в этой точке НАЧИНАЕТСЯ ([in,out)); закрытый
  // конец (t==out, пауза на OUT последнего окна) — только если других нет.
  let halfOpen: QuestionEntry | null = null;
  let closedOnly: QuestionEntry | null = null;
  for (const raw of entries) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as QuestionEntry;
    if (e.path !== path || typeof e.question_id !== "string" || !e.question_id) continue;
    const a = typeof e.in_sec === "number" ? e.in_sec : NaN;
    const b = typeof e.out_sec === "number" ? e.out_sec : NaN;
    if (!(Number.isFinite(a) && Number.isFinite(b) && b > a && t >= a && t <= b)) continue;
    if (preferQuestionId && e.question_id === preferQuestionId) return e;
    if (t < b) {
      if (!halfOpen) halfOpen = e;
    } else if (!closedOnly) {
      closedOnly = e;
    }
  }
  return halfOpen ?? closedOnly;
}

/**
 * tb_1793480340_10647_1: скобки вопроса как отрезок, в котором принимается
 * ответ. null — у вопроса нет скобок (картинка, «весь файл»): принимается
 * везде. Одинокий IN — до конца файла, одинокий OUT — от начала (семантика
 * ножниц). Чистая, тестируем.
 */
export function questionBracketOf(
  entry: { in_sec?: unknown; out_sec?: unknown } | null | undefined,
): { in: number; out: number } | null {
  if (!entry) return null;
  const a = finiteNum(entry.in_sec);
  const b = finiteNum(entry.out_sec);
  if (a === undefined && b === undefined) return null;
  const inT = a !== undefined && a >= 0 ? a : 0;
  const outT = b !== undefined && b > inT ? b : Number.POSITIVE_INFINITY;
  return { in: inT, out: outT };
}

export type AnswerGate = { ok: true } | { ok: false; reason: "no_question" | "outside" };

/**
 * tb_1793480340_10647_1: можно ли принять ответ карточки. Раньше кнопка
 * писала ответ вопросу карточки при ЛЮБОМ положении плейхеда: на live1
 * вопрос 10–20 получил ответы с t=26.7/41.8/52.2, на live1b вопрос 20–30 —
 * с t=0/10/30/50 (последний перебил верный). Правило: t внутри ЗАКРЫТЫХ
 * скобок вопроса карточки (закрытый конец нужен — плеер встаёт на паузу ровно
 * на OUT); вне — нельзя. Нет скобок или нет позиции (картинка) — можно.
 */
export function answerGate(
  active: { in_sec?: unknown; out_sec?: unknown } | null | undefined,
  t: number | null | undefined,
): AnswerGate {
  if (!active) return { ok: false, reason: "no_question" };
  const bracket = questionBracketOf(active);
  if (!bracket) return { ok: true };
  if (typeof t !== "number" || !Number.isFinite(t)) return { ok: true };
  return t >= bracket.in && t <= bracket.out ? { ok: true } : { ok: false, reason: "outside" };
}

/** Подпись скобок для тоста/подсказки: «10–20 s», «12–end s», без скобок — «whole file». */
export function formatQuestionBrackets(entry: { in_sec?: unknown; out_sec?: unknown } | null | undefined): string {
  const b = questionBracketOf(entry);
  if (!b) return "whole file";
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return `${fmt(b.in)}–${Number.isFinite(b.out) ? fmt(b.out) : "end"} s`;
}

/**
 * tb_1791848907_63972_2: куда (если вообще) дёргать playhead при смене
 * активного вопроса. Корень баунса cmd/shift-вперёд: follow-seek-эффект
 * в App бежит раньше follow и оценивает позицию по СТАРОМУ вопросу —
 * любой прыжок из текущего вопроса дёргался назад к его in_sec.
 * Правило: приземление внутри ЛЮБОГО вопроса — без рывка (null; карточку
 * подхватит follow), рывок к in_sec активного — только из щели (hit null),
 * когда follow никого не подхватит. Чистая, тестируем.
 * tb_1791871361_84020_1: scissorsOwnTail — ножницы ON. Выход playhead за OUT
 * активного вопроса при игре вперёд — владения tail-advance (следующее
 * видео уже едет async-аттачем); снап назад к in_sec гонялся с аттачем
 * и давал 3-5 повторов одной записи — здесь молчим (null). Щель ДО in — как раньше.
 * tb_1795483272_27036_3 (слово оператора 24.11): при выключенных ножницах
 * черта вопроса только метка. Эффект бежит на каждом тике игры, поэтому
 * activation=false (плейхед идёт сам, вопрос не меняли) при S выкл молчит:
 * ни возврата к in_sec за OUT, ни затягивания из щели до IN. Прыжок на in_sec
 * остаётся только при выборе вопроса (activation=true: клик по карточке,
 * открытие записи). Без шестого аргумента это выбор вопроса, как было раньше.
 * Ножницы ON не зависят от activation (правило 17.11).
 */
export function resolveQuestionSnapTime(
  entries: unknown,
  path: string | null | undefined,
  nowT: number,
  active: { question_id?: string | null; in_sec?: number; out_sec?: number } | null,
  scissorsOwnTail?: boolean,
  activation: boolean = true,
): number | null {
  if (!active || typeof active.in_sec !== "number" || !Number.isFinite(active.in_sec)) return null;
  if (!scissorsOwnTail && !activation) return null;
  if (findQuestionEntryAtTime(entries, path, nowT)) return null;
  const outT = typeof active.out_sec === "number" ? active.out_sec : NaN;
  if (nowT >= active.in_sec && (Number.isNaN(outT) || nowT <= outT)) return null;
  if (scissorsOwnTail && !Number.isNaN(outT) && nowT > outT) return null;
  return active.in_sec;
}

function answerRecordKey(r: AnswerRecord): string {
  return [
    r.question_id,
    r.answered_at,
    r.verdict,
    r.choice ?? "",
    r.comment ?? "",
    r.t_sec ?? "",
    r.in_sec ?? "",
    r.out_sec ?? "",
    r.marker_id ?? "",
    r.marker_out_id ?? "",
  ].join("|");
}

export interface MergeAnswersOptions {
  /**
   * tb_1794347727_83767_1: вопросы, чьи маркеры сейчас лежат в хранилище
   * (questionScopeFromMarkers). Записи origin = operator_marker по этим
   * вопросам файл не копит, а ЗЕРКАЛИТ маркеры оператора: правка текста
   * заменяет запись, удалённый маркер уходит. Остальное — только дописывание.
   */
  replaceOperatorMarkersIn?: Iterable<string>;
}

/**
 * tb_1791819024_26192_2: файл = старое + выжимка (дедуп по содержимому).
 * «Плеер ответы не стирает»: легаси 0.25.54 цело, повторы не плодятся.
 * Исключение — собственные маркеры оператора (см. MergeAnswersOptions): это
 * не ответы-события, а отражение его маркеров, которые он правит и удаляет.
 */
export function mergeAnswerRecords(
  existing: AnswerRecord[],
  fresh: AnswerRecord[],
  opts?: MergeAnswersOptions,
): AnswerRecord[] {
  const mirrored = new Set<string>();
  for (const id of opts?.replaceOperatorMarkersIn ?? []) if (id) mirrored.add(String(id));
  const base = Array.isArray(existing) ? existing : [];
  const out = mirrored.size > 0
    ? base.filter(
        (r) =>
          !(
            r &&
            (r.origin === OPERATOR_MARKER_ORIGIN || r.origin === OPERATOR_RANGE_ORIGIN) &&
            mirrored.has(String(r.question_id))
          ),
      )
    : [...base];
  const seen = new Set(out.map(answerRecordKey));
  if (Array.isArray(fresh)) {
    for (const r of fresh) {
      if (!r || typeof r !== "object") continue;
      const k = answerRecordKey(r as AnswerRecord);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(r as AnswerRecord);
      }
    }
  }
  return out;
}

/**
 * tb_1792431205_48582_4: аутбокс ключуется путём плейлиста.
 *
 * Раньше аутбокс был один на браузер: ответы всех плейлистов лежали в одном
 * массиве, и экспорт без sibling-файла вываливал их в `<playlist>.answers.json`
 * (earcheck: 71 ответ, только 13 своих). Теперь у каждого плейлиста свой ключ;
 * легаси-массив (без ключа) принадлежит только путям без плейлиста и не
 * наследуется плейлистом с путём — иначе чужие ответы вернулись бы.
 */
const EMPTY_OUTBOX_PATH = "";

type AnswersOutboxStore = {
  version: 2;
  byPlaylist: Record<string, AnswerRecord[]>;
};

function isOutboxStore(value: unknown): value is AnswersOutboxStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as AnswersOutboxStore;
  return v.version === 2 && !!v.byPlaylist && typeof v.byPlaylist === "object";
}

function outboxKey(playlistPath?: string | null): string {
  if (typeof playlistPath === "string") return playlistPath;
  return readQuestionPlaylistPath() ?? EMPTY_OUTBOX_PATH;
}

function readOutboxStore(): AnswersOutboxStore | null {
  try {
    const raw = localStorage.getItem(QUESTION_ANSWERS_OUTBOX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isOutboxStore(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Аутбокс — снимок слияния (та же семантика, что файл), по плейлисту. */
export function writeAnswersOutbox(records: AnswerRecord[], playlistPath?: string | null): void {
  try {
    const key = outboxKey(playlistPath);
    const store = readOutboxStore() ?? { version: 2, byPlaylist: {} };
    store.byPlaylist[key] = Array.isArray(records) ? records : [];
    localStorage.setItem(QUESTION_ANSWERS_OUTBOX_KEY, JSON.stringify(store));
  } catch {
    // ignore — ответ потерян только в web без LS
  }
}

/**
 * Ответы этого плейлиста оставляет только те, что относятся к его вопросам.
 * Чужое (другие плейлисты/сессии, старьё 12–13.10) отбрасывается.
 */
export function filterAnswersToPlaylist(
  records: AnswerRecord[],
  questionIds: Iterable<string>,
): AnswerRecord[] {
  const ids = new Set<string>();
  for (const id of questionIds) if (id) ids.add(String(id));
  return (Array.isArray(records) ? records : []).filter(
    (r) => !!r && typeof r === "object" && ids.has(String((r as AnswerRecord).question_id)),
  );
}

/** Мягкая нормализация одной записи: чужое отбрасывается, своё чистится. */
export function normalizeQuestionEntry(raw: unknown): QuestionEntryFields {
  if (!raw || typeof raw !== "object") return {};
  const m = raw as Record<string, unknown>;
  const out: QuestionEntryFields = {};
  const question_id = textOrUndefined(m.question_id);
  if (question_id !== undefined) out.question_id = question_id;
  const question = textOrUndefined(m.question);
  if (question !== undefined) out.question = question;
  const hypothesis = textOrUndefined(m.hypothesis);
  if (hypothesis !== undefined) out.hypothesis = hypothesis;
  const caption = textOrUndefined(m.caption);
  if (caption !== undefined) out.caption = caption;
  const in_sec = finiteOrUndefined(m.in_sec);
  if (in_sec !== undefined && in_sec >= 0) out.in_sec = in_sec;
  const out_sec = finiteOrUndefined(m.out_sec);
  if (out_sec !== undefined && out_sec >= 0) out.out_sec = out_sec;
  if (Array.isArray(m.markers)) {
    const markers: QuestionMarker[] = [];
    for (const rawMarker of m.markers) {
      if (!rawMarker || typeof rawMarker !== "object") continue;
      const rm = rawMarker as Record<string, unknown>;
      const kind = QUESTION_MARKER_KINDS.includes(rm.kind as QuestionMarkerKind)
        ? (rm.kind as QuestionMarkerKind)
        : "comment";
      const t_sec = finiteOrUndefined(rm.t_sec);
      if (t_sec === undefined || t_sec < 0) continue;
      const marker: QuestionMarker = { kind, t_sec };
      const text = textOrUndefined(rm.text);
      if (text !== undefined) marker.text = text;
      markers.push(marker);
    }
    if (markers.length > 0) out.markers = markers;
  }
  const rawRef = m.ref;
  if (rawRef && typeof rawRef === "object") {
    const rr = rawRef as Record<string, unknown>;
    const layer = textOrUndefined(rr.layer);
    const id = textOrUndefined(rr.id);
    if (layer !== undefined && id !== undefined) out.ref = { layer, id };
  }
  const choices = stringArrayOrUndefined(m.choices);
  if (choices !== undefined) out.choices = choices;
  // tb_1791764026_23730_1: tolerant-read — канон на записи, но Бета
  // фактически несёт bbox в markers[0] (people_merges_v01): нет своего —
  // берём из первого сырого маркера, где есть. Сырые, не чищенные:
  // normalizeQuestionBox валидирует заново.
  const rawMarkers = Array.isArray(m.markers) ? m.markers : [];
  const firstMarkerBox = (key: string): QuestionBox | undefined => {
    for (const rm of rawMarkers) {
      if (!rm || typeof rm !== "object") continue;
      const b = normalizeQuestionBox((rm as Record<string, unknown>)[key]);
      if (b !== undefined) return b;
    }
    return undefined;
  };
  const bbox = normalizeQuestionBox(m.bbox) ?? firstMarkerBox("bbox");
  if (bbox !== undefined) out.bbox = bbox;
  const bboxEnd = normalizeQuestionBox(m.bbox_end) ?? firstMarkerBox("bbox_end");
  if (bboxEnd !== undefined) out.bbox_end = bboxEnd;
  // Шаг 2 «общего контракта» (tb_1798301940_26771_2): поля момента записи не теряются.
  Object.assign(out, pickMomentFields(m));
  return out;
}

export function isQuestionPlaylist(playlist: Playlist | null | undefined): playlist is QuestionPlaylist {
  if (!playlist || typeof playlist !== "object") return false;
  const p = playlist as QuestionPlaylist;
  if (p.schema !== undefined && p.schema !== QUESTION_PLAYLIST_SCHEMA) return false;
  return Array.isArray(p.entries) && p.entries.some((e) => (e as QuestionEntry).question_id !== undefined);
}

/** Найти запись-вопрос: точный индекс, иначе пара path+вопрос, иначе вопрос, иначе путь. */
export function findQuestionEntry(
  playlist: Playlist | null | undefined,
  opts: { questionId?: string | null; path?: string | null; entryIndex?: number | null },
): QuestionEntry | null {
  if (!playlist || !Array.isArray(playlist.entries)) return null;
  const entries = playlist.entries as QuestionEntry[];
  // tb_1791876286_57716_1: сиблинги A/B делят question_id (v07: один qid
  // на пару) — first-match по qid поднимал запись A при открытии B:
  // снап считал playhead внутри окна A и молчал, B играла с нуля.
  // trk-10 делит и path+qid — там спасает только индекс.
  const ei = opts.entryIndex;
  if (typeof ei === "number" && Number.isInteger(ei) && ei >= 0 && ei < entries.length) {
    const cand = entries[ei];
    const pathOk = opts.path == null || cand.path === opts.path;
    const qidOk = opts.questionId == null || cand.question_id === opts.questionId;
    if (pathOk && qidOk) return cand;
  }
  if (opts.questionId && opts.path) {
    const hit = entries.find((e) => e.question_id === opts.questionId && e.path === opts.path);
    if (hit) return hit;
  }
  if (opts.questionId) {
    const hit = entries.find((e) => e.question_id === opts.questionId);
    if (hit) return hit;
  }
  if (opts.path) {
    const hit = entries.find((e) => e.path === opts.path && e.question_id !== undefined);
    if (hit) return hit;
  }
  return null;
}

/**
 * tb_1791876286_57716_1: индекс записи по переданному (панель/переход) —
 * сначала валидированный entryIndex, иначе сверка полей entry
 * (path+qid+in+out различают даже сиблингов одного path+qid).
 * Возвращает индекс или -1. Чистая, тестируем.
 */
export function resolveEntryIndex(
  entries: unknown,
  opts: {
    entryIndex?: number | null;
    entry?: { path?: unknown; question_id?: unknown; in_sec?: unknown; out_sec?: unknown } | null;
    path?: string | null;
    questionId?: string | null;
  },
): number {
  if (!Array.isArray(entries)) return -1;
  const list = entries as { path?: unknown; question_id?: unknown; in_sec?: unknown; out_sec?: unknown }[];
  const ei = opts.entryIndex;
  if (typeof ei === "number" && Number.isInteger(ei) && ei >= 0 && ei < list.length) {
    const cand = list[ei];
    if (cand && typeof cand === "object" &&
        (opts.path == null || cand.path === opts.path) &&
        (opts.questionId == null || cand.question_id === opts.questionId)) {
      return ei;
    }
  }
  const e = opts.entry;
  if (e && typeof e === "object") {
    const found = list.findIndex((raw) =>
      !!raw && typeof raw === "object" &&
      (opts.path == null || raw.path === opts.path) &&
      (e.question_id == null || raw.question_id === e.question_id) &&
      (e.in_sec == null || raw.in_sec === e.in_sec) &&
      (e.out_sec == null || raw.out_sec === e.out_sec) &&
      raw.path === e.path);
    if (found >= 0) return found;
  }
  return -1;
}

/**
 * tb_1791876286_57716_1: точная активная запись одним вызовом — сначала
 * resolveEntryIndex (индекс/поля переданной записи), иначе findQuestionEntry
 * (пара path+qid, иначе qid, иначе путь). Возвращает запись и её индекс
 * (-1, когда запись опознана только переданным объектом вне списка).
 * Чистая, тестируем.
 */
export function resolveActiveEntry(
  entries: unknown,
  opts: {
    entryIndex?: number | null;
    entry?: { path?: unknown; question_id?: unknown; in_sec?: unknown; out_sec?: unknown } | null;
    path?: string | null;
    questionId?: string | null;
  },
): { entry: QuestionEntry | null; index: number } {
  const list = Array.isArray(entries) ? (entries as QuestionEntry[]) : [];
  const idx = resolveEntryIndex(entries, opts);
  if (idx >= 0 && idx < list.length) return { entry: list[idx], index: idx };
  const hit = findQuestionEntry({ entries: list } as Playlist, {
    questionId: opts.questionId ?? null,
    path: opts.path ?? null,
  });
  if (hit) return { entry: hit, index: list.indexOf(hit) };
  const ext = opts.entry;
  if (ext && typeof ext === "object" && typeof (ext as QuestionEntry).question_id === "string") {
    return { entry: ext as QuestionEntry, index: -1 };
  }
  return { entry: null, index: -1 };
}

/** Имя файла ответов рядом с плейлистом: <playlist>.answers.json */export function answersPathFor(playlistPath: string): string {
  return `${playlistPath}.answers.json`;
}

/**
 * tb_1791885959_77379_1: что положить рядом с экспортом плейлиста.
 * Вердикты/комменты оператора живут в <плейлист>.answers.json (или в
 * аутбоксе, когда пути нет) — голый экспорт entries их терял, Commander
 * не видел комментариев. Приоритет — файл у исходника, иначе аутбокс.
 * Чистая, тестируем.
 */
export function resolveExportAnswersText(
  sourceAnswersText: string | null | undefined,
  outbox: AnswerRecord[],
): string | null {
  if (typeof sourceAnswersText === "string" && sourceAnswersText.trim() !== "") {
    return sourceAnswersText;
  }
  if (Array.isArray(outbox) && outbox.length > 0) {
    return serializeAnswersFile(outbox);
  }
  return null;
}

/** Только дописывание: новый ответ в конец, старое не трогаем. */
export function appendAnswerRecord(existing: AnswerRecord[], next: AnswerRecord): AnswerRecord[] {
  return [...existing, next];
}

export function parseAnswersFile(text: string | null | undefined): AnswerRecord[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    const list = Array.isArray(parsed) ? parsed : (parsed as { answers?: unknown }).answers;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (a): a is AnswerRecord =>
        !!a && typeof a === "object" && typeof (a as AnswerRecord).question_id === "string",
    );
  } catch {
    return [];
  }
}

export function serializeAnswersFile(records: AnswerRecord[]): string {
  return JSON.stringify({ answers: records }, null, 2);
}

/**
 * tb_1792634443_73606_2, контракт Commander 22.10: answers.json — источник
 * истины для агента, а не только выжимка маркеров. Сверху лежит прогресс
 * плейлиста (все/отвеченные/ожидающие question_id), чтобы агент не гадал
 * и не поллил session.json.
 */
export interface AnswersDocument {
  answers_version: 2;
  /** id плейлиста (= id команды, если плейлист создан очередью) */
  playlist_id: string;
  /** все question_id плейлиста, в порядке записей */
  question_ids: string[];
  answered_question_ids: string[];
  pending_question_ids: string[];
  complete: boolean;
  updated_at: string;
  /** только ответы на question_id этого плейлиста */
  answers: AnswerRecord[];
}

export interface AnswersDocOptions {
  playlistId: string;
  questionIds: Iterable<string>;
  updatedAt?: string;
}

function uniqueIds(questionIds: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of questionIds) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Прогресс по question_id: действующий ответ = последний по answered_at. */
export function questionAnswerProgress(
  records: AnswerRecord[],
  questionIds: Iterable<string>,
): { questionIds: string[]; answeredQuestionIds: string[]; pendingQuestionIds: string[]; complete: boolean } {
  const ids = uniqueIds(questionIds);
  const active = resolveAnswers(Array.isArray(records) ? records : []);
  const answeredQuestionIds = ids.filter((id) => active.has(id));
  const pendingQuestionIds = ids.filter((id) => !active.has(id));
  return {
    questionIds: ids,
    answeredQuestionIds,
    pendingQuestionIds,
    complete: ids.length > 0 && pendingQuestionIds.length === 0,
  };
}

/**
 * tb_1795483216_27036_1: есть ли на вопрос действующий ответ (вердикт, комментарий
 * или operator_range). Правило то же, что у прогресса плейлиста
 * (questionAnswerProgress), чтобы стоп на OUT и «Вопрос N/M» не расходились.
 */
export function isQuestionAnswered(records: AnswerRecord[], questionId: string): boolean {
  const id = typeof questionId === "string" ? questionId.trim() : "";
  if (!id) return false;
  const own = filterAnswersToPlaylist(records, [id]);
  return questionAnswerProgress(own, [id]).complete;
}

/**
 * tb_1794869634_47995_9: сколько вопросов ЭТОГО плейлиста имеют действующий
 * ответ. Число то же, что `answered_question_ids.length` в answers.json:
 * чужие question_id (ответы старых плейлистов в общем хранилище маркеров)
 * отфильтрованы, повторный ответ на вопрос считается один раз.
 * Идёт в поле `answers` отчёта session.json.
 */
export function countPlaylistAnswers(records: AnswerRecord[], questionIds: Iterable<string>): number {
  const ids = uniqueIds(questionIds);
  const own = filterAnswersToPlaylist(records, ids);
  return questionAnswerProgress(own, ids).answeredQuestionIds.length;
}

export function buildAnswersDocument(records: AnswerRecord[], opts: AnswersDocOptions): AnswersDocument {
  const ids = uniqueIds(opts.questionIds);
  const ownIds = new Set(ids);
  const own = filterAnswersToPlaylist(records, ownIds);
  const progress = questionAnswerProgress(own, ids);
  return {
    answers_version: 2,
    playlist_id: opts.playlistId,
    question_ids: progress.questionIds,
    answered_question_ids: progress.answeredQuestionIds,
    pending_question_ids: progress.pendingQuestionIds,
    complete: progress.complete,
    updated_at: opts.updatedAt ?? new Date().toISOString(),
    answers: own,
  };
}

export function serializeAnswersDocument(doc: AnswersDocument): string {
  return JSON.stringify(doc, null, 2);
}

/**
 * Разбор и нового документа, и легаси `{answers: [...]}`. Прогресс
 * пересчитываем из answers: старый файл мог врать (чужие ответы).
 */
export function parseAnswersDocument(text: string | null | undefined): AnswersDocument | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
    const declared = Array.isArray(obj.question_ids)
      ? uniqueIds(obj.question_ids.filter((id): id is string => typeof id === "string"))
      : [];
    // Легаси-файл без question_ids не знает полного списка вопросов: считать
    // его complete=true нельзя (агент пропустит неотвеченное). Такой файл
    // пересобирается при открытии плейлиста и только тогда читается.
    if (!declared.length) return null;
    const records = parseAnswersFile(text);
    const playlistId = typeof obj.playlist_id === "string" ? obj.playlist_id : "";
    return buildAnswersDocument(records, {
      playlistId,
      questionIds: declared,
      updatedAt: typeof obj.updated_at === "string" && obj.updated_at ? obj.updated_at : undefined,
    });
  } catch {
    return null;
  }
}

/**
 * tb_1792634443_73606_2: пересобрать документ из сырого файла, оставив
 * только ответы этого плейлиста. Чистая — I/O (бэкап .bak) делает App.
 */
export function sanitizeAnswersText(
  text: string | null | undefined,
  opts: Omit<AnswersDocOptions, "updatedAt"> & { updatedAt?: string },
): AnswersDocument {
  return buildAnswersDocument(parseAnswersFile(text), opts);
}

/**
 * Позиция вопроса на файле: «Вопрос 1/2 на этом файле» + следующий
 * неотвеченный. Чистая, тестируем.
 */
export function questionFilePosition(
  entries: unknown,
  path: string | null | undefined,
  questionId: string | null | undefined,
  answeredIds: Iterable<string>,
): { index: number; total: number; answered: boolean; next: QuestionEntry | null } | null {
  if (!Array.isArray(entries) || typeof path !== "string" || !path) return null;
  const onFile = entries.filter(
    (raw): raw is QuestionEntry =>
      !!raw && typeof raw === "object" &&
      (raw as QuestionEntry).path === path &&
      typeof (raw as QuestionEntry).question_id === "string" &&
      !!(raw as QuestionEntry).question_id,
  );
  if (!onFile.length) return null;
  const answered = new Set<string>();
  for (const id of answeredIds) if (id) answered.add(String(id));
  const qid = typeof questionId === "string" ? questionId : "";
  const index = onFile.findIndex((e) => e.question_id === qid);
  const next = onFile.find((e) => e.question_id !== qid && !answered.has(String(e.question_id))) ?? null;
  return {
    index: index >= 0 ? index + 1 : 0,
    total: onFile.length,
    answered: qid ? answered.has(qid) : false,
    next,
  };
}

/**
 * Действующие ответы: несколько ответов на один question_id допустимы,
 * действует последний по answered_at. Плеер ответы не стирает.
 */
export function resolveAnswers(records: AnswerRecord[]): Map<string, AnswerRecord> {
  const out = new Map<string, AnswerRecord>();
  for (const r of records) {
    const prev = out.get(r.question_id);
    if (!prev || String(r.answered_at) >= String(prev.answered_at)) out.set(r.question_id, r);
  }
  return out;
}

export function readQuestionPlaylistPath(): string | null {
  try {
    const raw = localStorage.getItem(QUESTION_PLAYLIST_PATH_KEY);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function rememberQuestionPlaylistPath(path: string | null): void {
  try {
    if (path) localStorage.setItem(QUESTION_PLAYLIST_PATH_KEY, path);
    else localStorage.removeItem(QUESTION_PLAYLIST_PATH_KEY);
  } catch {
    // ignore — путь просто не запомнится
  }
}

export function readAnswersOutbox(playlistPath?: string | null): AnswerRecord[] {
  const key = outboxKey(playlistPath);
  const store = readOutboxStore();
  if (store) {
    const list = store.byPlaylist[key];
    return Array.isArray(list) ? list : [];
  }
  // Легаси-массив ключа не имел: он принадлежит только путям без плейлиста.
  if (key !== EMPTY_OUTBOX_PATH) return [];
  try {
    return parseAnswersFile(localStorage.getItem(QUESTION_ANSWERS_OUTBOX_KEY));
  } catch {
    return [];
  }
}

export function appendAnswersOutbox(next: AnswerRecord, playlistPath?: string | null): void {
  try {
    const key = outboxKey(playlistPath);
    writeAnswersOutbox([...readAnswersOutbox(key), next], key);
  } catch {
    // ignore — ответ потерян только в web без LS
  }
}
