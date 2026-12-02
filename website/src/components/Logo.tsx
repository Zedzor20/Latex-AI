/**
 * The brand lockup: the application's own icon plus the wordmark.
 *
 * The image is the same icon the desktop app ships, so the site and the
 * installed application cannot drift apart visually.
 */
export function Logo({ size = 30, showWordmark = true }: { size?: number; showWordmark?: boolean }) {
  return (
    <span className="brand">
      <img
        src="/icon-128.png"
        width={size}
        height={size}
        alt=""
        /* The wordmark carries the name, so the mark itself is decorative. */
        loading="eager"
        decoding="async"
      />
      {showWordmark ? <span>Latex AI</span> : null}
    </span>
  );
}
