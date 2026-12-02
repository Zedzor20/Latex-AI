import type { ReactNode } from "react";

/**
 * The site's entire icon set, drawn inline.
 *
 * Why hand-written SVGs instead of an icon package: the page needs about
 * fifteen glyphs, and a dependency would ship far more than that to every
 * visitor. They inherit `currentColor` and stay crisp at any size.
 *
 * Icon names are part of the content contract: `content/site.ts` refers to them by
 * name, and the `IconName` type makes a typo a compile error rather than a
 * blank space on the page.
 */

const ICONS = {
  /* Product capabilities */
  code: (
    <>
      <polyline points="9 6 3 12 9 18" />
      <polyline points="15 6 21 12 15 18" />
    </>
  ),
  agent: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" />
      <path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21" />
      <circle cx="12" cy="12" r="1.6" />
    </>
  ),
  /* "Thinking" is drawn as a sparkle — the visual for reasoning in the app. */
  brain: (
    <>
      <path d="M12 3.2l1.7 4.9 4.9 1.7-4.9 1.7L12 16.4l-1.7-4.9L5.4 9.8l4.9-1.7L12 3.2Z" />
      <path d="M18.5 16.2l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z" />
    </>
  ),
  layers: (
    <>
      <path d="M12 3 3 8.4l9 5.4 9-5.4L12 3Z" />
      <path d="m3 15.6 9 5.4 9-5.4" />
    </>
  ),
  split: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M12 4v16" />
    </>
  ),
  terminal: (
    <>
      <polyline points="4.5 7 9.5 12 4.5 17" />
      <line x1="12.5" y1="18" x2="19.5" y2="18" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <circle cx="8.6" cy="10" r="1.5" />
      <path d="m20.5 16-4.8-4.6L7.5 19.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20.5 12a8.5 8.5 0 1 1-2.8-6.3" />
      <polyline points="20.5 3.5 20.5 8.2 15.8 8.2" />
    </>
  ),
  gift: (
    <>
      <rect x="3" y="8" width="18" height="12.5" rx="2.5" />
      <path d="M3 12.4h18M12 8v12.5" />
      <path d="M12 8S10.6 3.5 8.3 3.5a2.4 2.4 0 0 0 0 4.5H12Zm0 0s1.4-4.5 3.7-4.5a2.4 2.4 0 0 1 0 4.5H12Z" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l8 3v6.1c0 4.8-3.3 8.1-8 9.4-4.7-1.3-8-4.6-8-9.4V6l8-3Z" />
      <path d="m8.8 12.2 2.2 2.2 4.2-4.4" />
    </>
  ),

  /* Interface */
  plus: (
    <>
      <path d="M12 5.2v13.6M5.2 12h13.6" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  close: (
    <>
      <path d="M6 6l12 12M18 6 6 18" />
    </>
  ),
  "chevron-down": <polyline points="6 9.5 12 15.5 18 9.5" />,
  "arrow-right": (
    <>
      <path d="M4.5 12h14" />
      <polyline points="13 6.5 18.5 12 13 17.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.8v11" />
      <polyline points="7.2 11.2 12 16 16.8 11.2" />
      <path d="M4.5 20h15" />
    </>
  ),
  "external-link": (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11.5 12.5" />
      <path d="M18 14.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5" />
    </>
  ),
  check: <polyline points="5 12.8 9.6 17.4 19 7" />,
  loader: <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />,
  message: <path d="M20.5 11.8a8.2 8.2 0 0 1-8.2 8.2H9.4L4.5 22.2l1.6-4.3a8.2 8.2 0 1 1 14.4-6.1Z" />,
  star: <path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8L12 3.6Z" />
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

/** GitHub's mark is a filled glyph rather than a stroked one. */
const FILLED = new Set<string>(["github"]);

const GITHUB_MARK =
  "M12 2C6.48 2 2 6.58 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.63.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.34 1.12 2.91.85.09-.66.35-1.12.63-1.38-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.4 9.4 0 0 1 2.5-.34c.85 0 1.71.12 2.5.34 1.9-1.32 2.74-1.05 2.74-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.93-2.35 4.79-4.58 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.02 10.02 0 0 0 22 12.25C22 6.58 17.52 2 12 2Z";

export interface IconProps {
  name: IconName | "github";
  size?: number;
  className?: string;
}

export function Icon({ name, size = 18, className }: IconProps) {
  if (name === "github") {
    return (
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
      >
        <path d={GITHUB_MARK} />
      </svg>
    );
  }

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  );
}

/** True when a data-supplied icon name has a drawing behind it. */
export function hasIcon(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, name) || FILLED.has(name);
}
