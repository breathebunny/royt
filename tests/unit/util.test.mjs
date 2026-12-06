import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
});
globalThis.DOMParser = dom.window.DOMParser;
globalThis.document = dom.window.document;

const require = createRequire(import.meta.url);
const util = require("../../royt/util.js");
globalThis.RoYT = { util };
require("../../royt/api.js");
const api = globalThis.RoYT.api;

const fixture = (name) => fs.readFileSync(path.join("tests/fixtures", name), "utf8");

test("getVideoId understands every common YouTube URL shape", () => {
  const cases = [
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=43s", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/dQw4w9WgXcQ?feature=share", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/@channel", null],
    ["https://www.youtube.com/watch?v=short", null],
    ["not a url", null],
    [null, null],
  ];
  for (const [input, expected] of cases) {
    assert.equal(util.getVideoId(input), expected, String(input));
  }
});

test("urlMatchesVideo rejects a different video", () => {
  assert.equal(util.urlMatchesVideo("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"), true);
  assert.equal(util.urlMatchesVideo("https://youtu.be/dQw4w9WgXcQ?t=2", "dQw4w9WgXcQ"), true);
  assert.equal(util.urlMatchesVideo("https://www.youtube.com/watch?v=AAAAAAAAAAA", "dQw4w9WgXcQ"), false);
  assert.equal(util.urlMatchesVideo("https://example.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"), false);
  assert.equal(util.urlMatchesVideo("", "dQw4w9WgXcQ"), false);
});

test("normalisePost validates and fills defaults", () => {
  const post = util.normalisePost(
    {
      id: "abc123",
      subreddit: "testsub",
      title: "Hello",
      author: "alice",
      score: 5,
      num_comments: 2,
      created_utc: 1700000000,
      permalink: "https://www.reddit.com/r/testsub/comments/abc123/hello/",
      url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    },
    "unit"
  );
  assert.equal(post.name, "t3_abc123");
  assert.equal(post.permalink, "/r/testsub/comments/abc123/hello/");
  assert.equal(post.domain, "");
  assert.equal(post.source, "unit");
  assert.equal(post.over_18, false);
  assert.throws(() => util.normalisePost({ id: "abc", subreddit: "" }, "unit"), /subreddit/);
  assert.throws(() => util.normalisePost({ id: "", subreddit: "testsub" }, "unit"), /id/);
});

test("normaliseComments handles nesting, more markers and invalid rows", () => {
  const json = JSON.parse(fixture("reddit-thread.json"));
  const result = util.normaliseComments(json[1].data.children, {
    postPermalink: "/r/testsub/comments/aaa111/a_test_thread/",
  });
  assert.equal(result.invalid, 1);
  assert.equal(result.total, 3);
  assert.equal(result.truncated, false);
  assert.equal(result.comments.length, 2);
  const first = result.comments[0];
  assert.equal(first.name, "t1_c1");
  assert.equal(first.replies.length, 2);
  assert.equal(first.replies[0].name, "t1_c2");
  assert.equal(first.replies[0].edited, 1704164900);
  assert.equal(first.replies[1].kind, "more");
  assert.equal(first.replies[1].count, 3);
  assert.equal(first.permalink, "/r/testsub/comments/aaa111/a_test_thread/c1/");
});

test("normaliseComments enforces the comment cap and reports truncation", () => {
  const children = [];
  for (let index = 0; index < 10; index += 1) {
    children.push({
      kind: "t1",
      data: {
        id: "c" + index,
        name: "t1_c" + index,
        parent_id: "t3_x",
        author: "a",
        body: "b",
        score: index,
        created_utc: 1700000000 + index,
      },
    });
  }
  const result = util.normaliseComments(children, { maxComments: 3 });
  assert.equal(result.total, 3);
  assert.equal(result.truncated, true);
});

