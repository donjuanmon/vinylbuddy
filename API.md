# Vinyl Buddy API

Vinyl Buddy exposes a small HTTP API for health checks and now-playing consumers such as Home Assistant dashboards.

## `GET /api/health`

Use this endpoint for liveness checks and first-time integration validation.

Example response:

```json
{
  "ok": true,
  "service": "vinylbuddy",
  "now_playing_reset_after_ms": 900000,
  "auth_required_for_writes": false
}
```

## `GET /api/now_playing`

Returns the latest recognized track in a Home Assistant-friendly shape.

Example `playing` response:

```json
{
  "state": "playing",
  "title": "So What",
  "artist": "Miles Davis",
  "album": "Kind of Blue",
  "album_year": "1959",
  "duration": 545,
  "image_url": "https://coverartarchive.org/release/.../front",
  "source": "shazam",
  "updated_at": "2026-03-22T18:00:00Z",
  "record_context": {
    "state": "confirmed",
    "display_state": "confirmed",
    "confidence": 96,
    "release_group_title": "Kind of Blue",
    "release_title": "Kind of Blue",
    "expected_next_track": {
      "number": 2,
      "title": "Freddie Freeloader"
    }
  }
}
```

Example `idle` response:

```json
{
  "state": "idle",
  "title": null,
  "artist": null,
  "album": null,
  "album_year": null,
  "duration": null,
  "image_url": null,
  "source": null,
  "updated_at": "2026-03-22T18:10:00Z",
  "record_context": {
    "state": "unlocked",
    "display_state": null,
    "confidence": 0,
    "release_group_title": null,
    "release_title": null,
    "expected_next_track": null
  }
}
```

Notes:

- `state` is `playing` after a successful identification and falls back to `idle` after `NOW_PLAYING_RESET_AFTER_MS`.
- `updated_at` is the timestamp of the last state change.
- `duration` is returned in whole seconds when known.
- `record_context` is additive and is safe for existing consumers to ignore.
- `record_context.state` uses `unlocked`, `candidate`, and `confirmed`.
- `record_context.display_state` is intended for the UI and currently returns `likely` or `confirmed` when a record candidate exists.
- `record_context.expected_next_track` is present when Vinyl Buddy has enough album-context data to anticipate what is likely next.

## `POST /api/clear_now_playing`

Clears the in-memory now-playing state and returns the resulting idle payload.

Example response:

```json
{
  "state": "idle",
  "title": null,
  "artist": null,
  "album": null,
  "album_year": null,
  "duration": null,
  "image_url": null,
  "source": null,
  "updated_at": "2026-03-22T18:15:00Z",
  "record_context": {
    "state": "unlocked",
    "display_state": null,
    "confidence": 0,
    "release_group_title": null,
    "release_title": null,
    "expected_next_track": null
  }
}
```

## Authentication

If `VINYLBUDDY_SHARED_TOKEN` is configured, write and recognition endpoints require one of these headers:

```http
Authorization: Bearer your-token
```

or

```http
X-VinylBuddy-Token: your-token
```

Read-only endpoints such as `GET /api/health` and `GET /api/now_playing` remain available without authentication so dashboards and Home Assistant can poll them.

## Environment Variables

- `PORT`: HTTP port for the API server. Defaults to `3000`.
- `MAX_UPLOAD_MB`: Maximum upload size for recognition endpoints. Defaults to `25`.
- `NOW_PLAYING_RESET_AFTER_MS`: How long now-playing data remains in the `playing` state before resetting to `idle`. Defaults to `900000`.
- `UPLOADS_DIR`: Temporary upload and processing directory. Defaults to `api/src/uploads` in local runs and can be set to `/app/uploads` in containers.
- `VINYLBUDDY_SHARED_TOKEN`: Optional shared token for write and recognition endpoints.

## `GET /api/activity`

Everything the web page shows: `status` (see below), `now_playing`, the `clips` of the last hour and the 40 latest `plays`. Times are Unix milliseconds.

`status.code` is one of:

- `playing`: the last clip matched
- `searching`: music, but the last one to three clips had no match
- `unknown`: music that Shazam doesn't recognize, with `tries` and `since`
- `same_record`: ten or more misses after a match, but no silence long enough to change the record
- `picked`: music, and somebody picked the record on the page
- `quiet`: a short silence, `stopped`: about two minutes of it
- `capture_error`: the listener can't record, `lookup_error`: Shazam can't be reached
- `offline`: no clip for three minutes, `waiting`: no clip ever

## `GET /api/plays?before=<ms>&limit=<1-200>`

Older plays, newest first. A stretch that wasn't recognized has `unknown: true` and `tries`.

## `POST /api/listener_report`

For clips that the listener doesn't upload. JSON: `outcome` (`quiet` or `capture_error`), and optionally `level`, `threshold` and `error`. Uploads carry the same numbers in the headers `x-vinylbuddy-level` and `x-vinylbuddy-threshold`. Needs the shared token when one is set.

## Records picked by hand

- `GET /api/albums?q=<text>`: album search (iTunes, and vinyl on Discogs when `DISCOGS_TOKEN` is set)
- `POST /api/record`: JSON with `title`, `artist` and optionally `year` and `image_url` (a picture from Apple's or Discogs' server; Discogs covers are copied to `covers` in `DATA_DIR`). Answers 409 when no record is playing. The pick lasts until the record stops or something else plays.
- `DELETE /api/record`: takes the pick back

With a pick, `/api/now_playing` has the source `manual`. An unrecognized record without a pick has the source `unknown`, the title `Unknown record` and the picture of a spinning record.

On a record that matched before, or an unknown one, another artist has to match twice within six minutes. A single one is ignored and has the outcome `doubtful` in `clips`.

A record that matched before stays in `/api/now_playing` until it stops or is changed; after ten misses the title is the album and the source `same_record`.

The history is saved in `history.json` in `DATA_DIR` (default `/app/uploads` in the image).
