/**
 * One-off repair: the final-response test's stub model can be left selected in
 * the user's real settings. Pick a working, still-available model and save it.
 *
 * Usage:  node .freebuff/restore-model.mjs
 */
import { _electron as electron } from "playwright";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EXE = join("release", "win-unpacked", "Latex.exe");
if (!existsSync(EXE)) {
  console.error(`Packaged app not found at ${EXE}`);
  process.exit(1);
}

const app = await electron.launch({ executablePath: EXE, args: [], timeout: 120_000 });
try {
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => Boolean(window.latex?.settings?.get), null, { timeout: 60_000 });
  const result = await page.evaluate(async () => {
    const before = await window.latex.settings.get();
    const models = await window.latex.ai.models().catch(() => []);
    // Gemini models are identified by their id shape; the provider field is not
    // always populated for the native Gemini catalogue.
    const available = models.filter((m) => /^models\/gemini/.test(String(m.name)));
    const preferred = [
      "models/gemini-flash-lite-latest",
      "models/gemini-2.5-flash-lite",
      "models/gemini-flash-latest",
      "models/gemini-2.5-flash"
    ];
    const pick = preferred.map((name) => available.find((m) => m.name === name)).find(Boolean) ?? available[0];
    if (!pick) {
      return {
        before: before.selectedModel ?? null,
        error: "no Gemini model available",
        total: models.length,
        sample: models.slice(0, 12).map((m) => `${m.provider ?? "?"}:${m.name}`)
      };
    }
    await window.latex.settings.save({ selectedModel: pick.name });
    const after = await window.latex.settings.get();
    return { before: before.selectedModel ?? null, after: after.selectedModel ?? null, candidates: available.length };
  });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await app.close().catch(() => undefined);
}
