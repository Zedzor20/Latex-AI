/**
 * ────────────────────────────────────────────────────────────────────────────
 *  THE HERO SHOWCASE'S EXAMPLE SESSIONS — ILLUSTRATIVE, NOT A RECORDING.
 * ────────────────────────────────────────────────────────────────────────────
 *
 *  The hero visual is drawn in HTML, not captured from the app (see
 *  `components/Showcase.tsx` for why). These three sessions exist so a visitor
 *  can click through what a finished Latex task looks like: the request, the
 *  reasoning line, the agent activity, the changed files with their counts, a
 *  slice of the diff, and the command that ended it.
 *
 *  Every value here is written for the page. Nothing is read from the app, from
 *  a real workspace or from a build; clicking a row only swaps which example is
 *  displayed. The caption under the visual says so on the page itself.
 *
 *  The three sessions deliberately share a shape — six steps, three changed
 *  files, a four-line diff, a two-line terminal — so switching from one to the
 *  next reads as the same job changing hands rather than the window resizing.
 *  The totals in the changed-files header are summed from `files`, so the
 *  numbers can never drift apart from the rows they describe.
 */

export type ShowcaseLineKind = "ctx" | "add" | "del";

/** One line of the code block: a marker (–, +, @@, or a line number) and text. */
export interface ShowcaseCodeLine {
  kind: ShowcaseLineKind;
  marker: string;
  text: string;
}

export interface ShowcaseStep {
  /** What the agent did, before the file or command it did it to. */
  label: string;
  /** The file name or command shown as a chip after the label. */
  chip?: string;
  /** The per-file line counts an edit reports, e.g. "+18 −2". */
  stat?: string;
  /** The same VERIFIED stamp the app puts on a change it checked. */
  verified?: boolean;
}

export interface ShowcaseChangedFile {
  name: string;
  kind: "modified" | "added";
  add: number;
  del: number;
}

export interface ShowcaseConversation {
  id: string;
  /** The sidebar row's title — short, the way the app truncates one. */
  title: string;
  /** The app's own `timeAgo` wording. */
  time: string;
  /** The clock time on the request. */
  clock: string;
  request: string;
  thinking: string;
  duration: string;
  steps: ShowcaseStep[];
  files: ShowcaseChangedFile[];
  diff: ShowcaseCodeLine[];
  terminal: { command: string; result: string };
  done: string;
}

export interface ShowcaseWorkspaceFile {
  id: string;
  name: string;
  path: string;
  state: "modified" | "added" | "unchanged";
  /** Three lines is enough to read as code and short enough to stay one glance. */
  lines: ShowcaseCodeLine[];
}

export interface ShowcaseTreeRow {
  id: string;
  name: string;
  depth: 0 | 1 | 2;
  /** Present on files; folder rows have none and are not selectable. */
  fileId?: string;
}

const line = (kind: ShowcaseLineKind, marker: string, text: string): ShowcaseCodeLine => ({ kind, marker, text });

export const CONVERSATIONS: ShowcaseConversation[] = [
  {
    id: "dark-mode",
    title: "Dark-mode toggle",
    time: "just now",
    clock: "11:29 AM",
    request: "Add a dark-mode toggle to the settings screen and verify the build.",
    thinking:
      "Settings already persist to the local config, so the toggle reads the same key the theme uses — no new storage.",
    duration: "7.4s",
    steps: [
      { label: "Inspecting the workspace" },
      { label: "Read", chip: "SettingsScreen.tsx" },
      { label: "Edit", chip: "SettingsScreen.tsx", stat: "+18 −2", verified: true },
      { label: "Create", chip: "theme.ts", stat: "+12 −0", verified: true },
      { label: "Run", chip: "npm run build" },
      { label: "Verify the result", verified: true }
    ],
    files: [
      { name: "SettingsScreen.tsx", kind: "modified", add: 18, del: 2 },
      { name: "theme.ts", kind: "added", add: 12, del: 0 },
      { name: "styles.css", kind: "modified", add: 6, del: 1 }
    ],
    diff: [
      line("ctx", "@@", "components/SettingsScreen.tsx"),
      line("del", "−", 'const theme = "light";'),
      line("add", "+", "const theme = useTheme();"),
      line("add", "+", "const [mode, setMode] = useState(theme);")
    ],
    terminal: { command: "npm run build", result: "✓ built in 6.28s" },
    done: "Task complete · 3 files changed, build passed"
  },
  {
    id: "api",
    title: "API integration",
    time: "2h ago",
    clock: "9:12 AM",
    request: "Wire the settings screen to the new API and keep the request typed.",
    thinking:
      "The endpoint already returns the shape the settings screen reads, so the client can own the fetch and the screen keeps its state.",
    duration: "9.8s",
    steps: [
      { label: "Inspecting the workspace" },
      { label: "Read", chip: "config.ts" },
      { label: "Create", chip: "client.ts", stat: "+42 −0", verified: true },
      { label: "Edit", chip: "config.ts", stat: "+9 −2", verified: true },
      { label: "Run", chip: "npm run typecheck" },
      { label: "Verify the result", verified: true }
    ],
    files: [
      { name: "client.ts", kind: "added", add: 42, del: 0 },
      { name: "config.ts", kind: "modified", add: 9, del: 2 },
      { name: "SettingsScreen.tsx", kind: "modified", add: 11, del: 6 }
    ],
    diff: [
      line("ctx", "@@", "api/client.ts"),
      line("add", "+", "export async function getSettings(): Promise<Settings> {"),
      line("add", "+", "  const res = await fetch(`${API_BASE}/settings`);"),
      line("add", "+", "  if (!res.ok) throw new Error(`Settings failed: ${res.status}`);")
    ],
    terminal: { command: "npm run typecheck", result: "✓ no type errors" },
    done: "Task complete · 3 files changed, typecheck passed"
  },
  {
    id: "bug-fix",
    title: "Bug fix assistant",
    time: "1d ago",
    clock: "4:48 PM",
    request: "Pasted text disappears from the composer when the window regains focus. Find it and fix it.",
    thinking:
      "The paste handler clears the field before the async clipboard read resolves, so a focus event during that gap drops the text.",
    duration: "11.2s",
    steps: [
      { label: "Inspecting the workspace" },
      { label: "Read", chip: "clipboard.ts" },
      { label: "Edit", chip: "clipboard.ts", stat: "+4 −2", verified: true },
      { label: "Edit", chip: "Composer.tsx", stat: "+7 −9", verified: true },
      { label: "Run", chip: "npm test" },
      { label: "Verify the result", verified: true }
    ],
    files: [
      { name: "Composer.tsx", kind: "modified", add: 7, del: 9 },
      { name: "clipboard.ts", kind: "modified", add: 4, del: 2 },
      { name: "Composer.test.tsx", kind: "added", add: 26, del: 0 }
    ],
    diff: [
      line("ctx", "@@", "components/Composer.tsx"),
      line("del", "−", '  setDraft("");'),
      line("add", "+", "  const pasted = await readClipboard();"),
      line("add", "+", "  if (pasted) setDraft(pasted);")
    ],
    terminal: { command: "npm test", result: "✓ 42 passed" },
    done: "Task complete · 3 files changed, tests passed"
  }
];

