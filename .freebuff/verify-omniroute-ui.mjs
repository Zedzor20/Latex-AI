/**
 * Read-only UI check of the packaged app's OmniRoute settings card.
 *
 * Guards the cleanup: the TEST KEY workflow must be gone ("Test key" button,
 * "Testing…" state, "A key is stored…" wording), no raw `svg…` token may appear
 * as visible text, the stored key must never be rendered, and the separated
 * server/auth states must still be reported. Nothing is written to the profile.
 */
import { _electron as electron } from "playwright";
import { join } from "node:path";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const app = await electron.launch({
  executablePath: join("release", "win-unpacked", "Latex.exe"),
  args: [],
  timeout: 120_000
});

try {
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => Boolean(window.latex?.omniroute?.getStatus), null, { timeout: 60_000 });
  await page.waitForTimeout(2500);

  // Settings → AI providers, where the OmniRoute card lives.
  await page.click(".userPill");
  await page.waitForTimeout(600);
  const openedAi = await page.evaluate(() => {
    const item = Array.from(document.querySelectorAll(".settingsNavItem"))
      .find((node) => /^ai\b|^ai /i.test((node.innerText ?? "").trim()));
    if (!item) return Array.from(document.querySelectorAll(".settingsNavItem")).map((n) => n.innerText.trim());
    item.click();
    return true;
  });
  if (openedAi !== true) throw new Error(`no AI settings tab; tabs were ${JSON.stringify(openedAi)}`);
  await page.waitForTimeout(900);

  const card = await page.evaluate(() => {
    const node = Array.from(document.querySelectorAll(".providerCard"))
      .find((c) => /OmniRoute/.test(c.innerText ?? ""));
    if (!node) return { error: "OmniRoute card not found" };
    const buttons = Array.from(node.querySelectorAll(".providerActions button")).map((b) => (b.innerText || b.textContent || "").trim());
    const inputs = Array.from(node.querySelectorAll("input")).map((i) => ({ type: i.type, value: i.value, placeholder: i.placeholder }));
    const svgs = node.querySelectorAll("svg");
    // Any element whose own text is an icon/tag token would show up here.
    const svgTokens = Array.from(node.querySelectorAll("*"))
      .filter((el) => el.children.length === 0 && /\bsvg/i.test(el.textContent ?? ""))
      .map((el) => el.textContent.trim())
      .filter(Boolean);
    return {
      text: node.innerText.replace(/\s+/g, " "),
      rawText: node.innerText,
      buttons,
      inputs,
      svgCount: svgs.length,
      svgHidden: Array.from(svgs).every((s) => s.getAttribute("aria-hidden") === "true" || s.closest("[aria-hidden='true']")),
      svgTokens,
      cardInnerHtmlHasIconName: /svgSave|svgStart|svgTest|svgRefresh|svgClear|svgOpen/.test(node.innerHTML)
    };
  });
  if (card.error) throw new Error(card.error);

  console.log("\n── OmniRoute settings card ───────────────────────────────");
  console.log(`  text: ${card.text}`);
  console.log(`  action buttons: ${JSON.stringify(card.buttons)}`);
  console.log(`  inputs: ${JSON.stringify(card.inputs)}`);

  check("the TEST KEY button is gone", !card.buttons.some((b) => /^test key$/i.test(b)), JSON.stringify(card.buttons));
  check('no "Testing…" debug state is rendered', !/Testing…/.test(card.rawText));
  check('the "A key is stored" debug wording is gone', !/A key is stored/i.test(card.rawText));
  check("no raw svg token is visible in the card text", !/svg/i.test(card.rawText), card.rawText.slice(0, 160));
  check("no raw svg icon identifiers in the card markup", card.cardInnerHtmlHasIconName === false);
  check("every card icon is decorative (aria-hidden)", card.svgHidden === true, `${card.svgCount} svg nodes`);
  check("no element renders an icon/tag name as its own text", card.svgTokens.length === 0, JSON.stringify(card.svgTokens));
  check("the whole page shows no svg token", !/svg/i.test(await page.evaluate(() => document.body.innerText)));
  check("the API key input is masked", card.inputs.every((i) => i.type === "password"), JSON.stringify(card.inputs));
  check("no stored key is rendered as a value", card.inputs.every((i) => !/\S{12,}/.test(i.value)), JSON.stringify(card.inputs));
  check("the OmniRoute server state is reported", /Not running|Running|Checking/.test(card.text), card.text.slice(0, 120));
  check("a status probe never claims to be starting the gateway", !/Starting…/.test(card.text), card.text.slice(0, 120));

  // The manual start/stop workflow stays, but nothing may be running now.
  const status = await page.evaluate(async () => window.latex.omniroute.refresh());
  console.log(`  live status: ${JSON.stringify(status)}`);
  check("Latex reports OmniRoute stopped while nothing is listening", status?.running === false, JSON.stringify(status));
  check("the state is the offline one, not an auth verdict", status?.state === "offline", String(status?.state));
  check("the stopped state does not claim a key is required", !/key required|auth/i.test(String(status?.state)), String(status?.state));

  await page.screenshot({ path: ".freebuff/verify-omniroute-card.png" }).catch(() => undefined);
} catch (err) {
  failures.push(`run completed — ${err?.message ?? err}`);
  console.log(`  FAIL run completed — ${err?.message ?? err}`);
} finally {
  await app.close().catch(() => undefined);
}

console.log("────────────────────────────────────────────────────────────");
if (failures.length === 0) {
  console.log(`${passed}/${passed} OmniRoute UI checks passed`);
  process.exit(0);
}
console.log(`${passed} passed, ${failures.length} FAILED:`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(1);
