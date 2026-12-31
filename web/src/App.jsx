import React, { useCallback, useEffect, useState } from "react";
import Cover from "./Cover";
import RecordPicker from "./RecordPicker";
import { ago, clock, dayName, decibels, describe, describeClip, minutes } from "./describe";

const POLL_INTERVAL_MS = 5000;
const HOUR = 60 * 60 * 1000;
const [QUIETEST, LOUDEST] = [-60, -10]; // decibels, the range that the bars show

const barHeight = (level) =>
  Math.min(1, Math.max(0, (decibels(level ?? 0) - QUIETEST) / (LOUDEST - QUIETEST)));

function Sleeve({ art, spinning, unknown }) {
  return (
    <div className={`sleeve-and-disc${spinning ? " spinning" : ""}`} aria-hidden="true">
      <div className="disc"><div className="label" /></div>
      <div className={`sleeve${art ? "" : " blank"}`}>
        {art ? <img src={art} alt="" /> : <span>{unknown ? "?" : ""}</span>}
      </div>
    </div>
  );
}

function Level({ status }) {
  const { level, threshold } = status;
  if (level === null) return null;
  const heard = level === 0 ? "Silent" : `${decibels(level)} dB`;
  return (
    <div className="level">
      <div className="level-text">
        <span>Sound level</span>
        <span>{heard}</span>
      </div>
      <div className="meter" role="img" aria-label={`Sound level: ${heard}`}>
        <div className="fill" style={{ width: `${barHeight(level) * 100}%` }} />
        {threshold ? <div className="threshold" style={{ left: `${barHeight(threshold) * 100}%` }} /> : null}
      </div>
      {threshold ? <p className="fine">Left of the mark counts as silence and isn't sent to Shazam.</p> : null}
    </div>
  );
}

function LastHour({ clips, now }) {
  const [picked, setPicked] = useState(null);
  const x = (at) => 1000 - ((now - at) / HOUR) * 1000;

  function pick(event) {
    if (!clips.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = now - HOUR * (1 - (event.clientX - box.left) / box.width);
    setPicked(clips.reduce((best, clip) => (Math.abs(clip.at - at) < Math.abs(best.at - at) ? clip : best)));
  }

  const shown = picked && clips.some((clip) => clip.at === picked.at) ? picked : clips.at(-1);
  return (
    <section>
      <h2>Last hour</h2>
      <svg
        className="hour" viewBox="0 0 1000 100" preserveAspectRatio="none" role="img"
        aria-label={`${clips.length} clips in the last hour`} onPointerDown={pick}
        onPointerMove={(event) => event.pointerType === "mouse" && pick(event)}
      >
        {[0.25, 0.5, 0.75].map((part) => <line key={part} x1={part * 1000} x2={part * 1000} y1="0" y2="100" />)}
        {clips.map((clip) => {
          const height = clip.outcome === "quiet" ? 4 : clip.outcome === "capture_error" ? 100 : 12 + barHeight(clip.level ?? 1500) * 88;
          return (
            <rect
              key={clip.at} className={`${clip.outcome}${clip === shown && picked ? " picked" : ""}`}
              x={x(clip.at) - 6} width="6" y={100 - height} height={height}
            />
          );
        })}
      </svg>
      <div className="axis"><span>{clock(now - HOUR)}</span><span>{clock(now - HOUR / 2)}</span><span>Now</span></div>
      <p className="picked-clip">{shown ? describeClip(shown) : "No clips in the last hour"}</p>
      <ul className="legend">
        <li className="match">Match</li><li className="miss">No match</li>
        <li className="quiet">Quiet</li><li className="capture_error">Error</li>
      </ul>
    </section>
  );
}

function Play({ play }) {
  return (
    <li className={play.unknown ? "play unknown" : "play"}>
      <Cover src={play.image_url}>{play.unknown ? "?" : ""}</Cover>
      <div className="play-text">
        <strong>{play.unknown ? "Not recognized" : play.title}</strong>
        <span>
          {play.unknown
            ? `${play.tries} tries over ${minutes(play.last_at - play.first_at)}`
            : [play.artist, play.album !== play.title && play.album, play.picked && "picked by hand"].filter(Boolean).join(" · ")}
        </span>
      </div>
      <time dateTime={new Date(play.first_at).toISOString()}>{clock(play.first_at)}</time>
    </li>
  );
}

function History({ plays, now }) {
  const [older, setOlder] = useState([]);
  const [state, setState] = useState("more");
  const known = new Set(plays.map((play) => play.first_at));
  const all = [...plays, ...older.filter((play) => !known.has(play.first_at))];

  async function showOlder() {
    setState("loading");
    try {
      const response = await fetch(`/api/plays?before=${all.at(-1).first_at}&limit=40`);
      if (!response.ok) throw new Error();
      const { plays: next } = await response.json();
      setOlder((current) => [...current, ...next]);
      setState(next.length < 40 ? "end" : "more");
    } catch {
      setState("failed");
    }
  }

  const days = [];
  for (const play of all) {
    const name = dayName(play.first_at, now);
    if (days.at(-1)?.name !== name) days.push({ name, plays: [] });
    days.at(-1).plays.push(play);
  }

  return (
    <section className="history">
      <h2>Played</h2>
      {!all.length && <p className="fine">Songs show up here as they are recognized.</p>}
      {days.map((day) => (
        <div key={day.name}>
          <h3>{day.name}</h3>
          <ul>{day.plays.map((play) => <Play key={play.first_at} play={play} />)}</ul>
        </div>
      ))}
      {plays.length >= 40 && state !== "end" && (
        <button type="button" onClick={showOlder} disabled={state === "loading"}>
          {state === "failed" ? "That didn't load. Try again" : "Show older"}
        </button>
      )}
    </section>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [failedSince, setFailedSince] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/activity", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`status ${response.status}`);
      setData(await response.json());
      setFailedSince(null);
    } catch {
      setFailedSince((since) => since ?? Date.now());
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => document.hidden || refresh(), POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refresh]);

  if (!data) {
    return <main className="loading">{failedSince ? "Can't reach Vinyl Buddy. Trying again…" : "Loading…"}</main>;
  }

  const { now, status, clips, plays } = data;
  // Right after a restart the server knows the song only from the history
  const song = status.code === "playing" && data.now_playing.state !== "playing"
    ? { ...plays[0], state: "playing" }
    : data.now_playing;
  const words = describe(status, now);
  const unknown = status.code === "unknown";
  const playing = song.state === "playing" && song.source !== "unknown" && !unknown;
  const next = song.record_context?.expected_next_track?.title;
  const lastSong = plays.find((play) => !play.unknown);

  return (
    <>
      {playing && song.image_url && <div className="glow" style={{ backgroundImage: `url("${song.image_url}")` }} aria-hidden="true" />}
      <main>
        <div className="now">
          <header>
            <span className="name">Vinyl Buddy</span>
            <span className={`pill ${words.tone}`}>{words.short}</span>
          </header>
          {failedSince && <p className="banner" role="alert">Lost the connection to Vinyl Buddy. This is from {ago(Date.now() - now)}.</p>}

          <Sleeve art={playing ? song.image_url : null} spinning={playing || unknown || status.code === "searching"} unknown={unknown} />
          <div className="title">
            {playing ? (
              <>
                <h1>{song.title}</h1>
                <p className="artist">{song.artist}</p>
                {song.album && song.album !== song.title && (
                  <p className="album">{song.album}{song.album_year ? ` (${song.album_year})` : ""}</p>
                )}
                {next && <p className="album">Next: {next}</p>}
              </>
            ) : (
              <>
                <h1>{unknown ? "Unknown record" : status.code === "searching" ? "Listening…" : "Ready for the next side"}</h1>
                {lastSong && <p className="album">Last match: {lastSong.title}, {lastSong.artist} at {clock(lastSong.last_at)}</p>}
              </>
            )}
          </div>
          <div className={`why ${words.tone}`} role="status">
            <p>{words.text}</p>
            {words.hint && <p className="fine">{words.hint}</p>}
          </div>
          {data.can_pick && <RecordPicker status={status} picks={data.picks} discogs={data.discogs} onChange={refresh} />}
          <Level status={status} />
        </div>
        <div className="past">
          <LastHour clips={clips} now={now} />
          <History plays={plays} now={now} />
        </div>
      </main>
    </>
  );
}
