import { Icon } from "./Icons";
import { Reveal } from "./Reveal";
import { LINKS, RELEASES, type ReleaseEntry } from "../content/site";

/** The three groups every release uses, in the order the app presents them. */
const GROUPS = [
  { key: "added", label: "New" },
  { key: "fixed", label: "Fixed" },
  { key: "improved", label: "Improved" }
] as const;

/**
 * How many items are shown per group in the featured release.
 *
 * One: the three headings then read as a scannable summary of what a release
 * changed, and the card stays roughly the height of the column beside it. Two per
 * group made this the tallest section on the page and left a column of empty
 * space next to it; every item is one click away on the release page, which the
 * card links to directly above this constant's own footnote.
 */
const ITEMS_PER_GROUP = 1;

/**
 * How the update mechanism behaves, in three lines.
 *
 * These are not marketing claims: all three describe code that ships in the app
 * (`src/main/updateService.ts` — automatic download with an explicit restart, and
 * an install refused while an agent task or a terminal session is live) and all
 * three are already stated in the FAQ. They are repeated here because this is the
 * section about updating, and because the alternative was a column of empty space.
 */
const UPDATE_FACTS = [
  "Installed copies check for a newer stable release in the background — no account, no manual download.",
  "A found update downloads silently. Nothing restarts on its own.",
  "The install is refused while an agent task or a terminal session is running, so it cannot kill live work.",
  "Settings → Updates has a Check for Updates button that works at any time."
];

/** A release date in the visitor's own locale, falling back to the raw value. */
function formatDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function itemsFor(release: ReleaseEntry, key: (typeof GROUPS)[number]["key"]): string[] {
  if (key === "added") return release.added;
  if (key === "fixed") return release.fixed;
  return release.improved;
}

/**
 * What's New — compact, and only ever the real thing.
 *
 * The newest release gets the space: its version, date, name and at most two
 * lines per group, taken verbatim from the application's own changelog. Earlier
 * releases collapse to one row each so the section stays short instead of
 * becoming a second page.
 *
 * Nothing is dated or numbered for the website's benefit, and if the changelog
 * were ever empty the section degrades to a link to the Releases page rather
 * than rendering an empty shell or an invented version.
 */
export function Updates() {
  const [latest, ...earlier] = RELEASES;

  return (
    <section className="section section--alt" id="updates" aria-labelledby="updates-title">
      <div className="container">
        <Reveal className="section__head section__head--row">
          <div>
            <span className="eyebrow">What&rsquo;s New</span>
            <h2 className="section__title" id="updates-title">
              Regular updates, listed as they ship
            </h2>
          </div>
          <a className="btn btn--secondary btn--sm" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
            <Icon name="external-link" size={15} />
            Releases on GitHub
          </a>
        </Reveal>

        {latest ? (
          <div className="releases">
            <Reveal as="article" className="release">
              <div className="release__head">
                <p className="release__version">v{latest.version}</p>
                <p className="release__meta">
                  <span className="release__name">{latest.name}</span>
                  <span className="release__date">{formatDate(latest.date)}</span>
                </p>
              </div>

              <div className="release__groups">
                {GROUPS.map((group) => {
                  const items = itemsFor(latest, group.key).slice(0, ITEMS_PER_GROUP);
                  if (items.length === 0) return null;
                  return (
                    <div className="release__group" data-kind={group.key} key={group.key}>
                      <h3>{group.label}</h3>
                      <ul>
                        {items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </Reveal>

            {earlier.length > 0 ? (
              <Reveal className="release-side">
                <div className="release-list">
                  {earlier.map((release) => (
                    <div className="release-row" key={release.version}>
                      <span className="release-row__version">v{release.version}</span>
                      <span className="release-row__name">{release.name}</span>
                      <span className="release-row__date">{formatDate(release.date)}</span>
                    </div>
                  ))}
                </div>

                <div className="release-howto">
                  <h3>
                    <Icon name="refresh" size={14} />
                    How updates work
                  </h3>
                  <ul>
                    {UPDATE_FACTS.map((fact) => (
                      <li key={fact}>{fact}</li>
                    ))}
                  </ul>
                </div>

                <p className="release-list__note">
                  Full notes, checksums and every earlier version live on the{" "}
                  <a className="text-link" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
                    GitHub Releases page
                  </a>
                  .
                </p>
              </Reveal>
            ) : null}
          </div>
        ) : (
          <Reveal className="release-list">
            <p className="release-list__note">
              Release notes appear here as versions ship; the{" "}
              <a className="text-link" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
                GitHub Releases page
              </a>{" "}
              is the source of truth in the meantime.
            </p>
          </Reveal>
        )}
      </div>
    </section>
  );
}