test("sortComments supports top, new, old and controversial", () => {
  const nodes = [
    { kind: "t1", name: "t1_a", score: 1, created_utc: 30, replies: [] },
    { kind: "t1", name: "t1_b", score: 9, created_utc: 10, replies: [] },
    { kind: "t1", name: "t1_c", score: 5, created_utc: 20, replies: [] },
  ];
  assert.deepEqual(
    util.sortComments(nodes, "top").map((node) => node.name),
    ["t1_b", "t1_c", "t1_a"]
  );
  assert.deepEqual(
    util.sortComments(nodes, "new").map((node) => node.name),
    ["t1_a", "t1_c", "t1_b"]
  );
  assert.deepEqual(
    util.sortComments(nodes, "old").map((node) => node.name),
    ["t1_b", "t1_c", "t1_a"]
  );
  assert.deepEqual(
    util.sortComments(nodes, "controversial").map((node) => node.name),
    ["t1_a", "t1_c", "t1_b"]
  );
});

test("buildCommentTree keeps orphans visible", () => {
  const flat = [
    { kind: "t1", name: "t1_a", parent_id: "t3_post", score: 1, created_utc: 1, replies: [] },
    { kind: "t1", name: "t1_b", parent_id: "t1_a", score: 1, created_utc: 2, replies: [] },
    { kind: "t1", name: "t1_orphan", parent_id: "t1_missing", score: 1, created_utc: 3, replies: [] },
  ];
  const roots = util.buildCommentTree(flat, "t3_post");
  assert.equal(roots.length, 2);
  const a = roots.find((node) => node.name === "t1_a");
  assert.equal(a.replies[0].name, "t1_b");
  assert.ok(roots.some((node) => node.name === "t1_orphan"));
});

test("countRenderedComments ignores unloaded 'more' counts", () => {
  const nodes = [
    { kind: "t1", name: "t1_a", replies: [{ kind: "t1", name: "t1_b", replies: [] }] },
    { kind: "more", count: 25 },
  ];
  assert.equal(util.countRenderedComments(nodes), 2);
  assert.equal(util.countComments(nodes), 27);
});

test("parseRedditSearchHTML extracts only links to the requested video", () => {
  const parsed = util.parseRedditSearchHTML(fixture("reddit-search.html"), "dQw4w9WgXcQ");
  assert.equal(parsed.results.length, 2);
  assert.equal(parsed.skipped, 1);
  assert.equal(parsed.authRequired, false);
  const first = parsed.results[0];
  assert.equal(first.id, "aaa111");
  assert.equal(first.subreddit, "testsub");
  assert.equal(first.score, 1234);
  assert.equal(first.num_comments, 56);
  assert.equal(first.title, "A & test thread with 'quotes'");
  assert.equal(first.created_utc, Date.parse("2024-01-02T03:04:05Z") / 1000);
  assert.equal(first.domain, "youtube.com");
  assert.equal(parsed.results[1].domain, "youtu.be");
});

test("parseRedditSearchHTML detects the login wall", () => {
  const parsed = util.parseRedditSearchHTML(fixture("reddit-login.html"), "dQw4w9WgXcQ");
  assert.equal(parsed.results.length, 0);
  assert.equal(parsed.authRequired, true);
});

