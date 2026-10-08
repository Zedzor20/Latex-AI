/**
 * Test the scroll-ownership rule — the part of the auto-scroll fix that decides
 * whether a streaming response may touch the reader's position.
 *
 *   node .freebuff/evidence/check-scroll-rule.mjs
 */
import { shouldAutoFollow, resolveFollowTarget } from "../../dist/shared/scrollFollow.js";

let pass = 0;
let fail = 0;
const ck = (name, ok, detail = "") => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
};

const GRACE = 1200;
const gate = (over = {}) => ({
  nearBottom: true,
  sinceUserGestureMs: 99999,
  graceMs: GRACE,
  holdAfterTurn: false,
  ...over
});

// ── WHEN is automatic following allowed ─────────────────────────────────────
ck("following is allowed while the reader is at the bottom", shouldAutoFollow(gate()));
ck("a turn that has ended never moves the view", !shouldAutoFollow(gate({ holdAfterTurn: true })));
ck("a reader who scrolled away is left alone", !shouldAutoFollow(gate({ nearBottom: false })));
ck("a fresh gesture silences following", !shouldAutoFollow(gate({ sinceUserGestureMs: 200 })));
ck("following resumes once the gesture grace expires", shouldAutoFollow(gate({ sinceUserGestureMs: GRACE })));
ck("scrolled away AND just gestured stays put", !shouldAutoFollow(gate({ nearBottom: false, sinceUserGestureMs: 10 })));

// ── WHERE a follow may go: downward only ────────────────────────────────────
ck("no gap to cover means no write", resolveFollowTarget({ scrollTop: 500, scrollHeight: 900, clientHeight: 400 }) === null);
const target = resolveFollowTarget({ scrollTop: 100, scrollHeight: 1000, clientHeight: 400 });
ck("a real gap resolves to the newest content", target === 600, `got ${target}`);
ck("a short viewport resolves to zero, not negative", resolveFollowTarget({ scrollTop: 0, scrollHeight: 200, clientHeight: 400 }) === null);

// ── THE INVARIANT ───────────────────────────────────────────────────────────
// Automatic following must never move the reader up. This is the reported bug,
// stated as a property, over a deterministic sweep of layouts.
let movedUp = 0;
let checked = 0;
let seed = 12345;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
for (let i = 0; i < 20000; i++) {
  const clientHeight = 200 + Math.floor(rand() * 900);
  const scrollHeight = clientHeight + Math.floor(rand() * 4000);
  const scrollTop = Math.floor(rand() * (scrollHeight - clientHeight + 1));
  const t = resolveFollowTarget({ scrollTop, scrollHeight, clientHeight });
  checked++;
  if (t !== null && t < scrollTop) movedUp++;
}
ck(`a follow never resolves upwards (${checked} random layouts)`, movedUp === 0, `${movedUp} moved up`);

// ── A streaming response must only ever advance downward ────────────────────
// Simulates the exact reported situation: the reader is at the bottom while the
// answer grows. Every applied position must be monotonically non-decreasing —
// i.e. the view follows the response and never snaps back up to the sent
// message. Before the fix, the cushioned anchor target was re-applied and the
// sequence went DOWN then UP then UP again.
const clientHeight = 700;
let scrollTop = 0;
let scrollHeight = 700;
const applied = [];
for (let chunk = 0; chunk < 400; chunk++) {
  scrollHeight += 18 + Math.floor(rand() * 30);   // the answer grows
  if (!shouldAutoFollow(gate())) continue;
  const t = resolveFollowTarget({ scrollTop, scrollHeight, clientHeight });
  if (t !== null) { scrollTop = t; applied.push(scrollTop); }
}
let regressions = 0;
for (let i = 1; i < applied.length; i++) if (applied[i] < applied[i - 1]) regressions++;
ck(`following a growing response only advances downward (${applied.length} follows)`, regressions === 0, `${regressions} regressions`);

// ── A reader who scrolls up keeps their position ─────────────────────────────
// Once the reader leaves the bottom, a follow must not be allowed at all, so no
// amount of incoming content can move them.
let held = 3000;
for (let chunk = 0; chunk < 200; chunk++) {
  scrollHeight += 40;
  if (!shouldAutoFollow(gate({ nearBottom: false, sinceUserGestureMs: 5000 }))) continue;
  const t = resolveFollowTarget({ scrollTop: held, scrollHeight, clientHeight });
  if (t !== null) held = t;
}
ck("a reader who scrolled up is not moved by later content", held === 3000, `moved to ${held}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
