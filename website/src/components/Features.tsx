import { Icon, type IconName } from "./Icons";
import { Reveal } from "./Reveal";
import { FEATURES } from "../content/site";

/**
 * The five core features.
 *
 * One grid, five cards, no filler. The cell spans are chosen so that EVERY row is
 * completely filled at every breakpoint — two cards on the first row, three on the
 * second — because a 12-column grid with ragged leftovers is what makes a section
 * look twice as tall as its content. (The previous spans happened to fill the row
 * at wide widths only: between 820 px and 1180 px the first card sat alone beside a
 * full-width neighbour and the last card sat alone under two, which is where the
 * page's wasted space came from.)
 *
 * Each card stays short by construction — a title, two or three lines, and the
 * honest boundary of the capability, which is the part a template usually leaves
 * out. The second card (Chat + Main Agent) carries the product's identity and gets
 * the accent treatment; it is not made physically larger, because a grid where one
 * card is a different shape is exactly what a "balanced grid" is not.
 */
export function Features() {
  return (
    <section className="section" id="features" aria-labelledby="features-title">
      <div className="container">
        <Reveal className="section__head">
          <span className="eyebrow">Features</span>
          <h2 className="section__title" id="features-title">
            What Latex actually does
          </h2>
          <p className="section__lede">
            A desktop workspace where the models you choose can read your project, change it, run it, and show you
            exactly what happened.
          </p>
        </Reveal>

        <div className="feature-grid">
          {FEATURES.map((feature, index) => {
            /* The automation card is the one the page is really about. */
            const isKey = feature.title === "Chat + autonomous automation";
            const classes = ["feature-card"];
            if (isKey) classes.push("feature-card--key");
            else if (index === 0) classes.push("feature-card--lead");

            return (
              <Reveal key={feature.title} as="article" step={Math.min(index + 1, 4)} className={classes.join(" ")}>
                {/* Icon and title share one row: a stacked icon costs every card
                    ~40 px of height for no extra information, and five cards ×
                    two rows is most of the whitespace this section used to have. */}
                <div className="feature-card__head">
                  <span className="feature-card__icon" aria-hidden="true">
                    <Icon name={feature.icon as IconName} size={17} />
                  </span>
                  <h3>{feature.title}</h3>
                </div>
                <p>{feature.body}</p>
                {feature.chips ? (
                  <ul className="feature-chips">
                    {feature.chips.map((chip) => (
                      <li key={chip}>{chip}</li>
                    ))}
                  </ul>
                ) : null}
                {feature.modes ? (
                  <div className="feature-modes">
                    {feature.modes.map((mode) => (
                      <div key={mode.name}>
                        <span className="feature-modes__name">{mode.name}</span>
                        <p>{mode.detail}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
                <p className="feature-card__note">{feature.note}</p>
                {feature.action ? (
                  feature.action.external ? (
                    <a className="feature-card__action" href={feature.action.href} target="_blank" rel="noreferrer noopener">
                      {feature.action.label}
                      <Icon name="external-link" size={14} />
                    </a>
                  ) : (
                    <a className="feature-card__action" href={feature.action.href}>
                      {feature.action.label}
                      <Icon name="arrow-right" size={14} />
                    </a>
                  )
                ) : null}
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
