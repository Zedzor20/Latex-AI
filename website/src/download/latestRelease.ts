/**
 * ────────────────────────────────────────────────────────────────────────────
 *  THE DOWNLOAD, AND THE RELEASE INFORMATION ABOUT IT — TWO SEPARATE THINGS.
 * ────────────────────────────────────────────────────────────────────────────
 *
 *  WHY THIS FILE WAS RESTRUCTURED
 *  The previous version derived the button's URL from the release-information
 *  request, which meant one failure disabled both: when GitHub rate-limited the
 *  anonymous API call, the page showed "Release information unavailable" and a
 *  visitor had no way to download anything. That is the wrong failure mode — the
 *  installer is a fixed public file, and the version *label* is a nicety.
 *
 *  So the two concerns are now split, deliberately and visibly:
 *
 *    downloadTarget(info)   →  WHERE THE BUTTON GOES. Pure, synchronous, never
 *                             depends on a request succeeding.
 *    useLatestRelease()     →  WHAT WE KNOW ABOUT IT (version, size, date) and
 *                             the honest reason when we do not know.
 *
 *  Two URLs exist, and the button prefers the first:
 *
 *    1. THE EXACT ASSET, when the API answered:
 *       `assets[].browser_download_url` from `/repos/{owner}/{repo}/releases/latest`
 *       Node-counted, version-checked, host-checked, with the size GitHub reports.
 *       Version and size are shown only when this path produced them.
 *
 *    2. THE STABLE ASSET, always, with no API call at all:
 *       `…/releases/latest/download/Latex-Setup.exe`
 *       Every release publishes a copy of the installer under that fixed name
 *       (see `scripts/release.mjs`). GitHub resolves `/releases/latest/` to the
 *       newest release that is neither a draft nor a prerelease, so this can never
 *       serve an unreleased, prerelease or outdated build, and because the name
 *       carries no version it cannot go stale.
 *
 *  The only state in which the button does NOT lead to a file is `none`: GitHub
 *  answered, and said there is no published release yet. Then the button says so
 *  and points at the Releases page, because pretending a download exists would be
 *  worse than admitting there is nothing to download yet.
 *
 *  NEVER A DRAFT OR PRERELEASE
 *  Both paths are draft- and prerelease-proof: `/releases/latest` (API) excludes
 *  them by definition, and the response is re-checked for `draft`/`prerelease`
 *  flags before anything is shown; `/releases/latest/download/…` (web) is defined
 *  the same way by GitHub.
 *
 *  WHY THERE IS NO IN-PAGE PROGRESS BAR
 *  GitHub serves release assets as `Content-Disposition: attachment` from a host
 *  that sends no `Access-Control-Allow-Origin`, so this page cannot read the bytes
 *  being downloaded and cannot draw a truthful percentage. The browser's own
 *  download manager shows the real progress with pause and resume; this page
 *  reports only what it can verify — which version and size it started.
 */

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { LINKS, RELEASE_SOURCE, STABLE_INSTALLER_URL } from "../content/site";

/** A release whose installer asset GitHub's answer has confirmed. */
export interface LatestRelease {
  /** Version from the release tag, without a leading `v`. */
  version: string;
  /** ISO date GitHub reports for the release. Empty when it did not say. */
  publishedAt: string;
  /** Installer size in bytes. Undefined when GitHub did not report one. */
  sizeBytes?: number;
  /** File name of the versioned installer asset. */
  assetName: string;
  /** Direct download URL of that asset, as reported by GitHub. */
  installerUrl: string;
  /** The release's own page, for notes and older versions. */
  releaseUrl: string;
}

/**
 * Why the version and size could not be confirmed. Kept distinct because the
 * sentence a visitor reads is different for each, and because "we could not ask"
 * must never be presented as "there is nothing to download".
 */
export type UnconfirmedReason = "rate-limited" | "network" | "server" | "invalid" | "no-installer";

export type ReleaseInfo =
  /** The lookup is still running. The download button is already usable. */
  | { status: "loading" }
  /** GitHub confirmed the newest stable release and its installer asset. */
  | { status: "verified"; release: LatestRelease }
  /** The lookup failed. The stable direct download still stands; only labels are missing. */
  | { status: "unconfirmed"; reason: UnconfirmedReason; message: string }
  /** GitHub answered: no release has been published yet. */
  | { status: "none"; message: string };

/** Where the download button points, and how much of it is confirmed. */
export interface DownloadTarget {
  href: string;
  /** True only when GitHub named this exact asset for the newest stable release. */
  verified: boolean;
  /** `releases` means there is nothing to download yet, so the button says so. */
  label: "download" | "releases";
}

/**
 * The button's destination. Pure and synchronous on purpose: it takes the
 * current information and returns a URL, so no network failure can remove the
 * download — the worst case is that the exact version is not named.
 */
export function downloadTarget(info: ReleaseInfo): DownloadTarget {
  if (info.status === "verified") {
    return { href: info.release.installerUrl, verified: true, label: "download" };
  }
  if (info.status === "none") {
    return { href: LINKS.releases, verified: false, label: "releases" };
  }
  // Loading, or the lookup failed: the stable asset URL needs no release data.
  return { href: STABLE_INSTALLER_URL, verified: false, label: "download" };
}

/**
 * A download that never completes looks exactly like a broken button, so the
 * request is bounded. Ten seconds is far longer than this API needs when it is
 * reachable at all — and the download button does not wait for it.
 */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * The button sends the visitor to a URL this page did not construct in one case:
 * the asset URL comes from GitHub's answer. Only GitHub's own asset hosts are
 * accepted, so a release crafted to point elsewhere is refused and the stable
 * URL is used instead.
 */
