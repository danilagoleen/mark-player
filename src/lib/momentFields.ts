// momentFields.ts — необязательные поля «события момента» (docs/MOMENT_EVENT_CONTRACT.md).
// Шаг 2 программы «общий контракт» (tb_1798301940_26771_2). Чистый модуль без DOM и Tauri.
//
// Правило одно: плеер эти поля НЕСЁТ, а не придумывает. Что пришло из файла (Markers JSON,
// sidecar, запись плейлиста-вопроса), то и едет дальше в экспорт; чего нет, того нет
// (старые файлы остаются теми же байт-в-байт). Никаких значений по умолчанию, никаких
// логинов и сети. Имена и смысл строго по контракту: если контракт разойдётся с кодом,
// правится сначала контракт.

/** Порядок фиксирован: от него зависит порядок ключей в экспорте (вывод детерминирован). */
export const MOMENT_FIELD_NAMES = [
  "contract",
  "project_id",
  "asset_id",
  "source",
  "fps",
  "user_id",
  "role",
  "station",
] as const;

export type MomentFieldName = (typeof MOMENT_FIELD_NAMES)[number];

export interface MomentFields {
  /** Версия контракта события, например `vetka.cut.moment_event/1`. Несётся как есть. */
  contract?: string;
  project_id?: string;
  asset_id?: string;
  /** Камера или версия картинки (`camera_a`, `cut_v2`). */
  source?: string;
  /** Частота кадров файла, больше нуля. */
  fps?: number;
  user_id?: string;
  role?: string;
  /** Откуда пришло событие: тележка, монтажная, телефон. */
  station?: string;
}

/** В хранимом маркере плеера project_id всегда заглушка: по ней получатель не маршрутизирует. */
export const PLACEHOLDER_PROJECT_ID = "cut_demo";

/** Длиннее этого значение не принимается целиком (не режется: обрезанный id хуже отсутствующего). */
export const MOMENT_STRING_MAX = 256;

function cleanString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  if (t.length === 0 || t.length > MOMENT_STRING_MAX) return undefined;
  return t;
}

function cleanFps(value: unknown): number | undefined {
  // Булево и массив не числа: Number(true) был бы 1, Number([25]) был бы 25.
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Берёт из сырого объекта только годные поля момента. Не объект, массив, пустые строки,
 * не строки, слишком длинные значения и fps не больше нуля отбрасываются. Ничего не выдумывает.
 */
export function pickMomentFields(raw: unknown): MomentFields {
  const out: MomentFields = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const src = raw as Record<string, unknown>;
  for (const name of MOMENT_FIELD_NAMES) {
    if (name === "fps") {
      const fps = cleanFps(src.fps);
      if (fps !== undefined) out.fps = fps;
      continue;
    }
    const value = cleanString(src[name]);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * Что маркер плеера пишет наружу: то же, что pickMomentFields, но заглушка project_id
 * (`cut_demo`) не уходит, потому что её поставил сам плеер, а не источник события.
 */
export function momentFieldsOf(marker: unknown): MomentFields {
  const fields = pickMomentFields(marker);
  if (fields.project_id === PLACEHOLDER_PROJECT_ID) delete fields.project_id;
  return fields;
}