test("sanitizeHTML strips active content and keeps safe formatting", () => {
  const fragment = util.sanitizeHTML(
    '<p onclick="steal()">Hello <strong>world</strong><script>window.__x = 1;</script>' +
      '<a href="javascript:alert(1)">bad</a><a href="/r/test">relative</a>' +
      '<img src="javascript:alert(1)" onerror="steal()"><iframe src="https://evil.example"></iframe>' +
      "<font color=\"red\">kept text</font><style>body{display:none}</style></p>",
    document
  );
  const container = document.createElement("div");
  container.appendChild(fragment);
  assert.equal(container.querySelector("script"), null);
  assert.equal(container.querySelector("iframe"), null);
  assert.equal(container.querySelector("style"), null);
  assert.equal(container.querySelector("[onclick]"), null);
  assert.equal(container.querySelector("[onerror]"), null);
  assert.equal(container.querySelector("img"), null);
  assert.equal(container.querySelectorAll("a").length, 2);
  const safeAnchor = container.querySelector('a[href="https://www.reddit.com/r/test"]');
  assert.ok(safeAnchor);
  assert.equal(safeAnchor.getAttribute("target"), "_blank");
  const unsafeAnchor = [...container.querySelectorAll("a")].find((node) => node.textContent === "bad");
  assert.ok(unsafeAnchor);
  assert.equal(unsafeAnchor.hasAttribute("href"), false);
  assert.match(container.textContent, /kept text/);
  assert.match(container.textContent, /Hello/);
  assert.match(container.innerHTML, /<strong>world<\/strong>/);
});

test("formatRelativeTime is stable for a fixed clock", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(util.formatRelativeTime(now / 1000 - 30, now), "30 seconds ago");
  assert.equal(util.formatRelativeTime(now / 1000 - 3600, now), "1 hour ago");
  assert.equal(util.formatRelativeTime(now / 1000 - 86400 * 2, now), "2 days ago");
  assert.equal(util.formatRelativeTime(null, now), "");
});

test("toEpochSeconds accepts seconds, milliseconds and ISO strings", () => {
  assert.equal(util.toEpochSeconds(1700000000), 1700000000);
  assert.equal(util.toEpochSeconds(1700000000000), 1700000000);
  assert.equal(util.toEpochSeconds("2024-01-02T03:04:05Z"), 1704164645);
  assert.equal(util.toEpochSeconds("nope"), null);
});

test("grouping and sorting use the highest scoring post per subreddit", () => {
  const groups = util.sortGroups(
    util.groupBySubreddit([
      { id: "1", subreddit: "b", score: 10 },
      { id: "2", subreddit: "a", score: 50 },
      { id: "3", subreddit: "b", score: 90 },
    ])
  );
  assert.deepEqual(
    groups.map((group) => group.subreddit),
    ["b", "a"]
  );
  assert.equal(groups[0].posts[0].id, "3");
});

test("ueddit URLs are built from post permalinks", () => {
  assert.equal(
    util.uedditUrl({ permalink: "/r/testsub/comments/aaa111/a_test_thread/" }),
    "https://www.ueddit.com/r/testsub/comments/aaa111/a_test_thread/"
  );
  assert.equal(util.uedditUrl({ subreddit: "x", id: "y" }), "https://www.ueddit.com/r/x/comments/y");
});

test("parseRedditThreadJSON normalises a Reddit response", () => {
  const json = JSON.parse(fixture("reddit-thread.json"));
  const thread = api.parseRedditThreadJSON(json);
  assert.equal(thread.source, "reddit");
  assert.equal(thread.post.id, "aaa111");
  assert.equal(thread.post.title, 'A & test thread with "quotes"');
  assert.equal(thread.modhash, "testmodhash123");
  assert.equal(thread.totalComments, 3);
  assert.equal(thread.invalidComments, 1);
  assert.equal(thread.comments.length, 2);
  assert.equal(thread.comments[0].replies.length, 2);
});

test("parseRedditThreadJSON rejects malformed payloads", () => {
  assert.throws(() => api.parseRedditThreadJSON({ kind: "nope" }), /unexpected comment thread shape/);
  assert.throws(() => api.parseRedditThreadJSON([{ kind: "Listing", data: { children: [] } }]), /unexpected comment thread shape/);
});

test("classifyError exposes codes for the UI", () => {
  const error = new util.RoYTError("BLOCKED", "nope", { status: 403 });
  assert.equal(util.classifyError(error).code, "BLOCKED");
  assert.equal(util.classifyError(new Error("boom")).code, "ERROR");
  assert.equal(util.classifyError({ name: "AbortError" }).code, "ABORTED");
});
