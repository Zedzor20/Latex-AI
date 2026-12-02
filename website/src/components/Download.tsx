import { DownloadCta, DownloadStatusPill } from "./DownloadCta";
import { Icon } from "./Icons";
import { Reveal } from "./Reveal";
import { INSTALLER_PLATFORM, LICENSE, LINKS } from "../content/site";

/**
 * The download banner.
 *
 * The primary button downloads the newest stable Windows installer directly — the
 * visitor never has to find a release page to get the file. The version and size
 * beside it are read from GitHub's answer for that release, so they are either
 * correct or not shown at all, and "View on GitHub" stays for the repository,
 * release notes and older versions.
 *
 * This section is deliberately the shortest on the page: pill, heading, one
 * sentence, two actions, one line of verified facts.
 */
export function Download() {
  return (
    <section className="section" id="download" aria-labelledby="download-title">
      <div className="container">
        <Reveal className="download">
          <div className="download__glow" aria-hidden="true" />

          <div className="download__inner">
            <DownloadStatusPill />

            <h2 className="download__title" id="download-title">
              Ready to Build Something?
            </h2>
            <p className="download__lede">
              Point Latex at a project, ask for the change, and review the diff it made — coding and automation in one
              desktop app, with the models you choose.
            </p>

            <DownloadCta>
              <a className="btn btn--secondary" href={LINKS.repo} target="_blank" rel="noreferrer noopener">
                <Icon name="github" size={16} />
                View on GitHub
              </a>
            </DownloadCta>

            <ul className="download__meta">
              <li>{INSTALLER_PLATFORM}</li>
              <li>Free — no subscription, no account</li>
              <li>Updates install in the background</li>
              <li>
                <a className="text-link" href={LICENSE.url} target="_blank" rel="noreferrer noopener">
                  {LICENSE.name}
                </a>
              </li>
            </ul>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
