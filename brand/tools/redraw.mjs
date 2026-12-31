#!/usr/bin/env node
// Stops a pull request that redraws a picture while a README still shows it from the art's old address.
//
//   node brand/tools/redraw.mjs        # run on a pull request's merge commit, with its first parent fetched
//
// The art lived in ourostack/.github until ourostack/.github#726. The pictures READMEs linked there stay and never change
// again, so a README on an old address would keep the old picture after a redraw. This runs in a required check; the audit
// isn't required, because it also reports surfaces the pull request didn't touch.
// Exit 0: nothing in the way. 1: a README has to move first. 3: it couldn't check.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchWithRetry } from "./fetch-retry.mjs";

export const OLD_RAW = "https://raw.githubusercontent.com/ourostack/.github/main/brand/";
const OLD_LINK = /https:\/\/(?:raw\.githubusercontent\.com\/ourostack\/\.github|github\.com\/ourostack\/\.github\/(?:raw|blob))\/(?:refs\/heads\/)?(?:main|HEAD)\/brand\/([^\s"'<>()?#\]]+)/g;

// The pictures, relative to brand/, that a text shows from the old address.
export function oldLinks(text) {
  return [...new Set([...text.matchAll(OLD_LINK)].map((m) => decodeURI(m[1])))];
}

// A repository that is gone or private, so its README can't be read however often this runs.
export class Unreadable extends Error {}

// Runs work on every item, at most 8 at once, so redrawing hundreds of pictures doesn't get this refused.
async function eachOf(items, work) {
  const waiting = [...items];
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (waiting.length > 0) await work(waiting.shift());
  }));
}

// surfaces: the registry's. changed: files this pull request changes, relative to brand/.
// readme(surface): its text. outdated(path): whether the old address still serves this file, with other bytes than are here now.
// READMEs are read only when a picture they could show from there is redrawn, so another repository's state blocks nothing but redraws.
export async function blocked({ surfaces, changed, readme, outdated }) {
  const problems = [];
  const byHand = [];
  const pictures = changed.filter((path) => /\.(webp|png|jpe?g|svg|avif|gif)$/.test(path));
  const redrawn = new Set();
  await eachOf(pictures, async (path) => { if (await outdated(path)) redrawn.add(path); });
  if (redrawn.size === 0) return { problems, byHand };
  await eachOf(surfaces, async (s) => {
    if (s.kind === "github-enterprise-readme" && redrawn.has(s.header)) byHand.push({ id: s.id, path: s.header });
    if (s.kind !== "github-readme") return;
    let text;
    try {
      text = await readme(s);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      problems.push({ id: s.id, repo: s.repo, unreadable: true });
      return;
    }
    for (const path of oldLinks(text)) if (redrawn.has(path)) problems.push({ id: s.id, repo: s.repo, path });
  });
  return { problems, byHand };
}

async function main() {
  const BRAND = join(dirname(fileURLToPath(import.meta.url)), "..");
  const registry = JSON.parse(readFileSync(join(BRAND, "surfaces.json"), "utf8"));
  const changed = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD", "--", "brand"], { cwd: join(BRAND, ".."), encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .map((f) => f.slice("brand/".length));
  const token = process.env.GH_TOKEN;
  const headers = { "user-agent": "ourostack-brand-redraw", accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const api = (path) => fetchWithRetry(`https://api.github.com${path}`, { headers });
  const { problems, byHand } = await blocked({
    surfaces: registry.surfaces,
    changed,
    async readme(s) {
      const res = await api(s.path ? `/repos/${s.repo}/contents/${s.path}` : `/repos/${s.repo}/readme`);
      if (res.status === 200) return Buffer.from(JSON.parse(res.body.toString("utf8")).content, "base64").toString("utf8");
      if (res.status === 404) {
        const repo = await api(`/repos/${s.repo}`);
        if (repo.status === 200) return ""; // it has no README yet
        if (repo.status === 404) throw new Unreadable();
      }
      throw new Error(`the README of ${s.repo} answered ${res.status || res.error}`);
    },
    async outdated(path) {
      const old = await fetchWithRetry(OLD_RAW + path, { headers: { "user-agent": "ourostack-brand-redraw" } });
      if (old.status === 404) return false;
      if (old.status !== 200) throw new Error(`${OLD_RAW}${path} answered ${old.status || old.error}`);
      const here = join(BRAND, path);
      return !existsSync(here) || !old.body.equals(readFileSync(here));
    },
  });
  for (const { id, path } of byHand) console.log(`check by hand: ${id} shows brand/${path}, and this check can't read it. Make sure it links ${registry.canonicalRaw}${path} before this merges.`);
  for (const { repo } of problems.filter((p) => p.unreadable)) console.log(`${repo} is gone or private, so its README can't be read.\n  fix: if it is meant to be, remove its entries from brand/surfaces.json in this pull request; if not, restore it.`);
  for (const { repo, path } of problems.filter((p) => p.path)) console.log(`${repo}'s README still shows brand/${path} from ${OLD_RAW}${path}, which never changes.\n  fix: merge a README pull request there that links ${registry.canonicalRaw}${path}, then run this check again.`);
  if (problems.length === 0) console.log("No README is in the way.");
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then(
    (code) => { process.exitCode = code; },
    (error) => { console.error(`Couldn't check: ${error.message}. Run this check again.`); process.exitCode = 3; },
  );
}
