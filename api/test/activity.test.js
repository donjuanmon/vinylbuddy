import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Activity, outcomeOf, trackOf } from "../src/activity.js";

const SADIE = { title: "Sexy Sadie", artist: "The Beatles", album: "The Beatles", image_url: null };
const BLUES = { ...SADIE, title: "Yer Blues" };
const quietLogger = { warn() {} };

function listen(options = {}) {
  const clock = { now: 1_000_000 };
  const activity = new Activity({ now: () => clock.now, logger: quietLogger, ...options });
  const feed = (outcome, times = 1, extra = {}) => {
    for (let i = 0; i < times; i += 1) {
      clock.now += 30_000;
      activity.add({ outcome, ...extra });
    }
  };
  return { activity, clock, feed };
}

test("a record that Shazam doesn't know is one unknown stretch, with the number of tries", () => {
  const { activity, feed } = listen();
  feed("match", 2, { track: SADIE });
  feed("quiet", 2);
  feed("miss", 3);
  assert.equal(activity.status().code, "searching");
  assert.equal(activity.plays.length, 1, "a few misses between songs are normal");
  feed("miss", 32);
  const status = activity.status();
  assert.deepEqual([status.code, status.tries], ["unknown", 35]);
  assert.equal(activity.plays.length, 2);
  assert.deepEqual([activity.plays[1].tries, activity.plays[1].first_at], [35, status.since]);
});

test("the second side is a new unknown stretch", () => {
  const { activity, feed } = listen();
  feed("miss", 5);
  feed("quiet", 4);
  assert.equal(activity.status().code, "stopped");
  feed("miss", 6);
  assert.deepEqual(activity.plays.map((play) => play.tries), [5, 6]);
});

test("a song is one play while it keeps matching, and a new one when it comes back later", () => {
  const { activity, clock, feed } = listen();
  feed("match", 3, { track: SADIE });
  feed("miss", 1);
  feed("match", 1, { track: { ...SADIE, image_url: "https://covers.example/a.jpg" } });
  assert.equal(activity.plays.length, 1);
  assert.equal(activity.plays[0].image_url, "https://covers.example/a.jpg");
  feed("match", 1, { track: BLUES });
  clock.now += 3_600_000;
  feed("match", 1, { track: BLUES });
  assert.deepEqual(activity.recentPlays(9).map((play) => play.title), ["Yer Blues", "Yer Blues", "Sexy Sadie"]);
});

test("the status tells quiet, errors and a missing listener apart", () => {
  const { activity, clock, feed } = listen();
  assert.equal(activity.status().code, "waiting");
  feed("quiet", 1, { level: 65, threshold: 150 });
  assert.deepEqual([activity.status().code, activity.status().level, activity.status().threshold], ["quiet", 65, 150]);
  feed("capture_error", 1, { error: "No such device" });
  assert.deepEqual([activity.status().code, activity.status().error], ["capture_error", "No such device"]);
  feed("lookup_error", 1, { error: "timeout" });
  assert.equal(activity.status().code, "lookup_error");
  clock.now += 200_000;
  assert.equal(activity.status().code, "offline");
});

test("recognition results become outcomes", () => {
  assert.equal(outcomeOf({ success: false, error: "No matches found with Shazam" }), "miss");
  assert.equal(outcomeOf({ success: false, error: "Shazam recognition failed: 429" }), "lookup_error");
  const result = { success: true, recording: { title: "So What" }, release: { title: "Kind of Blue", artist: "Miles Davis" } };
  assert.equal(outcomeOf(result), "match");
  assert.deepEqual(trackOf(result), { title: "So What", artist: "Miles Davis", album: "Kind of Blue", image_url: null });
});

test("the history survives a restart, and a broken file is kept aside", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "vinylbuddy-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = path.join(folder, "new", "history.json");
  const { activity, feed } = listen({ file });
  feed("match", 1, { track: SADIE });
  await activity.save();
  assert.equal(listen({ file }).activity.plays[0].title, "Sexy Sadie");
  fs.writeFileSync(file, "{oops");
  assert.equal(listen({ file }).activity.plays.length, 0);
  assert.equal(fs.readFileSync(`${file}.broken`, "utf8"), "{oops");
});

const CORD = { title: "The Silver Cord", artist: "King Gizzard & The Lizard Wizard", year: "2023", image_url: "https://a.mzstatic.com/c.jpg" };

test("misses after a match are the same record until there is time to change it", () => {
  const { activity, feed } = listen();
  feed("match", 1, { track: SADIE });
  feed("miss", 9);
  assert.equal(activity.status().code, "searching");
  feed("quiet", 1);
  feed("miss", 40);
  assert.equal(activity.status().code, "same_record");
  assert.equal(activity.currentSong().title, "Sexy Sadie");
  assert.equal(activity.plays.length, 1);
  feed("quiet", 2);
  feed("miss", 4);
  assert.equal(activity.status().code, "unknown");
  assert.equal(activity.currentSong(), null);
});

