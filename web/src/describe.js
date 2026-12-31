// The words for each status code from /api/activity.

export function minutes(ms) {
  const total = Math.max(1, Math.round(ms / 60000));
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  if (hours < 24) return total % 60 ? `${hours} h ${total % 60} min` : `${hours} h`;
  return hours < 48 ? "1 day" : `${Math.floor(hours / 24)} days`;
}

export function ago(ms) {
  return ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s ago` : `${minutes(ms)} ago`;
}

export function clock(at) {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const tries = (count) => `${count} ${count === 1 ? "try" : "tries"}`;

// The listener's loudness (0-32767) in decibels below full scale
export function decibels(level) {
  return level > 0 ? Math.max(-90, Math.round(20 * Math.log10(level / 32768))) : -90;
}

export function describe(status, now) {
  const { code, since, last_clip_at: heard } = status;
  switch (code) {
    case "playing":
      return { tone: "good", short: "Recognized", text: `Shazam matched this ${ago(now - heard)}.` };
    case "picked":
      return { tone: "good", short: "Picked by hand", text: "Showing the record you picked until it stops or another one plays." };
    case "same_record":
      return {
        tone: "busy",
        short: "Same record",
        text: `No match in the last ${tries(status.tries)}, but the record hasn't been changed, so this stays up.`,
        hint: "Extended mixes and long instrumental parts do this.",
      };
    case "searching":
      return { tone: "busy", short: "No match yet", text: `Hearing music, ${tries(status.tries)} without a match so far.` };
    case "unknown":
      return {
        tone: "miss",
        short: "Not recognized",
        text: `Shazam found no match in ${tries(status.tries)} over ${minutes(heard - since)}.`,
        hint: "The turntable is being heard, so this is probably a mix or pressing that Shazam doesn't have. A wrong speed (33 or 45) causes this too.",
      };
    case "quiet":
      return { tone: "idle", short: "Quiet", text: "A quiet moment, or the gap between songs." };
    case "stopped":
      return { tone: "idle", short: "No record playing", text: `Quiet since ${clock(since)}.` };
    case "capture_error":
      return {
        tone: "bad",
        short: "No sound input",
        text: "The Pi couldn't record from the turntable. It tries again every 15 seconds.",
        hint: "If this stays, check the USB cable between the turntable and the Pi.",
      };
    case "lookup_error":
      return {
        tone: "bad",
        short: "Shazam failed",
        text: "Music is playing, but the lookup at Shazam failed. The next clip tries again.",
        hint: status.error,
      };
    case "offline":
      return {
        tone: "bad",
        short: "Listener offline",
        text: `Nothing heard from the turntable's Pi since ${clock(since)} (${ago(now - since)}).`,
        hint: "Check that the Pi has power and network.",
      };
    default:
      return { tone: "idle", short: "Waiting", text: "Waiting for the first clip from the turntable's Pi." };
  }
}

const OUTCOME_WORDS = {
  doubtful: "Ignored a single match",
  miss: "No match",
  quiet: "Quiet",
  capture_error: "Couldn't record",
  lookup_error: "Shazam failed",
};

export function describeClip(clip) {
  const what = clip.outcome === "doubtful" ? `${OUTCOME_WORDS.doubtful} (${clip.title}, ${clip.artist})` : clip.outcome === "match" ? `${clip.title}, ${clip.artist}` : OUTCOME_WORDS[clip.outcome];
  const level = clip.level === null ? "" : clip.level === 0 ? " · silent" : ` · ${decibels(clip.level)} dB`;
  return `${clock(clip.at)} · ${what}${level}`;
}

export function dayName(at, now) {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  if (day === new Date(now - 86400000).toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}
