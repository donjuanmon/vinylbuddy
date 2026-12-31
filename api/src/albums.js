import axios from "axios";

// Apple's picture server. Home Assistant and the display load this address, so nothing else is accepted.
export function isCoverUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".mzstatic.com");
  } catch {
    return false;
  }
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

export async function searchAlbums(term) {
  const response = await axios.get("https://itunes.apple.com/search", {
    params: { term, entity: "album", limit: 12 },
    timeout: 8000,
  });
  return (response.data.results || []).map(toAlbum).filter(Boolean);
}

/** Checks a record sent by the page. Returns null when it isn't usable. */
export function readRecord(body) {
  const text = (value) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
  const [title, artist] = [text(body?.title), text(body?.artist)];
  if (!title || !artist) return null;
  return {
    title,
    artist,
    year: /^\d{4}$/.test(body.year || "") ? body.year : null,
    image_url: isCoverUrl(body.image_url) ? body.image_url : null,
  };
}
