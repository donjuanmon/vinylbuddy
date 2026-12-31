import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import axios from "axios";

const DISCOGS_USER_AGENT = "VinylBuddy/1.0 +https://github.com/donjuanmon/vinylbuddy";
const DISCOGS_PICTURES = "i.discogs.com";
const COVER_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_COVER_BYTES = 5 * 1024 * 1024;
export const COVER_PATH = "/api/covers/";
const OWN_COVER = /^\/api\/covers\/[0-9a-f]{40}\.(jpg|png|webp)$/;

function hostOf(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.hostname : null;
  } catch {
    return null;
  }
}

// Home Assistant, the display and this server load these addresses, so nothing else is accepted
export function isCoverUrl(value) {
  const host = hostOf(value);
  return Boolean(host) && (host.endsWith(".mzstatic.com") || host === DISCOGS_PICTURES);
}

export function toAlbum(item) {
  if (!item.collectionName || !item.artistName) return null;
  const cover = item.artworkUrl100?.replace("100x100", "400x400");
  return {
    title: item.collectionName,
    artist: item.artistName,
    year: item.releaseDate ? item.releaseDate.slice(0, 4) : null,
    image_url: isCoverUrl(cover) ? cover : null,
  };
}

/** Discogs names a release "Artist - Title", and numbers artists that share a name: "Nirvana (2)". */
export function toDiscogsAlbum(item) {
  const [artist, ...rest] = String(item.title || "").split(" - ");
  const title = rest.join(" - ").trim();
  if (!title) return null;
  return {
    title,
    artist: artist.replace(/\*$/, "").replace(/ \(\d+\)$/, "").trim(),
    year: /^\d{4}$/.test(item.year || "") ? item.year : null,
    image_url: isCoverUrl(item.cover_image) ? item.cover_image : null,
  };
}

const words = (value) => value.toLowerCase().normalize("NFKD").match(/[\p{L}\p{N}]+/gu) || [];
const keyOf = (album) => words(`${album.artist} ${album.title}`).join(" ");

/** One list without duplicates, with the albums that have the most of the searched words first. */
export function mergeAlbums(term, ...lists) {
  const wanted = words(term);
  const score = (album) => {
    const has = new Set(words(`${album.artist} ${album.title}`));
    return wanted.filter((word) => has.has(word)).length;
  };
  const albums = new Map();
  for (const album of lists.flat()) {
    const key = keyOf(album);
    if (!albums.has(key) || (!albums.get(key).image_url && album.image_url)) albums.set(key, album);
  }
  return [...albums.values()].sort((a, b) => score(b) - score(a)).slice(0, 15);
}

async function searchITunes(term) {
  const response = await axios.get("https://itunes.apple.com/search", {
    params: { term, entity: "album", limit: 12 },
    timeout: 8000,
  });
  return (response.data.results || []).map(toAlbum).filter(Boolean);
}

async function searchDiscogs(term, token) {
  const response = await axios.get("https://api.discogs.com/database/search", {
    params: { q: term, type: "release", format: "Vinyl", per_page: 25 },
    headers: { Authorization: `Discogs token=${token}`, "User-Agent": DISCOGS_USER_AGENT },
    timeout: 8000,
  });
  return (response.data.results || []).map(toDiscogsAlbum).filter(Boolean);
}

/** Searches both, and only fails when neither answers. */
export async function searchAlbums(term, { discogsToken = "", logger = console } = {}) {
  const searches = [searchITunes(term)];
  if (discogsToken) searches.push(searchDiscogs(term, discogsToken));
  const answers = await Promise.allSettled(searches);
  for (const { reason } of answers) {
    if (reason) logger.warn(`An album search failed: ${reason.message}`);
  }
  const found = answers.filter((answer) => answer.status === "fulfilled").map((answer) => answer.value);
  if (!found.length) throw new Error("no album search answered");
  return mergeAlbums(term, ...found);
}

/** Checks a record sent by the page. Returns null when it isn't usable. */
export function readRecord(body) {
  const text = (value) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
  const [title, artist] = [text(body?.title), text(body?.artist)];
  if (!title || !artist) return null;
  const cover = body.image_url;
  return {
    title,
    artist,
    year: /^\d{4}$/.test(body.year || "") ? body.year : null,
    image_url: isCoverUrl(cover) || OWN_COVER.test(cover || "") ? cover : null,
  };
}

/** Keeps a copy of a Discogs cover, because its picture server isn't made for displays. */
export async function keepCover(record, folder, logger = console) {
  if (hostOf(record.image_url) !== DISCOGS_PICTURES) return record;
  try {
    const response = await axios.get(record.image_url, {
      responseType: "arraybuffer",
      headers: { "User-Agent": DISCOGS_USER_AGENT },
      maxContentLength: MAX_COVER_BYTES,
      maxRedirects: 0,
      timeout: 10000,
    });
    const extension = COVER_TYPES[String(response.headers["content-type"]).split(";")[0]];
    if (!extension) throw new Error("not a picture");
    const name = `${createHash("sha1").update(record.image_url).digest("hex")}.${extension}`;
    await fs.promises.mkdir(folder, { recursive: true });
    await fs.promises.writeFile(path.join(folder, name), response.data);
    return { ...record, image_url: COVER_PATH + name };
  } catch (error) {
    logger.warn(`Could not keep the cover: ${error.message}`);
    return { ...record, image_url: null }; // shows the spinning record
  }
}

/** The file and type for a cover's name, or null when it isn't one of ours. */
export function coverFile(name, folder) {
  if (!OWN_COVER.test(COVER_PATH + name)) return null;
  const extension = name.split(".")[1];
  const type = Object.keys(COVER_TYPES).find((key) => COVER_TYPES[key] === extension);
  return { file: path.join(folder, name), type };
}
