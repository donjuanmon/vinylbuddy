import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import axios from "axios";
import { findFallbackCoverArt, findITunesCoverArt } from "../src/recognition-service.js";

const logger = { warn() {} };
const recording = { title: "Jingle Bells", artist: "Sammy Davis Jr." };
const matching = { title: "Jingle Bells", "artist-credit": [{ name: "Sammy Davis Jr." }] };
const cover = (id) => ({
  data: { images: [{ front: true, thumbnails: { 500: `http://coverartarchive.org/${id}-500.jpg` } }] },
});

afterEach(() => mock.restoreAll());

test("uses the first release that has a front cover, over https", async () => {
  const get = mock.method(axios, "get", async (url) => {
    if (url.endsWith("/none")) throw Object.assign(new Error("no art"), { response: { status: 404 } });
    return cover("a");
  });
  const args = {
    recording,
    musicBrainzRecording: matching,
    releaseCandidates: [{ release_id: "none" }, { release_id: "a" }],
    logger,
  };
  assert.equal(await findFallbackCoverArt(args), "https://coverartarchive.org/a-500.jpg");
  await findFallbackCoverArt(args);
  assert.equal(get.mock.callCount(), 2, "both answers are remembered");
});

for (const [name, other] of [
  ["title", { ...matching, title: "Silent Night" }],
  ["artist", { ...matching, "artist-credit": [{ name: "Bobby Helms" }] }],
  ["artist (missing)", { title: "Jingle Bells" }],
]) {
  test(`ignores a recording with another ${name}`, async () => {
    const get = mock.method(axios, "get", async () => cover("b"));
    const url = await findFallbackCoverArt({
      recording, musicBrainzRecording: other, releaseCandidates: [{ release_id: "b" }], logger,
    });
    assert.equal(url, null);
    assert.equal(get.mock.callCount(), 0);
  });
}

test("a network error isn't remembered as having no cover", async () => {
  const args = { recording, musicBrainzRecording: matching, releaseCandidates: [{ release_id: "c" }], logger };
  mock.method(axios, "get", async () => { throw new Error("timeout"); });
  assert.equal(await findFallbackCoverArt(args), null);
  mock.restoreAll();
  mock.method(axios, "get", async () => cover("c"));
  assert.equal(await findFallbackCoverArt(args), "https://coverartarchive.org/c-500.jpg");
});

const song = (artistName, trackName, collectionName) => ({
  artistName, trackName, collectionName, artworkUrl100: `https://a.mzstatic.com/${collectionName}/100x100bb.jpg`,
});
const itunes = async (recording, results, album) => {
  mock.method(axios, "get", async () => ({ data: { results } }));
  return findITunesCoverArt({ recording, album, logger });
};

test("iTunes: ignores punctuation, and prefers the album Shazam named", async () => {
  const url = await itunes(
    { title: "Jingle Bells", artist: "Sammy Davis & Jr." },
    [song("Sammy Davis, Jr.", "Jingle Bells", "one"), song("Sammy Davis, Jr.", "Jingle Bells", "two")],
    "Two",
  );
  assert.equal(url, "https://a.mzstatic.com/two/400x400bb.jpg");
});

test("iTunes: accepts the first song of a medley", async () => {
  const heard = { title: "O Come, All Ye Faithful-The First Noel", artist: "Danny Kaye" };
  assert.ok(await itunes(heard, [song("Danny Kaye", "O Come All Ye Faithful", "x")]));
});

test("iTunes: another artist or song isn't a match", async () => {
  const heard = { title: "The Lord's Prayer", artist: "Richard Tucker" };
  assert.equal(await itunes(heard, [
    song("Adam Richard Tucker", "The Lord's Prayer", "x"),
    song("Richard Tucker", "Ave Maria", "x"),
  ]), null);
});
