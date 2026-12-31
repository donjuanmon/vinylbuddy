import fs from "node:fs";
import path from "node:path";

const MAX_CLIPS = 600;
const MAX_PLAYS = 2000;
// The listener is silent for at most ~75 s between clips (45 s wait, 14 s clip, upload).
const OFFLINE_AFTER_MS = 180_000;
// Single misses happen between songs, so a stretch only counts as unknown after a few.
const MISSES_FOR_UNKNOWN = 4;
// Quiet clips in a row (30 s each) before the record counts as stopped.
const QUIET_CLIPS_FOR_STOP = 4;
const SAME_PLAY_GAP_MS = 10 * 60_000;

const OUTCOMES = new Set(["match", "miss", "lookup_error", "quiet", "capture_error"]);

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

function trackKey(track) {
  return [track?.artist, track?.title].map((part) => (part || "").trim().toLowerCase()).join("|");
}

/** Turns a recognition result into the outcome of a clip. */
export function outcomeOf(result) {
  if (result?.success) return "match";
  // "No matches found" is an answer; anything else means that Shazam was not reached or broke.
  return /^No matches found/i.test(result?.error || "") ? "miss" : "lookup_error";
}

export function trackOf(result) {
  if (!result?.success) return null;
  const { recording = {}, release = {} } = result;
  return {
    title: recording.title || null,
    artist: recording.artist || release?.artist || null,
    album: release?.title || null,
    image_url: result.coverArtUrl || null,
  };
}

/** Remembers what the listener heard: every recent clip, and the songs played. */
export class Activity {
  constructor({ file = null, now = Date.now, logger = console } = {}) {
    this.file = file;
    this.now = now;
    this.logger = logger;
    this.saving = Promise.resolve();
    this.clips = [];
    this.plays = [];
    this.lastSeen = null; // when a listener last reported a level or an error
    this.threshold = null;
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.clips = Array.isArray(saved.clips) ? saved.clips.slice(-MAX_CLIPS) : [];
      this.plays = Array.isArray(saved.plays) ? saved.plays.slice(-MAX_PLAYS) : [];
    } catch (error) {
      if (error.code === "ENOENT") return;
      this.logger.warn(`Could not read the play history: ${error.message}`);
      try {
        fs.renameSync(this.file, `${this.file}.broken`); // keep it instead of writing over it
      } catch { /* nothing left to keep */ }
    }
  }

  save() {
    if (!this.file) return this.saving;
    this.saving = this.saving.then(async () => {
      const temporary = `${this.file}.tmp`;
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(temporary, JSON.stringify({ clips: this.clips, plays: this.plays }));
      await fs.promises.rename(temporary, this.file);
    }).catch((error) => this.logger.warn(`Could not save the play history: ${error.message}`));
    return this.saving;
  }

  add({ outcome, level = null, threshold = null, track = null, error = null, fromListener = true }) {
    if (!OUTCOMES.has(outcome)) throw new Error(`Unknown outcome: ${outcome}`);
    const at = this.now();
    const clip = { at, outcome, level: toNumber(level) };
    if (track) Object.assign(clip, { title: track.title, artist: track.artist });
    if (error) clip.error = String(error).slice(0, 200);

    if (fromListener) this.lastSeen = at;
    this.threshold = toNumber(threshold) ?? this.threshold;
    this.clips.push(clip);
    this.clips = this.clips.slice(-MAX_CLIPS);
    this.updatePlays(clip, track);
    if (outcome !== "quiet") this.save(); // a silent night doesn't need a write every 30 s
    return clip;
  }

  updatePlays(clip, track) {
    const last = this.plays.at(-1);
    if (clip.outcome === "match") {
      const samePlay = last && !last.unknown && trackKey(last) === trackKey(track)
        && clip.at - last.last_at < SAME_PLAY_GAP_MS;
      if (samePlay) {
        last.last_at = clip.at;
        last.image_url ||= track.image_url;
        return;
      }
      this.plays.push({ ...track, first_at: clip.at, last_at: clip.at });
    } else if (clip.outcome === "miss") {
      const misses = this.missesInARow();
      if (misses.length < MISSES_FOR_UNKNOWN) return;
      if (last?.unknown && last.first_at === misses[0].at) {
        last.last_at = clip.at;
        last.tries = misses.length;
        return;
      }
      this.plays.push({ unknown: true, first_at: misses[0].at, last_at: clip.at, tries: misses.length });
    }
    this.plays = this.plays.slice(-MAX_PLAYS);
  }

  /** The misses since the last match or stop. Short quiet moments and errors don't end the row. */
  missesInARow() {
    const misses = [];
    let quiet = 0;
    for (let i = this.clips.length - 1; i >= 0; i -= 1) {
      const { outcome } = this.clips[i];
      if (outcome === "match") break;
      quiet = outcome === "quiet" ? quiet + 1 : 0;
      if (quiet >= QUIET_CLIPS_FOR_STOP) break;
      if (outcome === "miss") misses.unshift(this.clips[i]);
    }
    return misses;
  }

  quietInARow() {
    let count = 0;
    while (count < this.clips.length && this.clips.at(-1 - count).outcome === "quiet") count += 1;
    return count;
  }

  /** What is going on right now, as a code and the numbers to explain it. */
  status() {
    const now = this.now();
    const last = this.clips.at(-1) || null;
    const base = {
      last_seen: this.lastSeen,
      last_clip_at: last?.at ?? null,
      level: last?.level ?? null,
      threshold: this.threshold,
    };
    if (!last) return { ...base, code: "waiting" };
    if (now - last.at > OFFLINE_AFTER_MS) return { ...base, code: "offline", since: last.at };
    if (last.outcome === "capture_error") return { ...base, code: "capture_error", error: last.error };
    if (last.outcome === "lookup_error") return { ...base, code: "lookup_error", error: last.error };
    if (last.outcome === "match") return { ...base, code: "playing" };
    if (last.outcome === "miss") {
      const misses = this.missesInARow();
      return {
        ...base,
        code: misses.length >= MISSES_FOR_UNKNOWN ? "unknown" : "searching",
        since: misses[0].at,
        tries: misses.length,
      };
    }
    const quiet = this.quietInARow();
    return {
      ...base,
      code: quiet >= QUIET_CLIPS_FOR_STOP ? "stopped" : "quiet",
      since: this.clips.at(-quiet).at,
    };
  }

  recentClips(windowMs) {
    const from = this.now() - windowMs;
    return this.clips.filter((clip) => clip.at >= from);
  }

  recentPlays(limit, before = Infinity) {
    return this.plays.filter((play) => play.first_at < before).slice(-limit).reverse();
  }
}
