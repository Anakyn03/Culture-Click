import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAtlas } from '../context/AtlasContext';
import { fetchGalleryPhotos, spreadPhotos, uniquePhotos } from '../lib/galleryApi';
import GalleryGrid from '../components/GalleryGrid';

/** Rows per request. Wide, because the server groups rows by subject. */
const PAGE_SIZE = 240;
/** How many new photographs one press adds. */
const BATCH = 10;
/** One photograph per place. A place never takes two slots, so no place repeats. */
const PER_SUBJECT = 1;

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

  // The grid shows ten photographs at a time and grows by ten. Rows arrive grouped by subject,
  // so each request is wide, and only one photograph of a place takes a slot.
  const filters = useMemo(
    () => ({ stateId: stateId || null, kind: kind || null, photographer: credit || null }),
    [stateId, kind, credit]
  );
  const filterKey = JSON.stringify(filters);

  const [feed, setFeed] = useState({
    key: null,
    status: 'loading',
    photos: [],
    raw: 0,
    hasMore: true,
    error: null,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  // How many photographs the page is allowed to show. It starts at ten and grows by ten.
  // The key keeps the count for one set of filters only: new filters start again at ten.
  const [page, setPage] = useState({ key: null, count: BATCH });
  const visible = page.key === filterKey ? page.count : BATCH;

  // `raw` counts the rows the server returned, which is what the next offset is measured in.
  // `photos` holds the same rows with copies of one file removed.
  useEffect(() => {
    let live = true;
    fetchGalleryPhotos({ ...filters, limit: PAGE_SIZE, offset: 0, dedupe: false })
      .then(({ photos }) => {
        if (!live) return;
        setFeed({
          key: filterKey,
          status: 'ready',
          photos: uniquePhotos(photos),
          raw: photos.length,
          hasMore: photos.length === PAGE_SIZE,
          error: null,
        });
      })
      .catch((error) => {
        if (live) {
          setFeed({ key: filterKey, status: 'error', photos: [], raw: 0, hasMore: false, error: error.message });
        }
      });
    return () => {
      live = false;
    };
  }, [filterKey, filters]);

  // The filters changed but the effect has not run yet: show the skeleton, not the old rows.
  const view =
    feed.key === filterKey ? feed : { status: 'loading', photos: [], raw: 0, hasMore: true, error: null };

  // One photograph per place, always. Photographs of one place look alike, so a second
  // shot of the same temple only made the grid repeat itself.
  const places = useMemo(() => spreadPhotos(view.photos, PER_SUBJECT, Infinity), [view.photos]);
  const shown = useMemo(() => places.slice(0, visible), [places, visible]);

  // True while there are more photographs to show: more in this page of rows, or more rows.
  const more = places.length > visible || view.hasMore;

  async function loadMore() {
    if (loadingMore || view.status !== 'ready') return;
    const target = visible + BATCH;
    setPage({ key: filterKey, count: target });
    // Ten more places are already in hand, so no request is needed.
    if (places.length >= target || !view.hasMore) return;
    setLoadingMore(true);
    try {
      const { photos } = await fetchGalleryPhotos({
        ...filters,
        limit: PAGE_SIZE,
        offset: view.raw,
        dedupe: false,
      });
      setFeed((previous) => {
        if (previous.key !== filterKey) return previous;
        return {
          ...previous,
          photos: uniquePhotos([...previous.photos, ...photos]),
          raw: previous.raw + photos.length,
          hasMore: photos.length === PAGE_SIZE,
        };
      });
    } catch (error) {
      setFeed((previous) => ({ ...previous, status: 'error', error: error.message }));
    } finally {
      setLoadingMore(false);
    }
  }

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
          {view.status === 'ready' ? (
            <span>
              <b className="text-indigo dark:text-charcoal">{shown.length}</b> photograph
              {shown.length === 1 ? '' : 's'}, each of a different place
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
          loading={view.status === 'loading'}
          error={view.error}
          columns="sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          emptyNote={
            filtered
              ? 'No photographs match these filters. Try another state, or clear the photographer field.'
              : 'The gallery is empty. Run npm run seed:gallery to fill it with credited photographs from the atlas.'
          }
        />
      </div>

      {view.status === 'ready' && more && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="rounded-full bg-indigo px-6 py-3 text-[0.86rem] font-bold text-white transition-colors hover:bg-indigo/90 disabled:opacity-60 dark:bg-gold dark:text-indigo"
          >
            {loadingMore ? 'Loading…' : 'Show 10 more'}
          </button>
        </div>
      )}

      <p className="mt-8 max-w-[720px] text-[0.78rem] leading-relaxed opacity-60">
        Every image here is either public domain or published under CC BY / CC BY-SA. The credit
        line names the photographer and links to the licence; the lightbox links to the original
        source page. Photographs taken by visitors will be reviewed before they appear.
      </p>
    </div>
  );
}
