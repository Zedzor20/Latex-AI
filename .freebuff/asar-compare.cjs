/*
 * Extract a few artifacts from the packaged app.asar and byte-compare them with
 * the freshly generated files on disk. Exit code 0 only when everything matches.
 */
const path = require("path");
const fs = require("fs");
const asar = require("@electron/asar");

const ROOT = path.resolve(__dirname, "..");
const ASAR = path.join(ROOT, "release", "win-unpacked", "resources", "app.asar");

const OUT = path.join(require("os").tmpdir(), "asar-check-out");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const cases = [
  ["build/icon.png", "build/icon.png"],
  ["build/icon.ico", "build/icon.ico"],
  ["build/icon-256.png", "build/icon-256.png"],
  ["dist/renderer/assets/index-5KeRq46h.css", "dist/renderer/assets/index-5KeRq46h.css"],
  ["dist/renderer/assets/latex-logo-CqzMD-rF.png", "src/renderer/src/assets/latex-logo.png"],
];

// On Windows the asar library walks the header by splitting on path.sep, so a
// nested "a/b/c" lookup fails where "a\\b\\c" succeeds. Normalise per platform.
const inArchive = (p) => p.replace(/\//g, path.sep);

let ok = 0;
let bad = 0;
for (const [inAsar, onDisk] of cases) {
  let buf;
  try {
    buf = asar.extractFile(ASAR, inArchive(inAsar));
  } catch (e) {
    console.log(`MISSING  ${inAsar}  (${e.message})`);
    bad++;
    continue;
  }
  const disk = fs.readFileSync(path.join(ROOT, onDisk));
  const same = buf.length === disk.length && buf.equals(disk);
  console.log(`${same ? "MATCH   " : "DIFFER  "} ${inAsar}  asar=${buf.length}B  disk=${disk.length}B`);
  same ? ok++ : bad++;
}

// The CSS inside the asar must carry the sidebar rules we just added.
const css = asar.extractFile(ASAR, inArchive("dist/renderer/assets/index-5KeRq46h.css")).toString("utf8");
for (const needle of ["recentsBody{flex:1 1 auto;min-height:120px}", "recentsSection{flex:1 1 auto;margin-bottom:4px}", "flex:0 0 auto", "overflow-wrap:anywhere"]) {
  const hit = css.includes(needle);
  console.log(`${hit ? "PRESENT " : "ABSENT  "} css:${needle}`);
  hit ? ok++ : bad++;
}

// The packaged OS icon must be the small-LA variant (lots of transparent margin).
const png = asar.extractFile(ASAR, "build/icon.png");
const ihdr = png.indexOf(Buffer.from("IHDR"));
const w = png.readUInt32BE(ihdr + 4);
const h = png.readUInt32BE(ihdr + 8);
console.log(`icon.png ${w}x${h} ${png.length}B`);

console.log(`\n${ok} matched, ${bad} problem(s)`);
process.exit(bad === 0 ? 0 : 1);
