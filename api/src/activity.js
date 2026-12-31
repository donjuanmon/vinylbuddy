import fs from "node:fs";
import path from "node:path";

const MAX_CLIPS = 600;
const MAX_PLAYS = 2000;
// The listener is silent for at most ~75 s between clips (45 s wait, 14 s clip, upload).
const OFFLINE_AFTER_MS = 180_000;
// Single misses happen between songs, so a stretch only counts as unknown after a few.
const MISSES_FOR_UNKNOWN = 4;
// Nobody changes a record without a silence of at least two clips. Until then, misses after a match
// are the same record (an extended mix, a noisy part), and this many mean that the song is over.
const QUIET_CLIPS_FOR_CHANGE = 2;
const MISSES_FOR_LOST_SONG = 10;
// On the same record, or an unknown one, another artist has to match twice within this time. Shazam sometimes hears a
// stray song in music that it doesn't know.
const CONFIRM_WITHIN_MS = 6 * 60_000;
// Clips further apart than this say nothing about each other
const MAX_CLIP_GAP_MS = 10 * 60_000;
// A record picked by hand ends when something else matches this many times
const OTHER_MATCHES_TO_UNPICK = 3;
const PICK_LASTS_MS = 15 * 60_000;
const MAX_PICKS = 50;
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

function sameArtist(left, right) {
  const [a, b] = [left, right].map((name) => (name || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  return Boolean(a && b) && (a.includes(b) || b.includes(a));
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
    this.picks = []; // records picked by hand, latest first
    this.picked = null; // the one that is playing now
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
      this.picks = Array.isArray(saved.picks) ? saved.picks : [];
      this.dropOldPick(saved.picked);
    } catch (error) {
      if (error.code === "ENOENT") return;
      this.logger.warn(`Could not read the play history: ${error.message}`);
      try {
        fs.renameSync(this.file, `${this.file}.broken`); // keep it instead of writing over it
      } catch { /* nothing left to keep */ }
    }
  }

  dropOldPick(picked = this.picked) {
    const recent = this.now() - (this.clips.at(-1)?.at ?? 0) < PICK_LASTS_MS;
    this.picked = picked && recent ? picked : null;
  }

  save() {
    if (!this.file) return this.saving;
    this.saving = this.saving.then(async () => {
      const temporary = `${this.file}.tmp`;
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(temporary, JSON.stringify({
        clips: this.clips, plays: this.plays, picks: this.picks, picked: this.picked,
      }));
      await fs.promises.rename(temporary, this.file);
    }).catch((error) => this.logger.warn(`Could not save the play history: ${error.message}`));
    return this.saving;
  }

  add({ outcome, level = null, threshold = null, track = null, error = null, fromListener = true }) {
    if (!OUTCOMES.has(outcome)) throw new Error(`Unknown outcome: ${outcome}`);
    const at = this.now();
    this.dropOldPick();
    const clip = { at, outcome, level: toNumber(level) };
    if (track) Object.assign(clip, { title: track.title, artist: track.artist });
    if (error) clip.error = String(error).slice(0, 200);

    if (outcome === "match" && !this.picked && !this.isTrusted(clip)) clip.outcome = "doubtful";

    if (fromListener) this.lastSeen = at;
    this.threshold = toNumber(threshold) ?? this.threshold;
    this.clips.push(clip);
    this.clips = this.clips.slice(-MAX_CLIPS);
    this.updatePick(clip, track);
    if (this.picked) this.updatePickedPlay(clip);
    else this.updatePlays(clip, track);
    if (outcome !== "quiet") this.save(); // a silent night doesn't need a write every 30 s
    return clip;
  }

  /** Whether to believe a match. Called before the clip is added. */
  isTrusted(clip) {
    const { sameRecord, unknown, lastMatch } = this.missesInARow();
    if (!unknown && (!sameRecord || sameArtist(lastMatch.artist, clip.artist))) return true;
    const earlier = this.clips.findLast((old) => old.outcome === "match" || old.outcome === "doubtful");
    if (earlier?.outcome !== "doubtful" || !sameArtist(earlier.artist, clip.artist)
      || clip.at - earlier.at > CONFIRM_WITHIN_MS) return false;
    earlier.outcome = "match"; // the second match confirms the first
    return true;
  }

  /** A picked record stays until it stops, or until something else clearly plays. */
  updatePick(clip, track) {
    if (!this.picked) return;
    if (clip.outcome === "quiet") {
      const quiet = this.quietInARow();
      if (quiet >= QUIET_CLIPS_FOR_CHANGE) this.picked.quiet = true;
      if (quiet >= QUIET_CLIPS_FOR_STOP) this.picked = null;
    } else if (clip.outcome === "match") {
      if (sameArtist(track.artist, this.picked.artist)) {
        this.picked.others = 0;
        return;
      }
      this.picked.others = (this.picked.others || 0) + 1;
      if (this.picked.quiet || this.picked.others >= OTHER_MATCHES_TO_UNPICK) this.picked = null;
    }
  }

  updatePickedPlay(clip) {
    const play = this.plays.findLast((entry) => entry.picked);
    if (play && clip.outcome !== "quiet") play.last_at = clip.at;
  }

  /** Can a record be picked now? Only while something plays. */
  canPick() {
    return !["waiting", "offline", "stopped"].includes(this.status().code);
  }

  pick({ title, artist, year = null, image_url = null }) {
    const now = this.now();
    const record = { title, artist, year, image_url };
    const misses = this.missesInARow().clips;
    const last = this.plays.at(-1);
    const play = {
      picked: true, title, artist, album: title, image_url,
      first_at: misses[0]?.at ?? now, last_at: now,
    };
    if (last && (last.unknown || last.picked) && now - last.last_at < OFFLINE_AFTER_MS) {
      this.plays[this.plays.length - 1] = { ...play, first_at: last.first_at };
    } else {
      this.plays.push(play);
    }
    this.picked = { ...record, at: now };
    this.picks = [record, ...this.picks.filter((old) => old.title !== title || old.artist !== artist)].slice(0, MAX_PICKS);
    this.save();
  }

  /** Takes back a wrong pick, also from the list of earlier picks. */
  unpick() {
    if (!this.picked) return;
    const { title, artist } = this.picked;
    this.picks = this.picks.filter((old) => old.title !== title || old.artist !== artist);
    const index = this.plays.findLastIndex((entry) => entry.picked);
    if (index >= 0) {
      const { first_at, last_at } = this.plays[index];
      const tries = this.clips.filter((clip) => clip.outcome === "miss" && clip.at >= first_at).length;
      if (tries) this.plays[index] = { unknown: true, first_at, last_at, tries };
      else this.plays.splice(index, 1);
    }
    this.picked = null;
    this.save();
  }

  updatePlays(clip, track) {
    const last = this.plays.at(-1);
    if (clip.outcome === "match") {
      const samePlay = last && !last.unknown && !last.picked && trackKey(last) === trackKey(track)
        && clip.at - last.last_at < SAME_PLAY_GAP_MS;
      if (samePlay) {
        last.last_at = clip.at;
        last.image_url ||= track.image_url;
        return;
      }
      this.plays.push({ ...track, first_at: clip.at, last_at: clip.at });
    } else if (clip.outcome === "miss") {
      const { clips: misses, unknown } = this.missesInARow();
      if (!unknown) return;
      if (last?.unknown && last.first_at === misses[0].at) {
        last.last_at = clip.at;
        last.tries = misses.length;
        return;
      }
      this.plays.push({ unknown: true, first_at: misses[0].at, last_at: clip.at, tries: misses.length });
    }
    this.plays = this.plays.slice(-MAX_PLAYS);
  }

  /**
   * The misses since the last match or stop. `sameRecord` tells that they follow a match without a
   * silence long enough to change the record; otherwise enough of them make the record unknown.
   */
  missesInARow() {
    const misses = [];
    let quiet = 0;
    let changed = false;
    let lastMatch = null;
    for (let i = this.clips.length - 1; i >= 0; i -= 1) {
      const { at, outcome } = this.clips[i];
      if (i + 1 < this.clips.length && this.clips[i + 1].at - at > MAX_CLIP_GAP_MS) break;
      if (outcome === "match") {
        lastMatch = this.clips[i];
        break;
      }
      quiet = outcome === "quiet" ? quiet + 1 : 0;
      changed ||= quiet >= QUIET_CLIPS_FOR_CHANGE;
      if (quiet >= QUIET_CLIPS_FOR_STOP) break;
      if (outcome === "miss" || outcome === "doubtful") misses.unshift(this.clips[i]);
    }
    const sameRecord = Boolean(lastMatch) && !changed;
    return { clips: misses, lastMatch, sameRecord, unknown: !sameRecord && misses.length >= MISSES_FOR_UNKNOWN };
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
    if (this.picked && last.outcome !== "quiet") return { ...base, code: "picked" };
    if (last.outcome === "match") return { ...base, code: "playing" };
    if (last.outcome === "miss" || last.outcome === "doubtful") {
      const { clips: misses, sameRecord, unknown } = this.missesInARow();
      const lost = sameRecord && misses.length >= MISSES_FOR_LOST_SONG;
      return {
        ...base,
        code: unknown ? "unknown" : lost ? "same_record" : "searching",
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

  /** The last song, while its record still plays. Null after a stop or a change, or with a pick. */
  currentSong() {
    const playing = ["playing", "searching", "same_record", "quiet"].includes(this.status().code);
    if (!playing || this.picked || !this.missesInARow().sameRecord) return null;
    return this.plays.findLast((play) => !play.unknown && !play.picked) || null;
  }

  recentClips(windowMs) {
    const from = this.now() - windowMs;
    return this.clips.filter((clip) => clip.at >= from);
  }

  recentPlays(limit, before = Infinity) {
    return this.plays.filter((play) => play.first_at < before).slice(-limit).reverse();
  }
}
