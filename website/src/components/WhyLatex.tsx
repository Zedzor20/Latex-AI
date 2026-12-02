import { Icon, type IconName } from "./Icons";
import { Reveal } from "./Reveal";
import { WHY_BENEFITS, WHY_QUALIFIER } from "../content/site";

/**
 * Why Latex AI — a slim strip, not a second landing page.
 *
 * Four benefits in one row, one line each, so the section costs the reader a few
 * seconds instead of a screenful of scrolling. The qualifier underneath is
 * mandatory: "free" on this site always means the application, and a hosted
 * provider's own cost has to be visible next to the claim rather than buried in
 * a footnote. Nothing here promises local-only processing or zero third-party
 * cost, because neither would be true.
 */
export function WhyLatex() {
  return (
    <section className="section section--tight" id="why" aria-labelledby="why-title">
      <div className="container">
        <Reveal className="section__head">
          <span className="eyebrow">Why Latex</span>
          <h2 className="section__title" id="why-title">
            Built around your workspace, not ours
          </h2>
        </Reveal>

        <div className="why-strip">
          {WHY_BENEFITS.map((benefit, index) => (
            <Reveal key={benefit.title} className="why-item" step={Math.min(index + 1, 4)}>
              <span className="why-item__icon" aria-hidden="true">
                <Icon name={benefit.icon as IconName} size={17} />
              </span>
              <div>
                <h3>{benefit.title}</h3>
                <p>{benefit.body}</p>
              </div>
            </Reveal>
          ))}
        </div>

        <Reveal>
          <p className="why-qualifier">{WHY_QUALIFIER}</p>
        </Reveal>
      </div>
    </section>
  );
}
