#!/usr/bin/env node
// Content Studio auto-update.
// Run by the buyer's daily GitHub Action (.github/workflows/auto-update.yml) with a fresh copy
// of the seller's for-sale repo. Makes the buyer's copy match it, while keeping what is the buyer's own:
//   - .github/ (GitHub won't let the Action change workflow files anyway)
//   - the Cloudflare names and ids in wrangler.jsonc (worker name, database and storage ids, routes, vars)
// Posts, videos, passwords and license live in the buyer's Cloudflare account, never in the code,
// so an update can't touch them.
// Usage: node auto-update.mjs <seller-copy-dir> <buyer-repo-dir>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const [src, dst] = process.argv.slice(2).map((p) => p && path.resolve(p));
if (!src || !dst) {
  console.error("Usage: node auto-update.mjs <seller-copy-dir> <buyer-repo-dir>");
  process.exit(2);
}

const KEEP = (f) => f.startsWith(".github/") || f === "wrangler.jsonc";
const tracked = (dir) =>
  execFileSync("git", ["-C", dir, "ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

// Reads JSON with comments and trailing commas (wrangler.jsonc).
export function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i < 0) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

// Seller's settings, with the buyer's own names and ids laid on top.
export function mergeWrangler(seller, buyer) {
  const merged = structuredClone(seller);
  for (const k of ["name", "account_id", "routes", "route", "workers_dev"]) {
    if (k in buyer) merged[k] = buyer[k];
  }
  if (buyer.vars || seller.vars) merged.vars = { ...(seller.vars || {}), ...(buyer.vars || {}) };
  for (const [k, list] of Object.entries(buyer)) {
    if (!Array.isArray(list) || !list.every((e) => e && typeof e === "object" && "binding" in e)) continue;
    const out = Array.isArray(merged[k]) ? merged[k].map((e) => ({ ...e })) : [];
    for (const mine of list) {
      const i = out.findIndex((e) => e.binding === mine.binding);
      if (i >= 0) out[i] = { ...out[i], ...mine };
      else out.push(mine);
    }
    merged[k] = out;
  }
  return merged;
}

let changed = 0;
const want = new Set(tracked(src).filter((f) => !KEEP(f)));

// Copy new and changed files.
for (const f of want) {
  const from = path.join(src, f);
  const to = path.join(dst, f);
  const data = fs.readFileSync(from);
  if (fs.existsSync(to) && fs.readFileSync(to).equals(data)) continue;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, data);
  fs.chmodSync(to, fs.statSync(from).mode);
  changed++;
}

// Remove files the seller removed (only files that were part of the app).
for (const f of tracked(dst)) {
  if (KEEP(f) || want.has(f)) continue;
  fs.rmSync(path.join(dst, f), { force: true });
  changed++;
}

// wrangler.jsonc: take the seller's settings, keep the buyer's names and ids.
const sellerW = path.join(src, "wrangler.jsonc");
const buyerW = path.join(dst, "wrangler.jsonc");
if (fs.existsSync(sellerW)) {
  const seller = parseJsonc(fs.readFileSync(sellerW, "utf8"));
  const buyer = fs.existsSync(buyerW) ? parseJsonc(fs.readFileSync(buyerW, "utf8")) : {};
  const merged = mergeWrangler(seller, buyer);
  if (!isDeepStrictEqual(merged, buyer)) {
    const head = "// Cloudflare settings. Updated automatically; your own names and ids are kept.\n";
    fs.writeFileSync(buyerW, head + JSON.stringify(merged, null, 2) + "\n");
    changed++;
  }
}

console.log(changed ? `Updated ${changed} file(s).` : "Already up to date.");
