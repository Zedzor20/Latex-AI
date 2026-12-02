import { useEffect, useRef, useState, type ElementType, type ReactNode } from "react";

/**
 * Fades and lifts its children into view once, the first time they are seen.
 *
 * Deliberately minimal: a single IntersectionObserver per element, disconnected
 * as soon as it fires, so nothing keeps running while the page is idle. If the
 * observer or reduced-motion support is unavailable, the content renders
 * immediately — the animation is decoration, never a requirement for reading the
 * page.
 *
 * The stagger uses `step` classes rather than a `style` attribute, so the page
 * ships with no inline styles and can run under a strict Content-Security-Policy
 * without `unsafe-inline`.
 */
export function Reveal({
  children,
  as: Tag = "div",
  step = 0,
  className
}: {
  children: ReactNode;
  as?: ElementType;
  /** Stagger position, 0–4. Higher steps wait slightly longer. */
  step?: number;
  className?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const reduced =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            return;
          }
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.08 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const classes = ["reveal"];
  if (step > 0) classes.push(`reveal--step-${Math.min(step, 4)}`);
  if (className) classes.push(className);

  return (
    <Tag ref={ref} className={classes.join(" ")} data-visible={visible ? "true" : "false"}>
      {children}
    </Tag>
  );
}