const TRUSTED_ASSET_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com"
]);

function isTrustedAssetUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && TRUSTED_ASSET_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function isTrustedReleaseUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname === "github.com";
  } catch {
    return false;
  }
}

/** The installer among a release's assets, or undefined when there is none. */
function findInstaller(assets: unknown[]): { name: string; url: string; size?: number } | undefined {
  for (const entry of assets) {
    if (typeof entry !== "object" || entry === null) continue;
    const asset = entry as Record<string, unknown>;
    const name = typeof asset.name === "string" ? asset.name : "";
    const url = typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
    if (!name || !url) continue;
    // The versioned installer, never the stable alias (that is the fallback, not
    // the asset we report) and never the `.blockmap` or `latest.yml` beside it.
    if (!RELEASE_SOURCE.installerPattern.test(name)) continue;
    if (!isTrustedAssetUrl(url)) continue;
    const size = typeof asset.size === "number" && asset.size > 0 ? asset.size : undefined;
    return { name, url, size };
  }
  return undefined;
}

/**
 * Turn an API answer into one of the page's states. Every field is type-checked
 * before it is used, so an unexpected payload produces a sentence rather than a
 * broken button or a blank line.
 */
function interpretRelease(payload: unknown): ReleaseInfo {
  if (typeof payload !== "object" || payload === null) {
    return {
      status: "unconfirmed",
      reason: "invalid",
      message: "GitHub's release information could not be read."
    };
  }
  const release = payload as Record<string, unknown>;

  // `/releases/latest` already excludes drafts and prereleases; this is a second
  // line of defence so an unfinished release can never become the public download.
  if (release.draft === true || release.prerelease === true) {
    return {
      status: "none",
      message: "Only stable releases are offered here — the newest release is not final yet."
    };
  }

  const tag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const version = tag.replace(/^v/i, "");
  if (!version) {
    return {
      status: "unconfirmed",
      reason: "invalid",
      message: "The newest release has no usable version number."
    };
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const installer = findInstaller(assets);
  if (!installer) {
    return {
      status: "unconfirmed",
      reason: "no-installer",
      message: `Release ${version} is published, but its Windows installer has not been attached yet.`
    };
  }

  return {
    status: "verified",
    release: {
      version,
      publishedAt: typeof release.published_at === "string" ? release.published_at : "",
      sizeBytes: installer.size,
      assetName: installer.name,
      installerUrl: installer.url,
      releaseUrl: isTrustedReleaseUrl(release.html_url) ? release.html_url : LINKS.releases
    }
  };
}

async function requestReleaseInfo(): Promise<ReleaseInfo> {
  const url = `${RELEASE_SOURCE.apiBase}/repos/${RELEASE_SOURCE.owner}/${RELEASE_SOURCE.repo}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // A deliberately plain GET: no custom headers (which would force a CORS
    // preflight the API does not need to answer), no credentials and no caching.
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal
    });

    if (response.status === 404) {
      return {
        status: "none",
        message: "The first Windows release has not been published yet. It will appear here as soon as it is."
      };
    }
    if (response.status === 403 || response.status === 429) {
      return {
        status: "unconfirmed",
        reason: "rate-limited",
        message: "GitHub is limiting how often this network can ask for release details."
      };
    }
    if (!response.ok) {
      return {
        status: "unconfirmed",
        reason: "server",
        message: `GitHub could not answer the release request (status ${response.status}).`
      };
    }

    return interpretRelease(await response.json());
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === "AbortError";
    return {
      status: "unconfirmed",
      reason: "network",
      message: aborted
        ? "The release request took too long to answer."
        : "The release details could not be reached."
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * ONE REQUEST PER PAGE, SHARED BY EVERY DOWNLOAD BUTTON
 * ────────────────────────────────────────────────────────────────────────────
 * The hero and the download banner both show the button. Asking GitHub twice for
 * the same answer would waste a rate-limit slot and could leave the two buttons
 * disagreeing about the version, so the answer lives here in one small store that
 * both read. The *download target* never depends on this store at all.
 */
let info: ReleaseInfo = { status: "loading" };
let inFlight: Promise<ReleaseInfo> | null = null;
const listeners = new Set<() => void>();

function publish(next: ReleaseInfo): void {
  info = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getInfo(): ReleaseInfo {
  return info;
}

/** Start (or restart) the lookup. Concurrent callers share one request. */
export function loadLatestRelease({ refresh = false } = {}): Promise<ReleaseInfo> {
  if (inFlight && !refresh) return inFlight;
  if (refresh) inFlight = null;
  publish({ status: "loading" });
  inFlight = requestReleaseInfo().then((next) => {
    inFlight = null;
    // A refresh that overlapped a newer one must not overwrite the newer answer.
    if (info.status === "loading") publish(next);
    return info;
  });
  return inFlight;
}

/** The current release information, and a way to ask again after a failure. */
export function useLatestRelease(): { info: ReleaseInfo; retry: () => void } {
  const current = useSyncExternalStore(subscribe, getInfo, getInfo);

  useEffect(() => {
    // Only the first subscriber starts the request; the second one joins it.
    if (getInfo().status === "loading" && !inFlight) void loadLatestRelease();
  }, []);

  const retry = useMemo(() => () => void loadLatestRelease({ refresh: true }), []);

  return { info: current, retry };
}

/** A file size a visitor can compare against their connection, or nothing. */
export function formatInstallerSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes >= 100 ? Math.round(megabytes) : megabytes.toFixed(1)} MB`;
}

/** A release date in the visitor's own locale. Empty when GitHub gave none. */
export function formatReleaseDay(publishedAt: string): string {
  if (!publishedAt) return "";
  const parsed = new Date(publishedAt);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}
