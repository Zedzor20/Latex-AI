import { Icon } from "./Icons";
import { Reveal } from "./Reveal";
import { FEEDBACK_URL, LINKS, REVIEWS } from "../content/site";

/**
 * Reviews and community feedback.
 *
 * With `REVIEWS` empty this section is a compact "Built for Developer Feedback"
 * panel: a heading, one honest paragraph and the two destinations that really
 * exist — the issue tracker and the release notes. No testimonials, names,
 * avatars, star ratings or review counts are invented, because a fabricated
 * review costs far more trust than an empty card saves.
 *
 * As soon as real feedback is added to `content/site.ts` the cards render
 * automatically and the panel disappears.
 */
export function Reviews() {
  const hasReviews = REVIEWS.length > 0;

  return (
    <section className="section section--tight" id="reviews" aria-labelledby="reviews-title">
      <div className="container">
        <Reveal className="feedback">
          <span className="feedback__icon" aria-hidden="true">
            <Icon name={hasReviews ? "message" : "github"} size={20} />
          </span>

          <div>
            <span className="eyebrow">Reviews</span>
            <h2 className="section__title" id="reviews-title">
              {hasReviews ? "What people are saying" : "Built for developer feedback"}
            </h2>
            <p className="feedback__body">
              {hasReviews
                ? "Published with permission, in the author's own words."
                : "Latex has no published reviews yet, and this page will not invent any. What it does have is a working issue tracker — bug reports and feature requests go straight to the people building the app, and they are the most useful thing you can send."}
            </p>

            <div className="feedback__actions">
              <a className="btn btn--secondary btn--sm" href={FEEDBACK_URL} target="_blank" rel="noreferrer noopener">
                <Icon name="github" size={16} />
                Open an issue
              </a>
              <a className="text-link" href={LINKS.releases} target="_blank" rel="noreferrer noopener">
                Read the release notes
                <Icon name="arrow-right" size={15} />
              </a>
            </div>
          </div>
        </Reveal>

        {hasReviews ? (
          <div className="review-list">
            {REVIEWS.map((review) => (
              <Reveal as="figure" key={`${review.author}-${review.quote.slice(0, 24)}`} className="review-card">
                <blockquote>{review.quote}</blockquote>
                <figcaption>
                  {review.author}
                  {review.context ? ` — ${review.context}` : ""}
                  {review.sourceUrl ? (
                    <>
                      {" · "}
                      <a className="text-link" href={review.sourceUrl} target="_blank" rel="noreferrer noopener">
                        source
                      </a>
                    </>
                  ) : null}
                </figcaption>
              </Reveal>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
