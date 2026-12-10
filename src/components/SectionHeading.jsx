/**
 * The heading above a grid of cards.
 *
 * Home, state, district and wishlist each had their own copy of this markup, and they had
 * already drifted apart in size and spacing. This is the one copy.
 *
 * `top` is a small set of choices rather than free classes, so two paddings can never land on
 * the same element and cancel each other.
 */
const TOP = {
  none: '',
  normal: 'pt-8',
  wide: 'pt-10',
};

export default function SectionHeading({ title, aside, top = 'normal' }) {
  return (
    <div className={`page-x flex flex-wrap items-baseline justify-between gap-3 pb-1.5 ${TOP[top]}`}>
      <h2 className="font-serif text-[clamp(1.5rem,2.6vw,2.1rem)] text-indigo dark:text-charcoal">
        {title}
      </h2>
      {aside && <span className="text-[0.85rem] opacity-60">{aside}</span>}
    </div>
  );
}
