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
