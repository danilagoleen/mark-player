import { closeSync, fsyncSync, openSync, renameSync, writeFileSync } from "node:fs";

/** A reader sees the old file or the new one, never a half: write aside, flush, rename. */
export function writeAtomic(path: string, text: string): void {
  const aside = `${path}.tmp`;
  const fd = openSync(aside, "w", 0o600);
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(aside, path);
}
