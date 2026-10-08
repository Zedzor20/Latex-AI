/**
 * Assert the PACKAGED asar contains the shipped form of every fix, so "the
 * build includes this" is a fact about the artifact the user installs rather
 * than an inference from the source tree.
 *
 *   node .freebuff/evidence/check-packaged-asar.mjs
 */
import asar from "@electron/asar";
import fs from "node:fs";

const ASAR = "release/win-unpacked/resources/app.asar";
// The archive lists entries with a leading backslash on Windows, and
// extractFile only accepts that exact form — so resolve through the listing
// rather than assuming a separator.
const entries = asar.listPackage(ASAR);
const read = (rel) => {
  const suffix = rel.replace(/^\/+/, "").replace(/\//g, "\\");
  const found = entries.find((e) => e.replace(/^\\+/, "") === suffix);
  if (!found) throw new Error(`not in archive: ${rel}`);
  // extractFile wants the entry path WITHOUT the listing's leading separator.
  return asar.extractFile(ASAR, found.replace(/^\\+/, "")).toString();
};

const agent = read("dist/main/agent.js");
const term = read("dist/main/interactiveTerminal.js");
const fileOps = read("dist/shared/fileOperations.js");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));

let pass = 0;
let fail = 0;
const ck = (name, ok) => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}`); }
};

ck("packaged agent stores meta.fileOperations on the message", /fileOperations: this\._fileOperationsForMessage/.test(agent));
ck("packaged agent stamps chat/message identity on file events", /chatId: this\.currentConvId/.test(agent));
ck("packaged terminal reuses an already-running session", /existing\.status === "running" && existing\.ptyProcess/.test(term));
ck("packaged terminal coalesces PTY output", /scheduleFlush/.test(term) && /OUTPUT_FLUSH_MS/.test(term));
ck("packaged terminal tracks its scrollback as chunks", /outputLengths/.test(term));
ck("packaged reducer keeps each message's record separate", /operationId === key/.test(fileOps));
ck("installer name follows the app version", pkg.build.nsis.artifactName === "${productName} Setup ${version}.exe");
ck("the artifact version really is what it claims", pkg.version === "1.1.0");

console.log(`\n${pass} passed, ${fail} failed`);
console.log("asar mtime:", fs.statSync(ASAR).mtime.toISOString());
process.exit(fail === 0 ? 0 : 1);
