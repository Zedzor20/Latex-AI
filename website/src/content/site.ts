/**
 * ────────────────────────────────────────────────────────────────────────────
 *  EVERY FACT ON THIS WEBSITE COMES FROM THIS FILE.
 * ────────────────────────────────────────────────────────────────────────────
 *
 *  Nothing here is invented, and nothing on the page claims more than the
 *  desktop application actually does. The sources are the application's own
 *  modules, so if a capability changes there, it changes here in one place:
 *
 *    src/shared/updates.ts                          → the release history
 *    src/main/providerService.ts                    → the supported providers
 *    src/renderer/src/components/SettingsScreen.tsx → what each provider needs
 *    src/main/security.ts, tools.ts, agent.ts       → workspace + approval model
 *    src/main/voice.ts, src/shared/vision.ts        → voice and image input
 *
 *  The rules this file keeps:
 *    • version numbers and dates are copied from the application's changelog —
 *      never dated or numbered for the website's benefit;
 *    • provider credential requirements mirror the Settings screen;
 *    • reviews stay empty until real people write them (see `REVIEWS`);
 *    • "free" always means the Latex application, with the third-party
 *      providers' own terms stated plainly next to it;
 *    • no benchmark, statistic, user count or testimonial is ever written here.
 */

/** Links. These are the project's real destinations — no invented URLs. */
export const LINKS = {
  repo: "https://github.com/Zedzor20/Latex-AI",
  releases: "https://github.com/Zedzor20/Latex-AI/releases",
  issues: "https://github.com/Zedzor20/Latex-AI/issues",
  license: "https://github.com/Zedzor20/Latex-AI/blob/main/LICENSE"
} as const;

/**
 * WHERE THE DOWNLOAD COMES FROM.
 *
 * The newest STABLE release is resolved from GitHub's public Releases API when
 * the page loads, so there is no version, size or file name written down here
 * that could go stale. This block is the only thing that decides *where* the
 * answer comes from — change the repository here and the download button, the
 * version it shows and the release link all follow.
 *
 * ── Why GitHub Releases and not Firebase Hosting ──────────────────────────
 * Firebase blocks executable uploads (`.exe`, `.dll`, `.bat`, `.apk`, `.ipa`)
 * on the no-cost Spark plan for projects created after 28 September 2023, and
 * Hosting's free transfer allowance is measured in gigabytes — a single Windows
 * installer is a large share of it per download. GitHub Releases has no such
 * file-type restriction, needs no extra account, no extra billing and no extra
 * bucket, and it is already where `scripts/release.mjs` publishes the installer
 * together with the `latest.yml` the desktop updater reads. One destination for
 * the installer, the update metadata and the release notes.
 *
 * ── The source must stay in step with the release target ──────────────────
 * `scripts/release.mjs` refuses to build a release whose `owner`/`repo` here do
 * not match the repository it publishes to, so the button can never point at a
 * different project's releases than the app updates from.
 */
export const RELEASE_SOURCE = {
  owner: "Zedzor20",
  repo: "Latex-AI",
  /**
   * Public GitHub REST API root. Override only to point at a GitHub Enterprise
   * instance or a proxy that serves the same `releases/latest` payload — and
   * update the `connect-src` list in `firebase.json`, which is what allows the
   * page to call it at all.
   */
  apiBase: "https://api.github.com",
  /**
   * The published installer asset. electron-builder writes
   * `Latex-Setup-<version>.exe` (see `build.nsis.artifactName`), and this pattern
   * is what makes the button pick the installer rather than the `.blockmap` or
   * the `latest.yml` sitting beside it in the same release.
   */
  installerPattern: /^Latex-Setup-.*\.exe$/i
} as const;

