/**
 * Booking drafts for the current conversation.
 * Written next to the bookings file when that path is set, so a restart of
 * this process can reload them. Without a file path, they stay in memory.
 */

import fs from "fs";
import path from "path";
import { BookingState, emptyBookingState } from "./booking-turn";

const memory = new Map<string, BookingState>();
let loaded = false;

function filePath(): string | null {
  if (process.env.SESSIONS_FILE) return process.env.SESSIONS_FILE;
  if (process.env.BOOKINGS_FILE) {
    return process.env.BOOKINGS_FILE.replace(/\.json$/i, "") + ".sessions.json";
  }
  return null;
}

function readFile(): Record<string, BookingState> {
  const file = filePath();
  if (!file || !fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, BookingState>;
  } catch {
    return {};
  }
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  for (const [id, state] of Object.entries(readFile())) {
    memory.set(id, state);
  }
}

export function getBookingState(sessionId: string): BookingState {
  ensureLoaded();
  return memory.get(sessionId) ?? emptyBookingState();
}

export function saveBookingState(sessionId: string, state: BookingState) {
  ensureLoaded();
  memory.set(sessionId, state);
  const file = filePath();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const all = Object.fromEntries(memory);
    const temp = `${file}.tmp.${Date.now()}`;
    fs.writeFileSync(temp, JSON.stringify(all), "utf8");
    fs.renameSync(temp, file);
  } catch {
    // The process still has the draft. A restart would lose it.
  }
}

export function reloadBookingSessions() {
  memory.clear();
  loaded = false;
  ensureLoaded();
}

export function resetBookingSessions() {
  memory.clear();
  loaded = false;
  const file = filePath();
  if (!file) return;
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // Nothing to remove.
  }
}
