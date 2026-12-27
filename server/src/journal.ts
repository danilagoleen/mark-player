// Append-only journal: one JSON record per line. A confirmed record is never rewritten or
// removed. The only truncation is of bytes that were never confirmed to their sender: what a
// failed append left behind, or a half-written tail after a crash.
import { closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type JournalRecord = {
  seq: number;
  received_at: string;
  project_id: string;
  /** Who the server authenticated, not what the event claims. */
  user_id: string;
  role: string;
  to: string[];
  event: Record<string, unknown>;
};

/** The record was not stored. */
export class JournalUnavailable extends Error {}

export class Journal {
  readonly records: JournalRecord[] = [];
  private byId = new Map<string, JournalRecord>();
  private fd: number;
  /** Length of the file up to the last confirmed record. */
  private size: number;
  private log: (line: string) => void;
  /** Set when a failed record could not be removed: nothing may be written after it. */
  broken = false;

  constructor(path: string, log: (line: string) => void) {
    this.log = log;
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path)) this.load(path, log);
    this.fd = openSync(path, "a");
    // A crash may have left a whole line that was never flushed; it is served as stored
    // from now on, so it has to be on disk first. A failure here stops the start.
    fsyncSync(this.fd);
    this.size = fstatSync(this.fd).size;
  }

  private load(path: string, log: (line: string) => void): void {
    const data = readFileSync(path);
    const end = data.lastIndexOf(0x0a) + 1;
    if (end < data.length) {
      truncateSync(path, end);
      log(`journal: dropped a half-written last line (${data.length - end} bytes)`);
    }
    const lines = data.subarray(0, end).toString("utf8").split("\n").slice(0, -1);
    lines.forEach((line, index) => {
      let record: JournalRecord;
      try {
        record = JSON.parse(line);
      } catch {
        throw new Error(`journal: line ${index + 1} is damaged; refusing to start`);
      }
      if (record?.seq !== index + 1 || typeof record.event?.marker_id !== "string") {
        throw new Error(`journal: line ${index + 1} is out of order or not a record; refusing to start`);
      }
      this.remember(record);
    });
  }

  private remember(record: JournalRecord): void {
    this.records.push(record);
    this.byId.set(record.event.marker_id as string, record);
  }

  find(markerId: string): JournalRecord | undefined {
    return this.byId.get(markerId);
  }

  /** Synchronous on purpose: check-then-append cannot interleave between two requests. */
  append(entry: Omit<JournalRecord, "seq" | "received_at">): JournalRecord {
    if (this.broken) throw new JournalUnavailable("the journal takes no records until the server is restarted");
    const record = { seq: this.records.length + 1, received_at: new Date().toISOString(), ...entry };
    const line = `${JSON.stringify(record)}\n`;
    try {
      writeFileSync(this.fd, line);
      fsyncSync(this.fd);
    } catch (error) {
      this.log(`journal: append failed: ${(error as Error).message}`);
      this.rollBack();
      throw new JournalUnavailable("the record was not stored");
    }
    this.size += Buffer.byteLength(line);
    this.remember(record);
    return record;
  }

  private rollBack(): void {
    try {
      ftruncateSync(this.fd, this.size);
      fsyncSync(this.fd);
    } catch (error) {
      this.broken = true;
      this.log(`journal: could not remove the failed record, no more writes until restart: ${(error as Error).message}`);
    }
  }

  close(): void {
    closeSync(this.fd);
  }
}