/**
 * THE STABLE ASSET — the second half of the download strategy.
 *
 * `Latex-Setup-<version>.exe` cannot be linked without asking GitHub which
 * version is current, and that question can fail: GitHub rate-limits anonymous
 * requests per network, and a rate-limited visitor must still be able to download.
 * So every release also publishes a copy of the installer under this fixed name
 * (see `scripts/release.mjs`), which gives the site a direct download URL that
 * needs no API call at all:
 *
 *   https://github.com/<owner>/<repo>/releases/latest/download/Latex-Setup.exe
 *
 * GitHub's `/releases/latest/` always resolves to the newest release that is not a
 * draft and not a prerelease, so this path can never serve an unreleased or
 * outdated build — and it carries no version number, so it cannot go stale.
 * When the API does answer, the page upgrades to the exact versioned asset URL
 * and shows the verified version and size; when it does not, this URL is the
 * download, and only the version *label* is missing.
 *
 * Keep this name in step with `STABLE_ASSET_NAME` in `scripts/release.mjs`.
 */
export const STABLE_INSTALLER_ASSET = "Latex-Setup.exe";

export const STABLE_INSTALLER_URL =
  `https://github.com/${RELEASE_SOURCE.owner}/${RELEASE_SOURCE.repo}/releases/latest/download/${STABLE_INSTALLER_ASSET}`;

/** The Windows build is the only installer target the project currently ships. */
export const INSTALLER_PLATFORM = "Windows 10/11 · 64-bit";

/** The short compatibility line under the download buttons. */
export const INSTALLER_SUPPORT_LINE = `${INSTALLER_PLATFORM} · Free to use · No Latex account required`;

/** Navbar destinations — each `id` is a real section id on the page. */
export const NAV_ITEMS = [
  { id: "features", label: "Features" },
  { id: "why", label: "Why Latex" },
  { id: "reviews", label: "Reviews" },
  { id: "updates", label: "What's New" },
  { id: "faq", label: "FAQ" }
] as const;

/** The hero badge. A statement of what the product is, not a marketing claim. */
export const HERO_BADGE = "Free AI coding & automation";

export const HERO = {
  lede:
    "Latex AI is a free desktop AI assistant for coding, workspace tasks and automation. Choose your models, work on real project files, and turn ideas into results on your own machine."
} as const;

/* ────────────────────────────────────────────────────────────────────────────
 * FEATURES — exactly five, in the order the page presents them.
 *
 * Feature 2 (Chat + Main Agent) is the one that carries the product's identity,
 * so the grid gives it the widest cell and a slightly stronger treatment. Each
 * `note` states the honest boundary of the capability rather than decorating it.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface Feature {
  icon: string;
  title: string;
  /** Two or three short lines. Anything longer belongs in the FAQ. */
  body: string;
  /** The honest limit of the capability, or the nuance a buyer would ask about. */
  note: string;
  /**
   * Optional two-part breakdown, used by the Chat/Main Agent card where the
   * distinction *is* the feature and a paragraph would bury it.
   */
  modes?: { name: string; detail: string }[];
  /**
   * Optional list of names the application really supports, rendered as small
   * chips. Used where naming them is the feature — the chips are the same
   * providers the settings screen offers, never a wish list.
   */
  chips?: string[];
  /** An optional single link — used where the feature points at real releases. */
  action?: { label: string; href: string; external?: boolean };
}

