import { useState } from "react";
import { Icon } from "./Icons";
import { Reveal } from "./Reveal";
import { FAQ_ITEMS } from "../content/site";

/**
 * The FAQ accordion.
 *
 * Real `<button>` elements with `aria-expanded` and `aria-controls`, so it works
 * by keyboard, is announced correctly, and needs no ARIA role guessing. The open
 * panel animates with `grid-template-rows` (see the stylesheet), which means no
 * JavaScript height measurement and no jump on resize. One item is open at a
 * time — reading a long answer should not leave six others expanded behind it.
 */
export function Faq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section className="section section--tight" id="faq" aria-labelledby="faq-title">
      <div className="container">
        <Reveal className="section__head">
          <span className="eyebrow">FAQ</span>
          <h2 className="section__title" id="faq-title">
            Questions, answered plainly
          </h2>
          <p className="section__lede">
            Including the ones where the honest answer is &ldquo;it depends on your provider&rdquo;.
          </p>
        </Reveal>

        <div className="faq">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = openIndex === index;
            const panelId = `faq-panel-${index}`;
            const buttonId = `faq-button-${index}`;
            return (
              <div className="faq__item" key={item.question} data-open={isOpen ? "true" : "false"}>
                <h3>
                  <button
                    className="faq__question"
                    type="button"
                    id={buttonId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIndex(isOpen ? null : index)}
                  >
                    <span>{item.question}</span>
                    <Icon name="chevron-down" size={18} className="faq__chevron" />
                  </button>
                </h3>
                <div className="faq__panel" id={panelId}>
                  {/* The panel keeps its grid animation, so a collapsed answer is
                      hidden from assistive tech instead of being removed — no
                      interactive content lives here, so aria-hidden is safe. */}
                  <div aria-hidden={isOpen ? undefined : true}>
                    <p>{item.answer}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
