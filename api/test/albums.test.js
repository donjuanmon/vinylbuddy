import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import { coverFile, isCoverUrl, keepCover, mergeAlbums, readRecord, searchAlbums, toAlbum, toDiscogsAlbum } from "../src/albums.js";

const COVER = "https://is1-ssl.mzstatic.com/image/x.jpg/400x400bb.jpg";

test("an iTunes album becomes a record with a cover that fits the display", () => {
  assert.deepEqual(
    toAlbum({ collectionName: "The Silver Cord", artistName: "King Gizzard", releaseDate: "2023-10-27T07:00:00Z", artworkUrl100: COVER.replace("400x400", "100x100") }),
    { title: "The Silver Cord", artist: "King Gizzard", year: "2023", image_url: COVER },
  );
  assert.equal(toAlbum({ artistName: "x" }), null);
});

test("covers only come from the picture servers of Apple and Discogs", () => {
  assert.equal(isCoverUrl(COVER), true);
  for (const url of ["http://a.mzstatic.com/x", "https://mzstatic.com.evil.example/x", "https://192.168.1.1/x", "", null]) {
    assert.equal(isCoverUrl(url), false);
  }
});

test("a record needs a title and an artist, and strange values are dropped", () => {
  assert.equal(readRecord({ title: "x" }), null);
  assert.equal(readRecord(undefined), null);
  assert.deepEqual(readRecord({ title: " A ", artist: "B", year: 5, image_url: "file:///etc/passwd" }), { title: "A", artist: "B", year: null, image_url: null });
});

const PANIC = { title: "Something To Do - Here Comes The Panic", year: "2025", cover_image: "https://i.discogs.com/x/panic.jpeg" };
const quiet = { warn() {} };

test("a Discogs release is split into artist and title", () => {
  assert.deepEqual(toDiscogsAlbum(PANIC), { title: "Here Comes The Panic", artist: "Something To Do", year: "2025", image_url: PANIC.cover_image });
  assert.equal(toDiscogsAlbum({ title: "Nirvana (2) - Songs - Live" }).artist, "Nirvana");
  assert.equal(toDiscogsAlbum({ title: "Nirvana (2) - Songs - Live" }).title, "Songs - Live");
  assert.equal(toDiscogsAlbum({ title: "Untitled" }), null);
});

test("the best match comes first, without duplicate pressings", () => {
  const other = { title: "Something Else", artist: "Panic Band", image_url: null };
  const panic = { ...toDiscogsAlbum(PANIC), image_url: null };
  const merged = mergeAlbums("something to do here comes the panic", [other], [panic, toDiscogsAlbum(PANIC)]);
  assert.deepEqual(merged, [toDiscogsAlbum(PANIC), other]);
});

test("Discogs is only asked with a token, and one failing search isn't fatal", async (t) => {
  const asked = [];
  t.mock.method(axios, "get", async (url, options) => {
    asked.push([new URL(url).hostname, options.headers?.Authorization]);
    if (url.includes("itunes")) throw new Error("down");
    return { data: { results: [PANIC] } };
  });
  await assert.rejects(searchAlbums("panic", { logger: quiet }));
  const albums = await searchAlbums("panic", { discogsToken: "t", logger: quiet });
  assert.equal(albums[0].artist, "Something To Do");
  assert.deepEqual(asked.at(-1), ["api.discogs.com", "Discogs token=t"]);
  assert.equal(asked.length, 3);
});

test("a Discogs cover is kept here, and picked again without a download", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "covers-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const get = t.mock.method(axios, "get", async () => ({ data: Buffer.from("jpg"), headers: { "content-type": "image/jpeg" } }));
  const kept = await keepCover(toDiscogsAlbum(PANIC), folder, quiet);
  const cover = coverFile(kept.image_url.split("/").at(-1), folder);
  assert.equal(cover.type, "image/jpeg");
  assert.equal(fs.readFileSync(cover.file, "utf8"), "jpg");
  assert.deepEqual(await keepCover(readRecord(kept), folder, quiet), kept);
  assert.equal(get.mock.callCount(), 1);
  get.mock.mockImplementation(async () => ({ data: "x", headers: { "content-type": "text/html" } }));
  assert.equal((await keepCover(toDiscogsAlbum(PANIC), folder, quiet)).image_url, null);
  for (const name of ["../history.json", "a.jpg", `${"0".repeat(40)}.html`]) assert.equal(coverFile(name, folder), null);
});
