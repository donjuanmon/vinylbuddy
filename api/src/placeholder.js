import { fileURLToPath } from "node:url";

export const PLACEHOLDER_PATH = "/api/spinning-record.webp";
export const PLACEHOLDER_FILE = fileURLToPath(new URL("./spinning-record.webp", import.meta.url));

// Songs without cover art get a picture of a spinning record. Home Assistant clears the display
// when there is no picture, as if the music had stopped. The address is the one the client used,
// because each client reaches this server by another name.
// Covers that this server keeps get a full address in the same way.
export function withPlaceholder(nowPlaying, headers) {
  const picture = nowPlaying.image_url || PLACEHOLDER_PATH;
  if (nowPlaying.state !== "playing" || !picture.startsWith("/") || !headers.host) {
    return nowPlaying;
  }
  const scheme = (headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  return { ...nowPlaying, image_url: `${scheme}://${headers.host}${picture}` };
}
