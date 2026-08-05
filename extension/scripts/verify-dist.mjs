#!/usr/bin/env node
/**
 * Verify that the build produced everything the manifest promises.
 *
 * Chrome fails to load an unpacked extension whose manifest references a file
 * that is not there, and it does so at load time — long after any test suite
 * would have said the build was fine. This walks the manifest and asserts every
 * referenced path exists on disk.
 *
 * Written because `make extension` once ran only a typecheck: it never produced
 * `dist/`, and nothing noticed, because the e2e suite happened to build the
 * extension itself through a different command.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));

function fail(message) {
  console.error(`\n  extension/dist verification failed: ${message}\n`);
  process.exit(1);
}

if (!existsSync(DIST)) {
  fail("the directory does not exist — run `npm run build`");
}

const manifestPath = join(DIST, "manifest.json");
if (!existsSync(manifestPath)) {
  fail("manifest.json is missing — the public/ directory was not copied");
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch (cause) {
  fail(`manifest.json is not valid JSON: ${cause.message}`);
}

/** Every path the manifest tells Chrome to load. */
const referenced = new Set();
const add = (value) => {
  if (typeof value === "string" && value.length > 0) referenced.add(value);
};

add(manifest.background?.service_worker);
add(manifest.action?.default_popup);
Object.values(manifest.action?.default_icon ?? {}).forEach(add);
Object.values(manifest.icons ?? {}).forEach(add);
for (const script of manifest.content_scripts ?? []) {
  (script.js ?? []).forEach(add);
  (script.css ?? []).forEach(add);
}
for (const resource of manifest.web_accessible_resources ?? []) {
  (resource.resources ?? []).forEach(add);
}

if (referenced.size === 0) {
  fail("the manifest references no files at all, which cannot be right");
}

const missing = [];
const empty = [];
for (const path of referenced) {
  const full = join(DIST, path);
  if (!existsSync(full)) {
    missing.push(path);
  } else if (statSync(full).size === 0) {
    empty.push(path);
  }
}

if (missing.length > 0) {
  fail(`manifest references files the build did not produce:\n    ${missing.join("\n    ")}`);
}
if (empty.length > 0) {
  fail(`these files are empty:\n    ${empty.join("\n    ")}`);
}

if (Number(manifest.manifest_version) !== 3) {
  fail(`manifest_version is ${manifest.manifest_version}, expected 3`);
}

console.log(`extension/dist verified — ${referenced.size} manifest references resolve:`);
for (const path of [...referenced].sort()) {
  console.log(`  ${path}`);
}
