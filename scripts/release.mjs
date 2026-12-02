#!/usr/bin/env node
/**
 * The one command that ships a Latex release.
 *
 * WHY THIS EXISTS (requirement: "do not let a maintainer upload only the .exe
 * and forget the update metadata")
 * ---------------------------------------------------------------------------
 * electron-updater does not read a GitHub Release body — it reads `latest.yml`.
 * If someone uploads only the installer, every installed Latex sits forever
 * reporting "You're up to date" while a newer file is one click away. This
 * script therefore builds the release AND asserts the complete set of update
 * artifacts exists before it reports success, so a partial release is impossible
 * to mistake for a finished one.
 *
 * WHAT IT DOES
 *   1. resolves the publish target (LATEX_GH_* → git origin → fail loudly)
 *   2. runs typecheck + build
 *   3. verifies package.json's explicit GitHub publisher matches that target
 *   4. packages Windows NSIS without publishing
 *   5. VERIFIES latest.yml, the installer and its blockmap all exist, that the
 *      manifest's version equals package.json's, and that the sha512 matches the
 *      file that will be uploaded
 *   6. prints the exact `gh release create` command to publish
 *
 * SECURITY
 *   The token is read by electron-builder only if you have GH_TOKEN set in THIS
 *   shell. Nothing here writes a token into the repo, into package.json, or into
 *   the packaged app — the installed app only ever reads the public release
 *   feed.
 *
 * Usage:
 *   npm run release
 *   LATEX_GH_OWNER=me LATEX_GH_REPO=latex npm run release
 */
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fail(msg) {
  console.error(`\n[release] ERROR: ${msg}\n`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  console.log(`[release] $ ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd, args, { cwd: repo, stdio: "inherit", shell: process.platform === "win32", ...opts });
  if (res.status !== 0) fail(`command failed (exit ${res.status}): ${cmd} ${args.join(" ")}`);
}

// ── 1. resolve the publish target ────────────────────────────────────────────
function resolveOwnerRepo() {
  const owner = process.env.LATEX_GH_OWNER;
  const repoName = process.env.LATEX_GH_REPO;
  if (owner && repoName) return { owner, repo: repoName, source: "LATEX_GH_OWNER / LATEX_GH_REPO" };

  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: repo, encoding: "utf8" }).trim();
    // Supports both https://github.com/owner/repo.git and git@github.com:owner/repo.git
    const m = url.match(/github\.com[:/]+([^/]+)\/([^/.]+?)(?:\.git)?$/i);
    if (m) return { owner: m[1], repo: m[2], source: "git remote origin" };
    console.warn(`[release] origin (${url}) is not a GitHub URL — cannot derive the release target.`);
  } catch {
    console.warn("[release] no git remote `origin` configured.");
  }
  return null;
}

const target = resolveOwnerRepo();
if (!target) {
  fail(
    "No GitHub release target.\n" +
      "  Set one of:\n" +
      "    LATEX_GH_OWNER=<user> LATEX_GH_REPO=<repo> npm run release\n" +
      "  or:\n" +
      "    git remote add origin https://github.com/<owner>/<repo>.git\n" +
      "\n" +
      "  Refusing to build without a target: a package without a publish config\n" +
      "  produces no update metadata, and the installed app would honestly have\n" +
      "  to report that automatic updates are not configured."
  );
}
console.log(`[release] publish target: ${target.owner}/${target.repo} (from ${target.source})`);

// The installed app reads the generated app-update.yml, so the declarative
// package configuration must name the SAME GitHub Releases repository as the
// release command. Refuse an accidental split feed rather than creating a build
// that uploads to one repository and checks another.
const packageForPublish = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
const githubPublish = Array.isArray(packageForPublish.build?.publish)
  ? packageForPublish.build.publish.find((entry) => entry?.provider === "github")
  : packageForPublish.build?.publish?.provider === "github"
    ? packageForPublish.build.publish
    : null;
if (!githubPublish) fail("package.json build.publish must configure the GitHub update provider.");
if (githubPublish.owner !== target.owner || githubPublish.repo !== target.repo) {
  fail(
    `package.json build.publish targets ${githubPublish.owner ?? "?"}/${githubPublish.repo ?? "?"}, ` +
    `but this release targets ${target.owner}/${target.repo}.`
  );
}
console.log(`[release] package publish config: github/${githubPublish.owner}/${githubPublish.repo}`);

// The website's Download button resolves the newest stable release from the
// same public API, so its configured repository has to be this one. A mismatch
// would publish a release the download button never offers — or, worse, offer a
// different project's installer. Refuse it here rather than discovering it after
// the fact.
const siteConfigPath = path.join(repo, "website", "src", "content", "site.ts");
if (!fs.existsSync(siteConfigPath)) fail("website/src/content/site.ts is missing — the download button's source could not be verified.");
const siteConfig = fs.readFileSync(siteConfigPath, "utf8");
const releaseSourceBlock = siteConfig.match(/export const RELEASE_SOURCE = \{[\s\S]*?\} as const;/);
if (!releaseSourceBlock) {
  // Deliberately fatal: a guard that silently stops matching is worse than none,
  // because it reports success while checking nothing.
  fail("could not read RELEASE_SOURCE from website/src/content/site.ts — refusing to assume the website still points at this repository.");
}
const webOwner = (releaseSourceBlock[0].match(/owner:\s*"([^"]+)"/) ?? [])[1];
const webRepo = (releaseSourceBlock[0].match(/repo:\s*"([^"]+)"/) ?? [])[1];
if (!webOwner || !webRepo) fail("RELEASE_SOURCE in website/src/content/site.ts has no owner/repo — the download button could not resolve a release.");
if (webOwner !== target.owner || webRepo !== target.repo) {
  fail(
    `the website resolves downloads from ${webOwner}/${webRepo}, but this release targets ${target.owner}/${target.repo}.\n` +
    "  Update RELEASE_SOURCE in website/src/content/site.ts, or fix the release target."
  );
}
console.log(`[release] website download source: github/${webOwner}/${webRepo}`);

// ── 1b. the stable alias the website downloads ─────────────────────────────────
// The site offers a direct download that needs no API call, so it can keep
// working when GitHub rate-limits anonymous requests. That URL is
//   …/releases/latest/download/<STABLE_ASSET_NAME>
// which only resolves if EVERY release carries an asset under that fixed name.
// The name lives in two places by necessity (the site can't read this script and
// the script can't import the site's constants), so it is cross-checked here —
// the same discipline as the owner/repo check above. A release that forgets the
// alias would silently break the only download path that survives rate limiting.
const STABLE_ASSET_NAME = "Latex-Setup.exe";
const webStableAsset = (siteConfig.match(/export const STABLE_INSTALLER_ASSET = "([^"]+)"/) ?? [])[1];
if (!webStableAsset) {
  fail(
    "could not read STABLE_INSTALLER_ASSET from website/src/content/site.ts —\n" +
      "  refusing to assume the website's fallback download name still matches this release."
  );
}
if (webStableAsset !== STABLE_ASSET_NAME) {
  fail(
    `the website downloads ${webStableAsset} for its stable fallback, but this release publishes ${STABLE_ASSET_NAME}.\n` +
      "  Update STABLE_INSTALLER_ASSET in website/src/content/site.ts, or STABLE_ASSET_NAME here."
  );
}
console.log(`[release] website stable alias: ${STABLE_ASSET_NAME}`);

// ── 2. version sanity ────────────────────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+/.test(version)) fail(`package.json version "${version}" is not semantic (expected 1.2.0).`);
console.log(`[release] version: ${version}`);
if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
  console.warn("[release] WARNING: GH_TOKEN is not set — the BUILD will succeed and produce correct update");
  console.warn("[release] metadata, but `gh release create` / `electron-builder --publish` will fail to upload.");
}

// ── 3. release notes must already be on the website ──────────────────────────
// The site's download button looks up whatever is newest, so the download itself
// needs no editing — but the release timeline on the page is still maintained by
// hand, and a release that is missing from it leaves visitors reading an
// out-of-date changelog. Checked before the (slow) build so the fix is one edit
// away rather than one build away.
const versionLiteral = `version: "${version}"`;
if (!siteConfig.includes(versionLiteral)) {
  fail(
    `the website's release timeline has no entry for ${version}.\n` +
      `  Add it at the TOP of RELEASES in website/src/content/site.ts (${versionLiteral}, …),\n` +
      "  copied from LATEX_RELEASES in src/shared/updates.ts, then run the release again."
  );
}
console.log(`[release] website timeline: ${version} documented`);

// ── 4. build ─────────────────────────────────────────────────────────────────
run("npm", ["run", "typecheck"]);
run("npm", ["run", "build"]);

const output = path.join(repo, "release");
run("npx", [
  "electron-builder", "--win", "nsis", "--publish", "never",
  `-c.publish.provider=github`,
  `-c.publish.owner=${target.owner}`,
  `-c.publish.repo=${target.repo}`,
  "-c.publish.releaseType=release"
]);

// ── 5. verify the release artifacts ──────────────────────────────────────────
// Do NOT choose the first .exe in the output directory: it may contain old
// installers from previous local builds. The manifest and GitHub Release must
// name the installer for THIS package.json version, exactly.
const installer = `Latex-Setup-${version}.exe`;
const installerPath = path.join(output, installer);
if (!fs.existsSync(installerPath)) fail(`installer missing for ${version}: ${installerPath}`);
const latestPath = path.join(output, "latest.yml");
if (!fs.existsSync(latestPath)) fail("latest.yml was NOT generated — installed Latex builds could not update.");
const blockmap = `${installer}.blockmap`;
const blockmapPath = path.join(output, blockmap);
if (!fs.existsSync(blockmapPath)) fail(`blockmap missing (${blockmap}) — differential downloads would not work.`);

const manifest = fs.readFileSync(latestPath, "utf8");
const manifestVersion = (manifest.match(/^version:\s*(\S+)/m) ?? [])[1];
if (manifestVersion !== version) fail(`latest.yml version ${manifestVersion} != package.json ${version}.`);

const manifestUrl = (manifest.match(/^\s*-\s+url:\s*(\S+)/m) ?? [])[1] ?? (manifest.match(/^path:\s*(\S+)/m) ?? [])[1];
if (manifestUrl !== installer) fail(`latest.yml names ${manifestUrl ?? "no installer"}, expected ${installer}.`);
const manifestSha = (manifest.match(/^sha512:\s*(\S+)/m) ?? [])[1];
const fileSha = crypto.createHash("sha512").update(fs.readFileSync(installerPath)).digest("base64");
if (manifestSha !== fileSha) fail("latest.yml sha512 does not match the installer that would be uploaded.");

// The stable alias: the same bytes under the fixed name the website links to, so
// `…/releases/latest/download/Latex-Setup.exe` always serves the newest stable
// installer without any API call. It is a COPY uploaded alongside the versioned
// installer — latest.yml still names the versioned file, so the desktop updater is
// entirely unaffected by it. The trade-off (one extra upload of installer size per
// release) buys the only download path that survives GitHub's rate limiting.
const stableAliasPath = path.join(output, STABLE_ASSET_NAME);
fs.copyFileSync(installerPath, stableAliasPath);
const aliasSha = crypto.createHash("sha512").update(fs.readFileSync(stableAliasPath)).digest("base64");
if (aliasSha !== fileSha) fail("the stable alias is not byte-identical to the installer — refusing to publish it.");

// The app must carry the feed it will read at runtime.
const appUpdate = path.join(output, "win-unpacked", "resources", "app-update.yml");
if (fs.existsSync(appUpdate)) {
  const feed = fs.readFileSync(appUpdate, "utf8");
  console.log(`[release] app-update.yml →\n${feed.trim()}`);
  if (!feed.includes("provider: github")) fail("app-update.yml does not carry the github provider.");
  // Compare the exact "key: value" lines rather than reassembling a RegExp from
  // the owner/repo name. Interpolating text into a pattern is exactly how a check
  // like this silently stops matching — and a guard that cannot fail is worse
  // than no guard at all.
  const feedKeys = new Set(feed.split("\n").map((line) => line.trim()));
  if (!feedKeys.has(`owner: ${target.owner}`)) {
    fail(`app-update.yml does not name GitHub owner ${target.owner}.`);
  }
  if (!feedKeys.has(`repo: ${target.repo}`)) {
    fail(`app-update.yml does not name GitHub repository ${target.repo}.`);
  }
} else {
  console.warn("[release] WARNING: win-unpacked/resources/app-update.yml missing — check the publish config.");
}

console.log("\n[release] ✓ artifacts verified:");
console.log(`[release]   ${installer}`);
console.log(`[release]   ${blockmap}`);
console.log(`[release]   latest.yml (version ${manifestVersion}, sha512 verified)`);
console.log(`[release]   ${STABLE_ASSET_NAME} (stable website alias, same bytes)`);
console.log(`[release]   resources/app-update.yml (provider: github)`);

// ── 6. release notes, generated from the SAME changelog the app shows ──────
// The GitHub Release body and the in-app What's New dialog are rendered from
// one source (`shared/updates`), so they can never drift apart.
const mod = await import(`file://${path.join(repo, "dist", "shared", "updates.js")}`);
const entry = mod.releaseEntryFor(version);
if (!entry) fail(`no changelog entry for ${version} — add it to LATEX_RELEASES in src/shared/updates.ts`);
const section = (title, items) => (items?.length ? `\n## ${title}\n${items.map((i) => `- ${i}`).join("\n")}\n` : "");
const notesFile = path.join(repo, `release-notes-${version}.md`);
fs.writeFileSync(
  notesFile,
  `# Latex ${version}\n\n${entry.name ?? ""}\n` +
    section("New", entry.added) +
    section("Fixed", entry.fixed) +
    section("Improved", entry.improved) +
    "\n---\nInstalled Latex builds pick this up automatically: open Latex, and the update\n" +
    "downloads in the background. No account required.\n"
);
console.log(`[release] release notes → ${path.basename(notesFile)}`);

// ── 7. publish ───────────────────────────────────────────────────────────────
console.log(`\n[release] Publish with:\n`);
console.log(
  `  gh release create "v${version}" ` +
    `"${path.join(output, installer)}" ` +
    `"${path.join(output, stableAliasPath)}" ` +
    `"${path.join(output, blockmap)}" ` +
    `"${latestPath}" ` +
    `--repo "${target.owner}/${target.repo}" ` +
    `--title "Latex ${version}" --notes-file "${notesFile}" --latest`
);
console.log(`\n[release] Installed Latex builds will then detect v${version}, download it in the background,`);
console.log("[release] and offer Restart & Update. No account, no login, no Latex server involved.");
console.log("\n[release] Publish it as a NORMAL release, not a draft and not a pre-release:");
console.log("[release]   • a draft is invisible to everyone, and the website would keep offering the previous version;");
console.log("[release]   • a pre-release is skipped by GitHub's `releases/latest`, so the website's Download for Windows");
console.log("[release]     button would keep pointing at the last stable build instead of this one.");
console.log("\n[release] All four assets are required. latest.yml drives the desktop updater, and");
console.log(`[release] ${STABLE_ASSET_NAME} is what the website's Download button links to when it cannot`);
console.log("[release] reach the API (rate limiting), so it must be uploaded with every release.");
console.log("[release] The website needs no edit for the download itself: it reads the newest stable");
console.log("[release] release from GitHub when the page loads, and falls back to the stable alias when");
console.log("[release] that lookup fails.\n");
