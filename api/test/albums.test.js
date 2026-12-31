import assert from "node:assert/strict";
import { test } from "node:test";
import { isCoverUrl, readRecord, toAlbum } from "../src/albums.js";

const COVER = "https://is1-ssl.mzstatic.com/image/x.jpg/400x400bb.jpg";

test("an iTunes album becomes a record with a cover that fits the display", () => {
  assert.deepEqual(
    toAlbum({ collectionName: "The Silver Cord", artistName: "King Gizzard", releaseDate: "2023-10-27T07:00:00Z", artworkUrl100: COVER.replace("400x400", "100x100") }),
    { title: "The Silver Cord", artist: "King Gizzard", year: "2023", image_url: COVER },
  );
  assert.equal(toAlbum({ artistName: "x" }), null);
});

test("covers only come from Apple's picture server", () => {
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
