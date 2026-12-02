import { Icon } from "./Icons";
import { Logo } from "./Logo";
import { LICENSE, LINKS } from "../content/site";

/**
 * The footer.
 *
 * Every link is a real destination owned by the project — the repository, its
 * releases, its issue tracker and its licence. There are no social accounts, no
 * contact address and no privacy-policy URL, because none of those exist yet and
 * inventing them would be worse than leaving them out.
 *
 * The note in the bottom row is a statement of fact about this page rather than a
 * policy document: the site ships no analytics, no cookies and no third-party
 * scripts or fonts. It is compact by design — the page should end, not linger.
 */
export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__grid">
          <div className="site-footer__about">
            <Logo />
            <p>
              A free desktop AI workspace for coding and automation: your own providers, a workspace agent you
              control, and an integrated terminal.
            </p>
          </div>

          <nav className="site-footer__col" aria-label="Product">
            <h3>Product</h3>
            <ul>
              <li>
                <a href="#features">Features</a>
              </li>
              <li>
                <a href="#updates">What&rsquo;s New</a>
              </li>
              <li>
                <a href="#faq">FAQ</a>
              </li>
              <li>
                <a href="#download">Download</a>
              </li>
            </ul>
          </nav>

          <nav className="site-footer__col" aria-label="Resources">
            <h3>Resources</h3>
            <ul>
              <li>
                <a href={LINKS.repo} target="_blank" rel="noreferrer noopener">
                  GitHub
                </a>
              </li>
              <li>
                <a href={LINKS.releases} target="_blank" rel="noreferrer noopener">
                  Releases
                </a>
              </li>
              <li>
                <a href={LINKS.issues} target="_blank" rel="noreferrer noopener">
                  Issues
                </a>
              </li>
              <li>
                <a href={LICENSE.url} target="_blank" rel="noreferrer noopener">
                  {LICENSE.name} licence
                </a>
              </li>
            </ul>
          </nav>
        </div>

        <div className="site-footer__bottom">
          <p>© {year} Latex AI · Licensed under {LICENSE.name}</p>
          <p className="site-footer__note">No cookies · No analytics · No third-party scripts or fonts</p>
          <p>
            <a href={LINKS.repo} target="_blank" rel="noreferrer noopener">
              <span className="footer-repo">
                <Icon name="github" size={15} />
                Zedzor20/Latex-AI
              </span>
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
