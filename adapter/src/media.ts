// The player names an open video by the URL it plays it from, not by its path, and that URL
// can carry a loopback token. The adapter therefore matches videos by content hash and never
// sends the player's media_path anywhere.
import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";

export function pathFromMediaKey(key: string): string | null {
  if (isAbsolute(key)) return key;
  let url: URL;
  try {
    url = new URL(key);
  } catch {
    return null;
  }
  try {
    if (url.protocol === "asset:" || url.hostname === "asset.localhost") return decodeURIComponent(url.pathname.slice(1)) || null;
    if (url.hostname === "127.0.0.1" && url.pathname === "/media") return url.searchParams.get("p");
  } catch {
    return null;
  }
  return null;
}

const SAMPLE = 64 * 1024;

/** The player's "ch1:" identity (src/lib/contentHash.ts): size, first and last 64 KB. */
export function contentHashOfFile(path: string): string {
  const fd = openSync(path, "r");
  try {
    const { size } = fstatSync(fd);
    const length = Math.min(SAMPLE, size);
    const sample = (from: number) => {
      const buffer = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const read = readSync(fd, buffer, done, length - done, from + done);
        if (read === 0) throw new Error(`the file became shorter while it was read: ${path}`);
        done += read;
      }
      return buffer;
    };
    const header = Buffer.alloc(8);
    header.writeBigUInt64LE(BigInt(size));
    const hash = createHash("sha256").update("ch1|").update(header).update(sample(0)).update(sample(size - length));
    return `ch1:${hash.digest("hex")}`;
  } finally {
    closeSync(fd);
  }
}
