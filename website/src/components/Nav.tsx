import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icons";
import { Logo } from "./Logo";
import { LINKS, NAV_ITEMS } from "../content/site";

/**
 * The site header.
 *
 * Three behaviours, all of them cheap:
 *   • a `scrolled` flag that only adds a hairline border once the page moves;
 *   • a scroll-spy that marks the section you are reading with aria-current,
 *     so the state is exposed to assistive tech rather than being colour-only;
 *   • a mobile menu that closes on Escape or on a link, and returns focus to
 *     the button that opened it.
 */
export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState("");
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const sections = NAV_ITEMS.map((item) => document.getElementById(item.id)).filter(
      (node): node is HTMLElement => node !== null
    );
    if (sections.length === 0 || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      // A band across the middle of the viewport: the section under the reader's
      // eye wins, and sections merely peeking in at an edge do not.
      { rootMargin: "-45% 0px -50% 0px", threshold: 0 }
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <header className="site-nav" data-scrolled={scrolled ? "true" : "false"}>
      <div className="container site-nav__inner">
        <a href="#top" aria-label="Latex AI — back to top">
          <Logo />
        </a>

        <nav className="site-nav__links" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              className="nav-link"
              href={`#${item.id}`}
              aria-current={active === item.id ? "true" : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="site-nav__actions">
          <a className="btn btn--secondary btn--ghost" href={LINKS.repo} target="_blank" rel="noreferrer noopener">
            <Icon name="github" size={17} />
            <span>GitHub</span>
          </a>
          {/* The header's Download button scrolls to the banner, where the button
              that resolves the release lives — so a click here never downloads
              something the header could not verify. */}
          <a className="btn btn--primary btn--sm" href="#download">
            <Icon name="download" size={16} />
            Download
          </a>
          <button
            ref={toggleRef}
            className="nav-toggle"
            type="button"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((value) => !value)}
          >
            <Icon name={open ? "close" : "menu"} size={19} />
          </button>
        </div>
      </div>

      <div className="site-nav__mobile" id="mobile-nav" data-open={open ? "true" : "false"}>
        <ul>
          {NAV_ITEMS.map((item) => (
            <li key={item.id}>
              <a href={`#${item.id}`} onClick={() => setOpen(false)}>
                {item.label}
              </a>
            </li>
          ))}
          <li>
            <a className="btn btn--primary btn--wide" href="#download" onClick={() => setOpen(false)}>
              <Icon name="download" size={16} />
              Download for Windows
            </a>
          </li>
        </ul>
      </div>
    </header>
  );
}
