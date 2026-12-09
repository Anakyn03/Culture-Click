import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchGalleryCredits } from '../lib/galleryApi';

/**
 * Every photographer whose work appears in the gallery, with the licences they chose.
 *
 * CC BY and CC BY-SA are attribution licences: the credit has to be reachable, not just
 * printed under a thumbnail. This page is that reachable record, linked from the footer.
 */
export default function CreditsPage() {
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });

  useEffect(() => {
    let current = true;
    fetchGalleryCredits()
      .then((rows) => current && setState({ status: 'ready', rows, error: null }))
      .catch((error) => current && setState({ status: 'error', rows: [], error: error.message }));
    return () => {
      current = false;
    };
  }, []);

  const total = state.rows.reduce((sum, row) => sum + Number(row.count ?? 0), 0);
  const photographers = new Set(state.rows.map((row) => row.photographer)).size;

  return (
    <div className="px-[clamp(18px,4vw,48px)] pb-14 pt-8">
      <div className="text-[0.72rem] font-bold uppercase tracking-[0.16em] text-teal">Chitrashala</div>
      <h1 className="mt-1 font-serif text-[clamp(2rem,4vw,3rem)] leading-tight text-indigo dark:text-charcoal">
        Photo credits &amp; licences
      </h1>
      <p className="mt-2 max-w-[680px] text-[0.92rem] opacity-80">
        {state.status === 'ready' ? (
          <>
            <b className="text-indigo dark:text-charcoal">{total}</b> photographs by{' '}
            <b className="text-indigo dark:text-charcoal">{photographers}</b> photographers. Each
            image also carries its credit in the gallery and in the caption of the poster it becomes.
          </>
        ) : (
          'Loading the credits…'
        )}
      </p>

      {state.status === 'error' && (
        <div className="mt-6 rounded-2xl border-[1.5px] border-dashed border-black/15 px-[18px] py-4 text-[0.84rem] dark:border-white/15">
          <p className="font-bold text-indigo dark:text-charcoal">The credits could not load</p>
          <p className="mt-1 opacity-75">{state.error}</p>
        </div>
      )}

      {state.status === 'ready' && !state.rows.length && (
        <p className="mt-6 text-[0.86rem] opacity-70">
          No credited photographs yet. Run <code className="rounded bg-sand px-1.5 py-0.5 dark:bg-white/10">npm run seed:gallery</code>.
        </p>
      )}

      {state.rows.length > 0 && (
        <ul className="mt-7 divide-y divide-black/10 border-y border-black/10 dark:divide-white/10 dark:border-white/10">
          {state.rows.map((row) => (
            <li key={`${row.photographer}|${row.license}`} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
              <div className="text-[0.9rem]">
                <Link
                  to={`/gallery?photographer=${encodeURIComponent(row.photographer)}`}
                  className="font-bold text-indigo hover:underline dark:text-charcoal"
                >
                  {row.photographer}
                </Link>
                <span className="opacity-60">
                  {' · '}
                  {row.licenseUrl ? (
                    <a href={row.licenseUrl} target="_blank" rel="noreferrer noopener" className="hover:underline">
                      {row.license}
                    </a>
                  ) : (
                    row.license
                  )}
                </span>
              </div>
              <span className="text-[0.78rem] opacity-60">
                {row.count} photograph{Number(row.count) === 1 ? '' : 's'}
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8 max-w-[720px] text-[0.78rem] leading-relaxed opacity-60">
        Photographs sourced from Wikimedia Commons are used under the licence shown beside each
        name. If you hold the rights to an image here and want it changed or removed, contact the
        project maintainer and it will be handled.
      </p>
    </div>
  );
}
