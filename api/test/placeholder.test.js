import assert from "node:assert/strict";
import { test } from "node:test";
import { withPlaceholder } from "../src/placeholder.js";

const headers = { host: "records.example", "x-forwarded-proto": "https" };

test("a song without cover art gets the spinning record, at the address the client uses", () => {
  const song = { state: "playing", title: "Jingle Bells", image_url: null };
  assert.equal(withPlaceholder(song, headers).image_url, "https://records.example/api/spinning-record.webp");
  assert.equal(withPlaceholder(song, { host: "vinylbuddy:3000" }).image_url, "http://vinylbuddy:3000/api/spinning-record.webp");
  assert.equal(song.image_url, null, "the state itself doesn't change");
});

test("a cover kept by this server gets a full address", () => {
  const song = { state: "playing", image_url: "/api/covers/a.jpg" };
  assert.equal(withPlaceholder(song, headers).image_url, "https://records.example/api/covers/a.jpg");
});

test("a real cover stays, and nothing is added while no record plays", () => {
  const song = { state: "playing", image_url: "https://covers.example/a.jpg" };
  assert.equal(withPlaceholder(song, headers), song);
  const idle = { state: "idle", image_url: null };
  assert.equal(withPlaceholder(idle, headers), idle);
});
