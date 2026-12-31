import React, { useState } from "react";
import Cover from "./Cover";

async function send(url, options) {
  const response = await fetch(url, options);
  if (response.ok) return response.json();
  if (response.status === 401) throw new Error("This server needs a token for changes, so records can't be picked here.");
  if (response.status === 409) throw new Error("The record has stopped. Pick it again when it plays.");
  if (response.status === 429) throw new Error("Too many searches. Try again in a minute.");
  throw new Error("That didn't work. Try again.");
}

function Records({ records, onPick, busy }) {
  return (
    <ul className="records">
      {records.map((record) => (
        <li key={`${record.artist}|${record.title}|${record.year}`}>
          <button type="button" className="record" disabled={busy} onClick={() => onPick(record)}>
            <Cover src={record.image_url} />
            <span className="play-text">
              <strong>{record.title}</strong>
              <span>{record.artist}{record.year ? ` · ${record.year}` : ""}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function RecordPicker({ status, picks, discogs, onChange }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const picked = status.code === "picked";

  async function run(action) {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(error instanceof TypeError ? "Can't reach Vinyl Buddy. Try again." : error.message);
    } finally {
      setBusy(false);
    }
  }

  const search = (event) => {
    event.preventDefault();
    if (!term.trim()) return;
    document.activeElement?.blur(); // puts the phone's keyboard away
    run(async () => setFound((await send(`/api/albums?q=${encodeURIComponent(term)}`)).albums));
  };
  const pick = (record) => run(async () => {
    await send("/api/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(record),
    });
    await onChange();
    setOpen(false);
    setFound(null);
    setTerm("");
  });
  const takeBack = () => run(async () => {
    await send("/api/record", { method: "DELETE" });
    await onChange();
  });

  if (!open) {
    return (
      <div className="picker-buttons">
        <button type="button" className={status.code === "unknown" ? "primary" : ""} onClick={() => setOpen(true)}>
          {picked ? "Change record" : status.code === "playing" ? "Wrong record?" : "What's this record?"}
        </button>
        {picked && <button type="button" disabled={busy} onClick={takeBack}>Remove my pick</button>}
        {problem && <p className="fine" role="alert">{problem}</p>}
      </div>
    );
  }

  return (
    <section className="picker" aria-label="Pick the record">
      <form onSubmit={search} role="search">
        <label htmlFor="album-search">Album or artist</label>
        <div className="search-row">
          <input
            id="album-search" type="search" enterKeyHint="search" autoComplete="off"
            value={term} onChange={(event) => setTerm(event.target.value)}
          />
          <button type="submit" disabled={busy}>Search</button>
        </div>
      </form>
      {problem && <p role="alert">{problem}</p>}
      {found && (found.length
        ? <Records records={found} onPick={pick} busy={busy} />
        : <p className="fine">No albums found. Try fewer words{discogs ? "" : ", or set DISCOGS_TOKEN on the server to search Discogs too"}.</p>)}
      {found?.length > 0 && <p className="fine">From Apple Music{discogs ? " and Discogs" : ""}. Not there? Try only the band or the title.</p>}
      {!found && picks.length > 0 && (
        <div>
          <h3>Picked before</h3>
          <Records records={picks.slice(0, 8)} onPick={pick} busy={busy} />
        </div>
      )}
      <button type="button" onClick={() => setOpen(false)}>Close</button>
    </section>
  );
}