export const FEATURES: Feature[] = [
  {
    icon: "layers",
    title: "Access AI models in one place",
    body: "Bring the providers you already use into one place, and pick a model per conversation.",
    chips: ["Gemini", "OpenRouter", "Groq", "MiniMax", "Puter", "Ollama", "OmniRoute"],
    note: "Not every model is free: hosted providers bill on their own terms, while Ollama and OmniRoute run on your machine."
  },
  {
    icon: "agent",
    title: "Chat + autonomous automation",
    body: "One switch in the composer decides whether Latex answers you or goes to work.",
    modes: [
      { name: "Chat", detail: "Conversations, explanations and coding help. It never touches your files." },
      {
        name: "Main Agent",
        detail: "Reads and edits files, searches the project, runs commands, reports what changed."
      }
    ],
    note: "Nothing outside the approved workspace is reachable; writes follow your approval mode."
  },
  {
    icon: "terminal",
    title: "Work directly with your projects",
    body:
      "Choose a workspace and let the agent create, inspect, edit and organize files with the tools it supports, with a real diff to review first.",
    note: "Always inside one approved folder — this is not unrestricted control of your computer."
  },
  {
    icon: "shield",
    title: "Choose your AI, your way",
    body: "Pick the provider and model that fit the task, and supply only the credentials that provider asks for.",
    note: "Keys you enter stay on your device. Latex needs no account to install or update."
  },
  {
    icon: "refresh",
    title: "Regular improvements",
    body:
      "Fixes, refinements and new capabilities ship regularly; installed copies download and install new versions in the background.",
    note: "Only releases that actually shipped are listed — never a plan.",
    action: { label: "See What's New", href: "#updates" }
  }
];

/* ────────────────────────────────────────────────────────────────────────────
 * WHY LATEX AI — a slim strip between the feature grid and the rest of the page,
 * not a second landing page. Four benefits, one line each.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface Benefit {
  icon: string;
  title: string;
  body: string;
}

export const WHY_BENEFITS: Benefit[] = [
  { icon: "gift", title: "Free to Use", body: "The Latex application itself costs nothing." },
  { icon: "agent", title: "Your Workspace", body: "Work on files in the workspace you authorize." },
  { icon: "layers", title: "Flexible AI Providers", body: "Choose from supported providers and models." },
  { icon: "code", title: "Built for Developers", body: "Conversations, coding and automation in one desktop app." }
];

/**
 * The qualifier that must travel with the word "free" wherever it appears. It is
 * deliberately not a promise of local-only processing or zero third-party cost:
 * neither would be true for a hosted provider.
 */
export const WHY_QUALIFIER =
  "Latex is free; the models you reach through a hosted provider are billed by that provider, under that provider's own terms and limits.";

/* ────────────────────────────────────────────────────────────────────────────
 * THE RELEASE TIMELINE
 * ────────────────────────────────────────────────────────────────────────────
 *  Copied from the application's changelog (`src/shared/updates.ts`), which
 *  feeds the in-app "What's New" dialog. These are shipped releases with real
 *  dates — the timeline is never padded with planned or invented work.
 *
 *  To add a release: add one entry at the TOP and change nothing else. The
 *  section renders whatever is in this array, and `scripts/release.mjs` refuses
 *  to publish a version that is missing from it.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface ReleaseEntry {
  version: string;
  date: string;
  name: string;
  /** Grouped exactly as the application groups them. */
  added: string[];
  fixed: string[];
  improved: string[];
}

export const RELEASES: ReleaseEntry[] = [
  {
    version: "1.2.0",
    date: "2026-10-07",
    name: "Fast startup & real automatic updates",
    added: [
      "Automatic updates: installed releases detect, download and install new versions on their own — no account and no manual installer download",
      "A quiet update indicator that shows download progress and offers Restart & Update without taking over the window",
      "Image generation for providers that expose it"
    ],
    fixed: [
      "Startup could stall while loading the local config that holds every conversation",
      "An Ollama status check spawned a synchronous child process on every poll when the local server was not running"
    ],
    improved: [
      "Latex opens faster and stays responsive while providers and models are discovered in the background",
      "Provider and gateway polling backs off instead of running at a fixed hot cadence"
    ]
  },
  {
    version: "1.1.0",
    date: "2026-10-03",
    name: "Real-time Thinking & polished workspace",
    added: [
      "Real-time Thinking box: reasoning streams live from the provider instead of appearing at the end",
      "Live file-writing previews that stream real file content as it is produced",
      "Persistent task checkpoints so an interrupted task can be continued after a restart"
    ],
    fixed: [
      "Thinking and agent activity could arrive in one burst instead of streaming",
      "Live Thinking and agent activity panels could be squeezed to a sliver in long conversations"
    ],
    improved: [
      "Response streaming is frame-aligned, so text paints as it arrives",
      "Thinking and agent activity are separate, clearly structured panels",
      "Command output is collapsible, with the exit code always visible"
    ]
  },
  {
    version: "1.0.0",
    date: "2026-09-13",
    name: "First release",
    added: [
      "Main agent mode with real file reading, editing and command execution",
      "Chat mode for conversation-only questions",
      "Multiple providers: Gemini, Puter, Ollama, OmniRoute, OpenRouter, Groq, MiniMax"
    ],
    fixed: [],
    improved: []
  }
];

