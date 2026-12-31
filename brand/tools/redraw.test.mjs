import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { blocked, OLD_RAW, oldLinks, Unreadable } from "./redraw.mjs";

const NEW_RAW = "https://raw.githubusercontent.com/ourostack/brand/main/brand/";
const surfaces = [
  { id: "readme:desk", kind: "github-readme", repo: "ourostack/desk", header: "headers/desk.webp" },
  { id: "readme:other", kind: "github-readme", repo: "ourostack/other", header: "headers/other.webp" },
  { id: "enterprise:readme", kind: "github-enterprise-readme", header: "headers/ourostack.webp" },
  { id: "social:desk", kind: "github-social-preview", repo: "ourostack/desk", image: "social/desk.jpg" },
];
const run = (changed, readmes, outdated = () => true) =>
  blocked({ surfaces, changed, readme: async (s) => readmes[s.repo] ?? "", outdated: async (p) => outdated(p) });

test("a redraw waits for the README that still links the old address, and only for that one", async () => {
  const readmes = { "ourostack/desk": `<img src="${OLD_RAW}headers/desk.webp">`, "ourostack/other": `<img src="${OLD_RAW}headers/other.webp">` };
  const { problems } = await run(["headers/desk.webp", "provenance.json"], readmes);
  assert.deepEqual(problems, [{ id: "readme:desk", repo: "ourostack/desk", path: "headers/desk.webp" }]);
});

test("a redraw goes ahead once the README has moved", async () => {
  assert.deepEqual((await run(["headers/desk.webp"], { "ourostack/desk": `<img src="${NEW_RAW}headers/desk.webp">` })).problems, []);
});

test("a change that leaves linked pictures alone goes ahead, whatever the READMEs link", async () => {
  const readmes = { "ourostack/desk": `<img src="${OLD_RAW}headers/desk.webp">` };
  assert.deepEqual((await run(["headers/desk-dark.webp", "scenes/desk-640.avif"], readmes)).problems, []);
});

test("a picture the old address shows as it is here now, or not at all, goes ahead", async () => {
  assert.deepEqual((await run(["headers/desk.webp"], { "ourostack/desk": `${OLD_RAW}headers/desk.webp` }, () => false)).problems, []);
});

test("a README this can't read is named for a check by hand", async () => {
  assert.deepEqual((await run(["headers/ourostack.webp"], {})).byHand, [{ id: "enterprise:readme", path: "headers/ourostack.webp" }]);
});

test("a README that can't be read stops the check instead of passing it", async () => {
  await assert.rejects(blocked({ surfaces, changed: ["headers/desk.webp"], readme: async () => { throw new Error("answered 503"); }, outdated: async () => true }), /503/);
});

test("a repository that is gone holds up only a redraw, and is named", async () => {
  const gone = (changed, outdated, list = surfaces) =>
    blocked({
      surfaces: list,
      changed,
      readme: async (s) => { if (s.repo === "ourostack/other") throw new Unreadable(); return `${OLD_RAW}headers/desk.webp`; },
      outdated: async () => outdated,
    });
  const moveFirst = { id: "readme:desk", repo: "ourostack/desk", path: "headers/desk.webp" };
  assert.deepEqual((await gone(["tools/derive.py", "surfaces.json"], true)).problems, []);
  assert.deepEqual((await gone(["scenes/new-640.avif"], false)).problems, []);
  const { problems } = await gone(["headers/desk.webp"], true);
  assert.deepEqual(problems.sort((a, b) => a.id.localeCompare(b.id)), [moveFirst, { id: "readme:other", repo: "ourostack/other", unreadable: true }]);
  assert.deepEqual((await gone(["headers/desk.webp"], true, surfaces.filter((s) => s.id !== "readme:other"))).problems, [moveFirst]);
});

test("redrawing hundreds of pictures asks for a few at a time, and still finds the one a README shows", async () => {
  let open = 0;
  const busy = async (answer) => {
    if (++open > 8) throw new Error("answered 429");
    await new Promise((resolve) => setTimeout(resolve, 1));
    open--;
    return answer;
  };
  const many = Array.from({ length: 600 }, (_, i) => `scenes/s${i}.webp`);
  const list = Array.from({ length: 60 }, (_, i) => ({ id: `readme:${i}`, kind: "github-readme", repo: `ourostack/r${i}` }));
  const check = (text) => blocked({ surfaces: list, changed: many, readme: (s) => busy(s.id === "readme:41" ? text : ""), outdated: () => busy(true) });
  assert.deepEqual((await check("")).problems, []);
  assert.deepEqual((await check(`${OLD_RAW}scenes/s599.webp`)).problems, [{ id: "readme:41", repo: "ourostack/r41", path: "scenes/s599.webp" }]);
});

test("every way a README can link the old main is found, and a pinned commit isn't one", () => {
  const p = "headers/desk.webp";
  for (const link of [
    `${OLD_RAW}${p}`,
    `https://raw.githubusercontent.com/ourostack/.github/refs/heads/main/brand/${p}`,
    `https://raw.githubusercontent.com/ourostack/.github/HEAD/brand/${p}`,
    `https://github.com/ourostack/.github/raw/main/brand/${p}`,
    `https://github.com/ourostack/.github/blob/main/brand/${p}?raw=true`,
  ])
    for (const text of [`<img src="${link}">`, `![Desk](${link})`, `[desk]: ${link}\n`]) assert.deepEqual(oldLinks(text), [p], text);
  assert.deepEqual(oldLinks(`https://raw.githubusercontent.com/ourostack/.github/${"a".repeat(40)}/brand/${p}`), []);
});

test("on a merge commit, a redrawn picture fails, and a deleted one too", () => {
  const dir = mkdtempSync(join(tmpdir(), "brand-redraw-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "pipe" });
  try {
    mkdirSync(join(dir, "brand/headers"), { recursive: true });
    cpSync(dirname(fileURLToPath(import.meta.url)), join(dir, "brand/tools"), { recursive: true });
    writeFileSync(join(dir, "brand/surfaces.json"), JSON.stringify({ canonicalRaw: NEW_RAW, surfaces: surfaces.slice(0, 1) }));
    writeFileSync(join(dir, "brand/headers/desk.webp"), "old picture");
    const fake = join(dir, "fake.mjs");
    writeFileSync(fake, `globalThis.fetch = async (url) => String(url).endsWith("/repos/ourostack/desk/readme")
  ? Response.json({ content: Buffer.from(${JSON.stringify(`<img src="${OLD_RAW}headers/desk.webp">`)}).toString("base64") })
  : new Response("old picture");\n`);
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "base");
    const check = () => spawnSync("node", ["--import", fake, join(dir, "brand/tools/redraw.mjs")], { cwd: dir, encoding: "utf8" });
    writeFileSync(join(dir, "brand/headers/desk.webp"), "new picture");
    git("commit", "-qam", "redraw");
    const redrawn = check();
    assert.equal(redrawn.status, 1, redrawn.stderr);
    assert.match(redrawn.stdout, /ourostack\/desk's README still shows brand\/headers\/desk\.webp/);
    git("reset", "-q", "--hard", "HEAD^");
    git("rm", "-q", "brand/headers/desk.webp");
    git("commit", "-qm", "delete");
    assert.equal(check().status, 1);
    git("reset", "-q", "--hard", "HEAD^");
    git("commit", "-q", "--allow-empty", "-m", "nothing");
    assert.equal(check().status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