/**
 * The sidebar's tree. Folders are plain rows; files open a preview.
 *
 * `fileId` refers to WORKSPACE_FILES, so a row can never open a file that has no
 * preview and a preview can never be unreachable from the tree.
 */
export const WORKSPACE_TREE: ShowcaseTreeRow[] = [
  { id: "src", name: "src", depth: 0 },
  { id: "components", name: "components", depth: 1 },
  { id: "settings", name: "SettingsScreen.tsx", depth: 2, fileId: "settings" },
  { id: "composer", name: "Composer.tsx", depth: 2, fileId: "composer" },
  { id: "api", name: "api", depth: 1 },
  { id: "client", name: "client.ts", depth: 2, fileId: "client" },
  { id: "config", name: "config.ts", depth: 2, fileId: "config" },
  { id: "theme", name: "theme.ts", depth: 0, fileId: "theme" },
  { id: "clipboard", name: "clipboard.ts", depth: 0, fileId: "clipboard" },
  { id: "styles", name: "styles.css", depth: 0, fileId: "styles" },
  { id: "package", name: "package.json", depth: 0, fileId: "package" }
];

export const WORKSPACE_FILES: ShowcaseWorkspaceFile[] = [
  {
    id: "settings",
    name: "SettingsScreen.tsx",
    path: "src/components/SettingsScreen.tsx",
    state: "modified",
    lines: [
      line("ctx", "12", "const theme = useTheme();"),
      line("ctx", "13", "const [mode, setMode] = useState(theme);"),
      line("ctx", "14", "return <ThemeToggle mode={mode} onChange={setMode} />;")
    ]
  },
  {
    id: "composer",
    name: "Composer.tsx",
    path: "src/components/Composer.tsx",
    state: "modified",
    lines: [
      line("ctx", "41", "const pasted = await readClipboard();"),
      line("ctx", "42", "if (pasted) setDraft(pasted);"),
      line("ctx", "43", "setPasting(false);")
    ]
  },
  {
    id: "client",
    name: "client.ts",
    path: "src/api/client.ts",
    state: "added",
    lines: [
      line("ctx", "1", "export async function getSettings(): Promise<Settings> {"),
      line("ctx", "2", "  const res = await fetch(`${API_BASE}/settings`);"),
      line("ctx", "3", "  return (await res.json()) as Settings;")
    ]
  },
  {
    id: "config",
    name: "config.ts",
    path: "src/api/config.ts",
    state: "modified",
    lines: [
      line("ctx", "1", "export const API_BASE = import.meta.env.VITE_API_URL;"),
      line("ctx", "2", "export const REQUEST_TIMEOUT_MS = 8_000;"),
      line("ctx", "3", "export const RETRY_LIMIT = 2;")
    ]
  },
  {
    id: "theme",
    name: "theme.ts",
    path: "src/theme.ts",
    state: "added",
    lines: [
      line("ctx", "1", 'export type Theme = "light" | "dark" | "system";'),
      line("ctx", "2", "export function resolveTheme(mode: Theme) {"),
      line("ctx", "3", '  return mode === "system" ? systemTheme() : mode;')
    ]
  },
  {
    id: "clipboard",
    name: "clipboard.ts",
    path: "src/clipboard.ts",
    state: "modified",
    lines: [
      line("ctx", "7", "export async function readClipboard() {"),
      line("ctx", "8", '  return navigator.clipboard.readText().catch(() => "");'),
      line("ctx", "9", "}")
    ]
  },
  {
    id: "styles",
    name: "styles.css",
    path: "src/styles.css",
    state: "modified",
    lines: [
      line("ctx", "212", '.theme-toggle[data-mode="dark"] {'),
      line("ctx", "213", "  background: var(--panel);"),
      line("ctx", "214", "}")
    ]
  },
  {
    id: "package",
    name: "package.json",
    path: "package.json",
    state: "unchanged",
    lines: [
      line("ctx", "6", '"scripts": {'),
      line("ctx", "7", '  "build": "vite build && tsc -p tsconfig.main.json"'),
      line("ctx", "8", "}")
    ]
  }
];
