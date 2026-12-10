import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAtlas } from '../context/AtlasContext';
import { useGalleryPhotos } from '../hooks/useGalleryPhotos';
import { spreadPhotos } from '../lib/galleryApi';
import GalleryGrid from '../components/GalleryGrid';

const KIND_OPTIONS = [
  { value: '', label: 'Everything' },
  { value: 'state', label: 'States' },
  { value: 'district', label: 'Districts' },
  { value: 'place', label: 'Places' },
];

const FIELD =
  'rounded-xl border border-black/10 bg-ivory px-3.5 py-2.5 text-[0.85rem] text-indigo outline-none transition-colors focus:border-teal dark:border-white/15 dark:bg-sand dark:text-charcoal';

/**
 * Chitrashala — the gallery.
 *
 * A single place where every photograph of the atlas is visible with the name of the
 * person who took it. It is also the pool the site's heroes draw from, so this page is
 * not decoration: browsing it is how you see what could become tomorrow's poster.
 *
 * Filters live in the URL (`?state=goa&kind=place&photographer=...`) so a filtered view
 * can be linked from a credit line or shared.
 */
export default function GalleryPage() {
  const { states } = useAtlas();
  const [params, setParams] = useSearchParams();

  const [stateId, setStateId] = useState(params.get('state') ?? '');
  const [kind, setKind] = useState(params.get('kind') ?? '');
  const [creditDraft, setCreditDraft] = useState(params.get('photographer') ?? '');
  const [credit, setCredit] = useState(creditDraft);

  // Typing in the credit field must not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = creditDraft.trim();
      setCredit(trimmed);
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (trimmed) next.set('photographer', trimmed);
          else next.delete('photographer');
          return next;
        },
        { replace: true }
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [creditDraft, setParams]);

  // Ask for more than one page: rows arrive grouped by subject, so a wider window is what
  // lets the grid show many places instead of fifteen photographs of the same one.
  const { status, photos, total, error } = useGalleryPhotos({
    stateId: stateId || null,
    kind: kind || null,
    photographer: credit || null,
    limit: 240,
  });

  const shown = useMemo(() => spreadPhotos(photos, 3, 60), [photos]);

  const filtered = Boolean(stateId || kind || credit);

  return (
    <div className="page-x pb-14 pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[0.72rem] font-bold uppercase tracking-[0.16em] text-teal">Chitrashala</div>
          <h1 className="mt-1 font-serif text-[clamp(2rem,4vw,3rem)] leading-tight text-indigo dark:text-charcoal">
            The gallery
          </h1>
          <p className="mt-2 max-w-[640px] text-[0.92rem] opacity-80">
            Photographs of India&apos;s states, districts and places, each one credited to the person
            who took it. These are the images the atlas draws its posters from — so a better
            photograph here becomes a better poster everywhere.
          </p>
        </div>

        <div className="text-right text-[0.8rem] opacity-70">
          {status === 'ready' ? (
            <span>
              <b className="text-indigo dark:text-charcoal">{total}</b> photograph{total === 1 ? '' : 's'}
              {filtered ? ' matching' : ''}
            </span>
          ) : (
            <span>loading…</span>
          )}
          <div className="mt-1">
            <Link to="/credits" className="font-bold text-teal hover:underline">
              All credits &amp; licences →
            </Link>
          </div>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2.5 rounded-2xl border border-black/10 bg-surface px-4 py-3 dark:border-white/10">
        <label className="sr-only" htmlFor="gallery-state">
          Filter by state
        </label>
        <select
          id="gallery-state"
          value={stateId}
          onChange={(event) => {
            setStateId(event.target.value);
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                if (event.target.value) next.set('state', event.target.value);
                else next.delete('state');
                return next;
              },
              { replace: true }
            );
          }}
          className={FIELD}
        >
          <option value="">All states &amp; UTs</option>
          {states.map((state) => (
            <option key={state.id} value={state.id}>
              {state.name}
            </option>
          ))}
        </select>

        <label className="sr-only" htmlFor="gallery-kind">
          Filter by subject type
        </label>
        <select
          id="gallery-kind"
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          className={FIELD}
        >
          {KIND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <label className="sr-only" htmlFor="gallery-photographer">
          Filter by photographer
        </label>
        <input
          id="gallery-photographer"
          type="search"
          value={creditDraft}
          onChange={(event) => setCreditDraft(event.target.value)}
          placeholder="Photographer or licence"
          className={`${FIELD} min-w-[180px] flex-1`}
        />

        {filtered && (
          <button
            type="button"
            onClick={() => {
              setStateId('');
              setKind('');
              setCreditDraft('');
              setParams({}, { replace: true });
            }}
            className="rounded-xl px-3 py-2 text-[0.8rem] font-bold text-teal hover:underline"
          >
            Clear
          </button>
        )}
      </div>

      <div className="mt-6">
        <GalleryGrid
          photos={shown}
          loading={status === 'loading'}
          error={error}
          columns="sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          emptyNote={
            filtered
              ? 'No photographs match these filters. Try another state, or clear the photographer field.'
              : 'The gallery is empty. Run npm run seed:gallery to fill it with credited photographs from the atlas.'
          }
        />
      </div>

      <p className="mt-8 max-w-[720px] text-[0.78rem] leading-relaxed opacity-60">
        Every image here is either public domain or published under CC BY / CC BY-SA. The credit
        line names the photographer and links to the licence; the lightbox links to the original
        source page. Photographs taken by visitors will be reviewed before they appear.
      </p>
    </div>
  );
}
