// Narrow JSON Schema checker for the moment event contract: no runtime dependencies.
// It knows only the keywords the step-1 schema uses and refuses any other one, so a
// new keyword in the contract cannot be silently ignored.

type Schema = Record<string, unknown>;

const ANNOTATIONS = new Set(["$schema", "$id", "$defs", "title", "description", "examples", "x-contract", "x-semantic-rules"]);
const CHECKED = new Set([
  "type", "required", "anyOf", "properties", "additionalProperties",
  "const", "enum", "minLength", "pattern", "exclusiveMinimum",
]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function check(schema: Schema, value: unknown, at: string, errors: string[]): void {
  for (const key of Object.keys(schema)) {
    if (!CHECKED.has(key) && !ANNOTATIONS.has(key)) throw new Error(`schema keyword not supported: ${key}`);
  }
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
    throw new Error("schema keyword not supported: additionalProperties other than true");
  }
  const name = at || "event";
  if (schema.type !== undefined) {
    const types = ([] as unknown[]).concat(schema.type);
    if (!types.includes(typeOf(value))) {
      errors.push(`${name}: must be ${types.join(" or ")}`);
      return;
    }
  }
  if (schema.const !== undefined && value !== schema.const) errors.push(`${name}: must be ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`${name}: must be one of ${schema.enum.join(", ")}`);
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && [...value].length < schema.minLength) errors.push(`${name}: must not be empty`);
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value)) errors.push(`${name}: has the wrong form`);
  }
  if (typeof value === "number" && typeof schema.exclusiveMinimum === "number" && !(value > schema.exclusiveMinimum)) {
    errors.push(`${name}: must be greater than ${schema.exclusiveMinimum}`);
  }
  if (isObject(value)) {
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${at ? `${at}.` : ""}${key}: is required`);
    }
    for (const [key, sub] of Object.entries((schema.properties as Record<string, Schema> | undefined) ?? {})) {
      if (Object.hasOwn(value, key)) check(sub, value[key], at ? `${at}.${key}` : key, errors);
    }
  }
  if (Array.isArray(schema.anyOf)) {
    const branches = (schema.anyOf as Schema[]).map((branch) => {
      const found: string[] = [];
      check(branch, value, at, found);
      return found;
    });
    if (branches.every((found) => found.length > 0)) errors.push(`${name}: needs one of: ${branches.map((b) => b.join(", ")).join(" | ")}`);
  }
}

export function validateMomentEvent(schema: unknown, event: unknown): string[] {
  const errors: string[] = [];
  check(schema as Schema, event, "", errors);
  return errors;
}

/** Rules R1 and R2 of the contract, which JSON Schema cannot express. Call after the schema passed. */
export function semanticErrors(event: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const { start_sec, end_sec, reply_to, marker_id } = event;
  if (typeof start_sec === "number" && typeof end_sec === "number" && end_sec < start_sec) {
    errors.push("end_sec: must not be less than start_sec (R1)");
  }
  if (reply_to && reply_to === marker_id) errors.push("reply_to: must not be the event's own marker_id (R2)");
  return errors;
}
