// Runs the real index.js as a child process against one fake server that plays both GitHub and IQ Son.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ENTRY = path.join(__dirname, "..", "index.js");
const DIFF = "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-return a + b;\n+return a - b;\n";

function fake({ existing = [], diff = DIFF, chatStatus = 200, commentStatus = 200 } = {}) {
  const seen = { requests: [], chat: null, posted: null, patched: null };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = req.url.split("?")[0];
      seen.requests.push(`${req.method} ${url}`);
      const json = (status, value) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.method === "GET" && url === "/repos/o/r/pulls/7") {
        assert.equal(req.headers.accept, "application/vnd.github.diff");
        res.writeHead(200, { "Content-Type": "text/plain" });
        return res.end(diff);
      }
      if (req.method === "GET" && url === "/models") return json(200, { data: [{ id: "iq-son-spark" }, { id: "iq-son-genius" }] });
      if (req.method === "POST" && url === "/chat/completions") {
        seen.chat = { auth: req.headers.authorization, body: JSON.parse(body) };
        if (chatStatus !== 200) return json(chatStatus, { error: { message: "nope" } });
        return json(200, { model: seen.chat.body.model, choices: [{ message: { content: "1. `a.js:1` subtracts instead of adding." } }] });
      }
      if (req.method === "GET" && url === "/repos/o/r/issues/7/comments") return json(200, existing);
      if (req.method === "POST" && url === "/repos/o/r/issues/7/comments") {
        if (commentStatus !== 200) return json(commentStatus, { message: "Resource not accessible by integration" });
        seen.posted = JSON.parse(body);
        return json(201, { html_url: "https://example.test/c/1" });
      }
      if (req.method === "PATCH" && url === "/repos/o/r/issues/comments/55") {
        seen.patched = JSON.parse(body);
        return json(200, { html_url: "https://example.test/c/55" });
      }
      json(404, { message: `unexpected ${req.method} ${url}` });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

async function run({ inputs = {}, pr = {}, noEvent = false, ...fakeOptions } = {}) {
  const f = await fake(fakeOptions);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iqson-action-"));
  const eventPath = path.join(dir, "event.json");
  const outputPath = path.join(dir, "output.txt");
  const summaryPath = path.join(dir, "summary.md");
  fs.writeFileSync(outputPath, "");
  fs.writeFileSync(summaryPath, "");
  const event = noEvent
    ? {}
    : { pull_request: { number: 7, title: "Fix sum", body: "Please review", head: { sha: "abcdef1234567", repo: { full_name: "o/r", fork: false } }, ...pr } };
  fs.writeFileSync(eventPath, JSON.stringify(event));
  const all = { "iqson-api-key": "iq-test-key", "github-token": "gh-token", language: "English", "post-comment": "true", "max-diff-chars": "60000", ...inputs };
  const env = { ...process.env, GITHUB_API_URL: f.base, IQSON_API_BASE: f.base, GITHUB_REPOSITORY: "o/r", GITHUB_EVENT_PATH: eventPath, GITHUB_OUTPUT: outputPath, GITHUB_STEP_SUMMARY: summaryPath };
  for (const [k, v] of Object.entries(all)) env[`INPUT_${k.toUpperCase()}`] = v;
  const child = spawn(process.execPath, [ENTRY], { env });
  let stdout = "";
  child.stdout.on("data", (c) => (stdout += c));
  child.stderr.on("data", (c) => (stdout += c));
  const code = await new Promise((resolve) => child.on("close", resolve));
  f.server.close();
  const result = { code, stdout, seen: f.seen, output: fs.readFileSync(outputPath, "utf8"), summary: fs.readFileSync(summaryPath, "utf8") };
  fs.rmSync(dir, { recursive: true, force: true });
  return result;
}

test("reviews the diff and posts one comment", async () => {
  const r = await run();
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.seen.chat.auth, "Bearer iq-test-key");
  assert.equal(r.seen.chat.body.model, "iq-son-spark");
  assert.match(r.seen.chat.body.messages[1].content, /return a - b/);
  assert.match(r.seen.chat.body.messages[1].content, /Title: Fix sum/);
  assert.ok(r.seen.posted.body.startsWith("<!-- iqson-code-review -->"));
  assert.match(r.seen.posted.body, /subtracts instead of adding/);
  assert.match(r.seen.posted.body, /at abcdef1/);
  assert.equal(r.seen.patched, null);
  assert.match(r.output, /comment-url<<[\s\S]*https:\/\/example\.test\/c\/1/);
  assert.match(r.output, /review<<[\s\S]*subtracts/);
  assert.match(r.summary, /IQ Son Code Review/);
  assert.match(r.stdout, /::add-mask::iq-test-key/);
});

test("a second run updates its own comment and leaves other comments alone", async () => {
  const r = await run({ existing: [{ id: 54, body: "a human comment" }, { id: 55, body: "<!-- iqson-code-review -->\nold review" }], inputs: { model: "iq-son-genius", language: "Persian", instructions: "Focus on money math." } });
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.seen.posted, null);
  assert.match(r.seen.patched.body, /subtracts instead of adding/);
  assert.equal(r.seen.chat.body.model, "iq-son-genius");
  assert.ok(!r.seen.requests.includes("GET /models"));
  assert.match(r.seen.chat.body.messages[0].content, /Write in Persian/);
  assert.match(r.seen.chat.body.messages[0].content, /Focus on money math\./);
});

test("a long diff is cut and the comment says so", async () => {
  const r = await run({ diff: DIFF + "+x\n".repeat(5000), inputs: { "max-diff-chars": "2000" } });
  assert.equal(r.code, 0, r.stdout);
  assert.ok(r.seen.chat.body.messages[1].content.length < 3000);
  assert.match(r.seen.chat.body.messages[1].content, /diff was too long/);
  assert.match(r.seen.posted.body, /only its first part was reviewed/);
});

test("post-comment false writes the summary and posts nothing", async () => {
  const r = await run({ inputs: { "post-comment": "false" } });
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.seen.posted, null);
  assert.ok(!r.seen.requests.some((x) => x.includes("/comments")));
  assert.match(r.summary, /subtracts instead of adding/);
});

test("a fork pull request without a key is skipped, not failed", async () => {
  const r = await run({ inputs: { "iqson-api-key": "" }, pr: { head: { sha: "abc", repo: { full_name: "someone/r", fork: true } } } });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /::notice::.*fork/);
  assert.deepEqual(r.seen.requests, []);
});

test("a missing key on the repository's own pull request fails with a clear message", async () => {
  const r = await run({ inputs: { "iqson-api-key": "" } });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /::error::The iqson-api-key input is empty/);
  assert.deepEqual(r.seen.requests, []);
});

test("a wrong key and a missing permission each say what to fix", async () => {
  const bad = await run({ inputs: { model: "iq-son-spark" }, chatStatus: 401 });
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /::error::IQ Son \(review\): 401 nope Check the iqson-api-key secret\./);
  assert.equal(bad.seen.posted, null);

  const denied = await run({ commentStatus: 403 });
  assert.equal(denied.code, 1);
  assert.match(denied.stdout, /pull-requests: write/);
});

test("an event that is not a pull request does nothing", async () => {
  const r = await run({ noEvent: true });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /::notice::.*pull_request events/);
  assert.deepEqual(r.seen.requests, []);
});