/* ────────────────────────────────────────────────────────────────────────────
 * REVIEWS
 * ────────────────────────────────────────────────────────────────────────────
 *  DELIBERATELY EMPTY. There are no real user reviews yet, so the section shows
 *  an honest "Built for Developer Feedback" panel rather than fabricated
 *  testimonials, invented names, or a star rating nobody gave.
 *
 *  To publish real feedback: add entries here (with the author's permission and
 *  the wording they actually wrote) and set `quote`, `author`, `role` — the
 *  section renders the cards and drops the feedback panel automatically.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface Review {
  quote: string;
  author: string;
  /** Optional: what they use Latex for. */
  context?: string;
  /** Optional public link to the original message, so it can be verified. */
  sourceUrl?: string;
}

export const REVIEWS: Review[] = [];

/** Feedback goes to the project's issue tracker — the real destination. */
export const FEEDBACK_URL = LINKS.issues;

/* ────────────────────────────────────────────────────────────────────────────
 * FAQ — the seven questions that decide a download, answered with the
 * application's real behaviour rather than the friendliest possible phrasing.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface FaqItem {
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "What is Latex AI?",
    answer:
      "A free desktop application for Windows that puts an AI assistant and a workspace agent in one place. In Chat you ask questions and think through problems; in Main Agent you point it at a folder you authorize and it reads, edits and runs things there, showing you the change before you accept it."
  },
  {
    question: "Is Latex AI free?",
    answer:
      "The application is free to download and use — no licence fee, no subscription, no trial timer and no account. The AI models you connect through it are separate: a hosted provider bills you under its own terms, while Ollama and OmniRoute run on your own machine and Puter connects with a free sign-in."
  },
  {
    question: "Do I need an API key?",
    answer:
      "It depends on the provider you choose. Gemini, OpenRouter, Groq and MiniMax require an API key that you create with that provider; Ollama needs no key because it runs on your PC; Puter uses a free Puter sign-in instead of a developer key; and OmniRoute needs a key only if your gateway instance requires one. Keys you save are stored on your device."
  },
  {
    question: "What is the difference between Chat and Main Agent?",
    answer:
      "Chat is conversation only: explanations, brainstorming, code review and questions. It never touches your files. Main Agent is the workspace agent — with tools for reading and writing files, searching a project, running commands and reviewing diffs — and it works only inside the folder you approve, under your approval mode."
  },
  {
    question: "Which AI providers and models are supported?",
    answer:
      "Google Gemini, OpenRouter, Groq, MiniMax, Puter, a local Ollama server, and a local OmniRoute gateway. The model list is loaded from the providers you have configured, so what you can pick reflects what your own accounts and machines can actually reach — and models differ in what they support, including vision and reasoning."
  },
  {
    question: "How does Latex AI update?",
    answer:
      "Installed copies check for a newer stable release in the background, download it silently, and offer Restart & Update without interrupting you — the restart is refused while an agent task or a terminal session is running. You can also download the current installer from the button on this page at any time."
  },
  {
    question: "Where can I report a bug or request a feature?",
    answer:
      "Open an issue on the GitHub repository. Reports that include the steps to reproduce, what you expected and what happened instead are the fastest to act on, and feature requests are read even when they cannot be scheduled immediately."
  }
];

/** Legal/attribution — the licence the repository actually ships. */
export const LICENSE = {
  name: "Apache-2.0",
  url: LINKS.license
} as const;
