import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PhotoCredit from './PhotoCredit';
import { GALLERY_SETUP_MESSAGE } from '../lib/galleryApi';

/** Where a gallery photo's subject lives, so the lightbox can lead back to it. */
function subjectHref(photo) {
  if (photo.kind === 'place' && photo.stateId && photo.districtId && photo.placeId) {
    return `/state/${photo.stateId}/${photo.districtId}/${photo.placeId}`;
  }
  if (photo.kind === 'district' && photo.stateId && photo.districtId) {
    return `/state/${photo.stateId}/${photo.districtId}`;
  }
  if (photo.kind === 'state' && photo.stateId) return `/state/${photo.stateId}`;
  return null;
}

/**
 * The gallery grid and its lightbox.
 *
 * Presentational on purpose: the page owns the filters and the request, this owns the
 * layout and the one piece of interaction (opening a photograph). Each tile keeps its
 * credit visible, which is the difference between a photograph gallery and a wallpaper
 * collection.
 */
export default function GalleryGrid({ photos = [], loading = false, error = null, emptyNote = null, columns = 'sm:grid-cols-2 lg:grid-cols-3' }) {
  const [openIndex, setOpenIndex] = useState(null);
  const open = openIndex === null ? null : photos[openIndex];

  // Escape closes the lightbox, and the arrow keys move between photographs. Bound only
  // while it is open, and removed on unmount so navigating away cannot leave a handler.
  useEffect(() => {
    if (!open) return undefined;

    const onKey = (event) => {
      if (event.key === 'Escape') setOpenIndex(null);
      if (event.key === 'ArrowRight') setOpenIndex((i) => (i + 1) % photos.length);
      if (event.key === 'ArrowLeft') setOpenIndex((i) => (i - 1 + photos.length) % photos.length);
    };

    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, photos.length]);

  if (loading) {
    return (
      <div className={`grid gap-4 ${columns}`} aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="aspect-[4/3] animate-pulse rounded-2xl bg-sand dark:bg-white/10" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border-[1.5px] border-dashed border-black/15 px-[18px] py-5 text-[0.84rem] dark:border-white/15">
        <p className="font-bold text-indigo dark:text-charcoal">The gallery could not load</p>
        <p className="mt-1 opacity-75">{error}</p>
        {error === GALLERY_SETUP_MESSAGE && (
          <p className="mt-2 opacity-75">
            Then run <code className="rounded bg-sand px-1.5 py-0.5 dark:bg-white/10">npm run seed:gallery</code> to
            fill it with credited photographs.
          </p>
        )}
      </div>
    );
  }

  if (!photos.length) {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border-[1.5px] border-dashed border-black/15 px-[18px] py-4 text-[0.82rem] opacity-70 dark:border-white/15">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="9" cy="9" r="2" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
        {emptyNote ?? 'No photographs here yet. Photographs arrive with the photographer’s name attached.'}
      </div>
    );
  }

  return (
    <>
      <ul className={`grid gap-4 ${columns}`}>
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpenIndex(index)}
              className="group relative block w-full overflow-hidden rounded-2xl bg-sand text-left dark:bg-white/10"
              aria-label={`${photo.subjectName ?? 'Photograph'} — photograph by ${photo.photographer}`}
            >
              <span className="block aspect-[4/3] overflow-hidden">
                <img
                  src={photo.thumbUrl ?? photo.url}
                  alt={photo.caption || `${photo.subjectName ?? 'Culture Click'} photograph by ${photo.photographer}`}
                  loading="lazy"
                  decoding="async"
                  width={photo.width ?? undefined}
                  height={photo.height ?? undefined}
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                />
              </span>
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-3 pb-2.5 pt-8 text-white">
                <span className="block text-[0.82rem] font-bold leading-tight">{photo.subjectName ?? '—'}</span>
                <PhotoCredit photo={photo} className="mt-0.5 block truncate text-[0.68rem] text-white/85" />
              </span>
            </button>
          </li>
        ))}
      </ul>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Photograph: ${open.subjectName ?? 'gallery'}`}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setOpenIndex(null)}
        >
          <div
            className="max-h-full w-full max-w-[1100px] overflow-auto rounded-2xl bg-ivory shadow-2xl dark:bg-surface"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="relative bg-black">
              <img
                src={open.url}
                alt={open.caption || `${open.subjectName ?? 'Culture Click'} photograph by ${open.photographer}`}
                className="mx-auto max-h-[70vh] w-auto object-contain"
              />
              <button
                type="button"
                onClick={() => setOpenIndex(null)}
                className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                aria-label="Close photograph"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
              <div>
                <div className="font-serif text-[1.15rem] text-indigo dark:text-charcoal">
                  {open.subjectName ?? 'Photograph'}
                </div>
                {open.caption && <p className="mt-1 max-w-[620px] text-[0.84rem] opacity-75">{open.caption}</p>}
                <PhotoCredit photo={open} className="mt-1.5 block text-[0.78rem] opacity-80" />
              </div>

              <div className="flex flex-col items-end gap-2 text-[0.78rem]">
                {open.shotYear && <span className="opacity-60">Taken {open.shotYear}</span>}
                {open.sourcePage && (
                  <a href={open.sourcePage} target="_blank" rel="noreferrer noopener" className="font-bold text-teal hover:underline">
                    Source page ↗
                  </a>
                )}
                {subjectHref(open) && (
                  <Link to={subjectHref(open)} className="font-bold text-indigo hover:underline dark:text-gold">
                    Visit {open.subjectName ?? 'this place'} →
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
