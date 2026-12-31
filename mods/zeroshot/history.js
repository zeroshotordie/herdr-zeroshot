// Cross-platform privacy-safe routing history adapter.
// Uses Herdr's native readTextFile / writeTextFile (no shell commands, works on macOS/Linux/Windows).
// Self-prunes to the latest 500 entries so history stays tiny and fast for the in-mod History drawer.

import { checking, readTextFile, writeTextFile } from "herdr";
import { dataDir, ensureDir, historyPath, restrictToOwner } from "./config.js";
import { buildHistoryRecord, parseHistoryJsonl, serializeHistoryRecord, summarizeHistory } from "./history-core.js";
import { isFresh } from "./time-core.js";

const MAX_RECORDS = 500;
const MAX_TRIES = 20;
// A live append is done well inside this: at most twenty tries of a few file calls each.
const QUEUE_STALLED_MS = 3000;

// Herdr runs this module once and shares it between every open copy of the mod, so one queue
// covers the dialog and the corner runners: each append waits for the one before it. Launches
// that finished together used to read the same file, and all but three lost their line (RT-25).
const emptyQueue = () => ({ tail: Promise.resolve(), open: 0, movedAt: 0 });
let queue = emptyQueue();

/**
 * Adds one line to the history file. Never throws: a line that could not be written comes back as
 * { ok: false, error } for the caller to tell the person. It takes no wait from the caller: a wait
 * belongs to the window that asked for it and never returns once that window has closed.
 */
export function appendRoutingHistory(recordArgs) {
  // Closing a window cancels its pending file calls, and an append cancelled that way never
  // settles. A queue with work in it that has stopped moving is left behind, so one closed window
  // cannot hold back every later line.
  if (queue.open > 0 && !isFresh(queue.movedAt, Date.now(), QUEUE_STALLED_MS)) queue = emptyQueue();
  const mine = queue;
  const moved = () => {
    mine.movedAt = Date.now();
  };
  if (mine.open === 0) moved();
  mine.open += 1;
  const result = mine.tail
    .then(() => appendOne(recordArgs, moved))
    .then((outcome) => {
      mine.open -= 1;
      return outcome;
    });
  mine.tail = result;
  return result;
}

async function appendOne(recordArgs, moved) {
  if (checking()) return { ok: false, error: "Skipped during check" };
  try {
    const record = buildHistoryRecord(recordArgs);
    const line = serializeHistoryRecord(record);
    const target = historyPath();
    let lastError = "Failed to append history";
    let written = false;

    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      moved();
      const before = await readTextFile(target).catch(() => null);
      const lines = before
        ? before
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
        : [];
      // It was there all along, and only the look at it had failed.
      if (written && lines.includes(line)) return { ok: true, record };
      const nextText = `${[...lines, line].slice(-MAX_RECORDS).join("\n")}\n`;
      try {
        await writeTextFile(target, nextText, before);
        written = true;
        if (before === null) await restrictToOwner();
        // Two programs can both find the same file, or none, and both write it. Read the line back
        // and go round again when the other one's file has replaced it.
        const after = await readTextFile(target).catch(() => null);
        if (after?.split(/\r?\n/).includes(line)) return { ok: true, record };
        lastError = "The history file was replaced while the line was being added";
      } catch (err) {
        lastError = String(err?.message ?? err);
        if (before === null) await ensureDir(dataDir());
      }
    }
    return { ok: false, error: lastError };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  }
}

export async function readRoutingHistory(limit = 30) {
  if (checking()) {
    return { entries: [], total: 0, malformed: 0, summary: summarizeHistory([]) };
  }
  try {
    const raw = await readTextFile(historyPath());
    const parsed = parseHistoryJsonl(raw ?? "", limit);
    const allParsed = parseHistoryJsonl(raw ?? "", MAX_RECORDS);
    return {
      entries: parsed.entries,
      total: parsed.total,
      malformed: parsed.malformed,
      summary: summarizeHistory(allParsed.entries),
    };
  } catch {
    return { entries: [], total: 0, malformed: 0, summary: summarizeHistory([]) };
  }
}
