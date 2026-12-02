import { DownloadCta } from "./DownloadCta";
import { Icon } from "./Icons";
import { Showcase } from "./Showcase";
import { HERO, HERO_BADGE, INSTALLER_SUPPORT_LINE } from "../content/site";

/**
 * The opening screen.
 *
 * Two columns on desktop, one on narrow screens. The copy is deliberately short:
 * a badge that says what the product is, a three-part headline with the middle
 * phrase carrying the accent, one paragraph, the two actions, and the honest
 * compatibility line. The rest of the viewport belongs to the product visual.
 */
export function Hero() {
  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="hero__glow" aria-hidden="true" />

      <div className="container hero__grid">
        <div className="hero__copy">
          <p className="badge">
            <span className="badge__dot" aria-hidden="true" />
            {HERO_BADGE}
          </p>

          {/* Each phrase is its own line so the headline always reads as three
              short statements, and the accent gradient lands on the middle one. */}
          <h1 className="hero__title" id="hero-title">
            <span>Your AI.</span>
            <span className="grad">Your Workspace.</span>
            <span>Your Freedom.</span>
          </h1>

          <p className="hero__lede">{HERO.lede}</p>

          {/* The primary button resolves the newest stable release itself, so it
              starts the real installer download rather than scrolling the page. */}
          <DownloadCta compact actionsClassName="hero__actions" noteClassName="hero__release">
            <a className="btn btn--secondary" href="#features">
              Explore Features
              <Icon name="arrow-right" size={16} />
            </a>
          </DownloadCta>

          <p className="hero__meta">{INSTALLER_SUPPORT_LINE}</p>
        </div>

        <div className="hero__visual">
          <Showcase />
        </div>
      </div>
    </section>
  );
}
