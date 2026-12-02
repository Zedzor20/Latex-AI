import { useState, type ReactNode } from "react";
import { Icon } from "./Icons";
import { LINKS } from "../content/site";
import {
  downloadTarget,
  formatInstallerSize,
  formatReleaseDay,
  useLatestRelease,
  type ReleaseInfo
} from "../download/latestRelease";

/**
 * The download call to action, shared by the hero and the download banner.
 *
 * THE BUTTON AND THE LABEL ARE TWO DIFFERENT THINGS
 * The destination comes from `downloadTarget()`, which is pure and never waits on
 * the network, so a failed request for release *details* cannot take the download
 * away. What can be missing is only the label: the exact version and size.
 *
 *   confirming     → the button is already live and points at the newest stable
 *                    installer; the note says the version is still being confirmed
 *   confirmed      → the button uses the exact asset URL GitHub named, and the
 *                    note shows the verified version, size and date
 *   details failed → the button still downloads the newest published installer
 *                    from the stable URL; the note explains what could not be
 *                    confirmed and links to the release history
 *   nothing yet    → GitHub answered that no release is published, so the button
 *                    says so and opens the Releases page instead of pretending
 *
 * WHY THERE IS NO PROGRESS BAR
 * GitHub serves release assets from a host that sends no CORS header, so this page
 * cannot read the bytes being downloaded and cannot draw a truthful percentage; an
 * animated fake bar would be worse than none. The browser's own download manager
 * shows the real progress with pause and resume, and this page reports the state it
 * can actually verify: which version and size it started.
 *
 * `compact` is for the hero, where the facts belong but the longer sentences would
 * only push the first screen taller.
 */

interface DownloadCtaProps {
  /** Extra actions rendered next to the primary download button. */
  children?: ReactNode;
  /** Layout class for the action row, so the hero and the banner keep their own spacing. */
  actionsClassName?: string;
  /** Layout class for the sentence below the actions. */
  noteClassName?: string;
  /** Keep the note to one short sentence (used by the hero). */
  compact?: boolean;
}

export function DownloadCta({
  children,
  actionsClassName = "download__actions",
  noteClassName = "download__note",
  compact = false
}: DownloadCtaProps) {
  const { info, retry } = useLatestRelease();
  const [started, setStarted] = useState(false);
  const target = downloadTarget(info);

  return (
    <>
      <div className={actionsClassName}>
        {target.label === "releases" ? (
          /* Nothing is published: send the visitor where the first release will
             appear rather than to a file that does not exist. */
          <a className="btn btn--primary" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
            <Icon name="external-link" size={16} />
            See GitHub Releases
          </a>
        ) : (
          /*
           * A plain link, deliberately:
           *   • no `target="_blank"` — that would leave an empty tab behind;
           *   • no `download` attribute — it is ignored for a cross-origin URL, and
           *     the file name comes from GitHub's own `Content-Disposition:
           *     attachment` header, which is also what makes the click a download
           *     instead of a navigation.
           */
          <a
            className="btn btn--primary"
            href={target.href}
            onClick={() => setStarted(true)}
            data-download-verified={target.verified ? "true" : "false"}
            data-release-version={info.status === "verified" ? info.release.version : ""}
            data-download-state={started ? "started" : "idle"}
          >
            <Icon name="download" size={17} />
            Download for Windows
          </a>
        )}

        {children}
      </div>

      <p className={noteClassName} role="status">
        {noteText(info, started, compact, retry)}
      </p>
    </>
  );
}

/** The one-line state pill above the download banner's heading. */
export function DownloadStatusPill() {
  const { info } = useLatestRelease();

  if (info.status === "verified") {
    return (
      <p className="download__status">
        <i aria-hidden="true" />
        Latest release: {info.release.version}
      </p>
    );
  }

  const label =
    info.status === "loading"
      ? "Confirming the newest release"
      : info.status === "none"
        ? "No published release yet"
        : "Newest stable build";

  return (
    <p className="download__status download__status--muted">
      <i aria-hidden="true" />
      {label}
    </p>
  );
}

function releasesLink(label: string) {
  return (
    <a className="text-link" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
      {label}
    </a>
  );
}

function noteText(info: ReleaseInfo, started: boolean, compact: boolean, retry: () => void): ReactNode {
  if (info.status === "verified") {
    const { release } = info;
    const facts = [release.version, formatInstallerSize(release.sizeBytes)].filter(Boolean).join(" · ");
    const published = formatReleaseDay(release.publishedAt);

    if (started) {
      return `Your download has started — Latex ${facts}. Progress and pause are in your browser's downloads.`;
    }

    return compact ? (
      `Latest stable build: Latex ${facts}`
    ) : (
      <>
        {`Latest stable build: Latex ${facts}${published ? ` · published ${published}` : ""}. Installed copies update in the background — `}
        {releasesLink("release notes and older versions")}
        .
      </>
    );
  }

  if (info.status === "none") {
    return (
      <>
        {info.message} Nothing is downloadable yet — {releasesLink("GitHub Releases")} lists the installer the moment
        it ships.
      </>
    );
  }

  if (info.status === "loading") {
    return compact
      ? "Confirming the newest version — the download already points at the newest published installer."
      : "Confirming the newest version. The download button already points at the newest published installer, so nothing is blocked while this is checked.";
  }

  // Details could not be confirmed. Say exactly what failed, and be explicit that
  // the download itself still works.
  return (
    <>
      {`${info.message} The button still downloads the newest published Windows installer — `}
      {releasesLink("release notes and every version are on GitHub Releases")}
      .{" "}
      <button className="text-link text-link--button" type="button" onClick={retry}>
        Try again
      </button>
    </>
  );
}