test("a single match by another artist on the same record is ignored", () => {
  const { activity, feed } = listen();
  const cord = { title: "The Silver Cord", artist: "King Gizzard & The Lizard Wizard" };
  feed("match", 4, { track: cord });
  feed("miss", 15);
  feed("match", 1, { track: { title: "Take Me Away", artist: "OSPHOR" } });
  feed("miss", 9);
  feed("match", 1, { track: { title: "Pursuit", artist: "Halishan" } });
  feed("miss", 3);
  assert.deepEqual(activity.plays.map((play) => play.title), ["The Silver Cord"]);
  assert.equal(activity.currentSong().title, "The Silver Cord");
  assert.deepEqual([activity.status().code, activity.status().tries], ["same_record", 29]);
});

test("a second match confirms another artist, for example on a compilation", () => {
  const { activity, feed } = listen();
  feed("match", 2, { track: SADIE });
  feed("match", 1, { track: { title: "So What", artist: "Miles Davis" } });
  assert.equal(activity.currentSong().title, "Sexy Sadie");
  feed("match", 1, { track: { title: "So What", artist: "Miles Davis" } });
  assert.equal(activity.currentSong().title, "So What");
  assert.equal(activity.clips.filter((clip) => clip.outcome === "match").length, 4);
});

test("after a change of record, the first match counts right away", () => {
  const { activity, feed } = listen();
  feed("match", 2, { track: SADIE });
  feed("quiet", 2);
  feed("match", 1, { track: { title: "So What", artist: "Miles Davis" } });
  assert.equal(activity.currentSong().title, "So What");
});

test("a match from yesterday says nothing about today's record", () => {
  const { activity, clock, feed } = listen();
  feed("match", 1, { track: SADIE });
  clock.now += 86_400_000;
  feed("miss", 4);
  assert.equal(activity.status().code, "unknown");
});

test("a picked record names the unknown stretch and stays until it stops", () => {
  const { activity, feed } = listen();
  feed("miss", 6);
  activity.pick(CORD);
  feed("miss", 20);
  feed("quiet", 3);
  feed("miss", 5);
  assert.equal(activity.status().code, "picked");
  assert.equal(activity.plays.length, 1);
  assert.deepEqual([activity.plays[0].title, activity.plays[0].picked], ["The Silver Cord", true]);
  feed("quiet", 4);
  assert.equal(activity.picked, null);
  feed("miss", 4);
  assert.equal(activity.status().code, "unknown");
  assert.equal(activity.plays.length, 2);
  assert.deepEqual(activity.picks, [CORD], "remembered for next time");
});

test("another artist ends the pick after a quiet moment, or after three matches", () => {
  const { activity, feed } = listen();
  feed("miss", 4);
  activity.pick(CORD);
  feed("match", 5, { track: { title: "Theia", artist: "King Gizzard & the Lizard Wizard" } });
  feed("match", 2, { track: SADIE });
  assert.ok(activity.picked, "two strange matches can be mistakes");
  feed("match", 1, { track: SADIE });
  assert.equal(activity.picked, null);
  assert.equal(activity.plays.at(-1).title, "Sexy Sadie");
  activity.pick(CORD);
  feed("quiet", 2);
  feed("match", 1, { track: BLUES });
  assert.equal(activity.picked, null);
});

test("a wrong pick can be taken back or changed", () => {
  const { activity, feed } = listen();
  feed("miss", 6);
  activity.pick({ ...CORD, title: "Butterfly 3000" });
  activity.pick(CORD);
  assert.deepEqual(activity.plays.map((play) => play.title), ["The Silver Cord"]);
  activity.unpick();
  assert.deepEqual([activity.plays[0].unknown, activity.plays[0].tries], [true, 6]);
  assert.deepEqual(activity.picks.map((pick) => pick.title), ["Butterfly 3000"]);
});

test("a restart shows the last song again, but not after the record stopped", () => {
  const { activity, feed } = listen();
  assert.equal(activity.currentSong(), null);
  feed("match", 1, { track: SADIE });
  feed("miss", 2);
  assert.equal(activity.currentSong().title, "Sexy Sadie");
  feed("quiet", 4);
  assert.equal(activity.currentSong(), null);
});

test("nothing can be picked when no record plays", () => {
  const { activity, feed } = listen();
  assert.equal(activity.canPick(), false);
  feed("miss", 1);
  assert.equal(activity.canPick(), true);
  feed("quiet", 4);
  assert.equal(activity.canPick(), false);
});

test("a stray match doesn't name an unknown record, but two do", () => {
  const { activity, feed } = listen();
  feed("miss", 8);
  feed("match", 1, { track: BLUES });
  assert.equal(activity.status().code, "unknown");
  feed("miss", 2);
  feed("match", 1, { track: SADIE });
  assert.equal(activity.status().code, "playing");
  assert.equal(activity.currentSong().title, "Sexy Sadie");
});
