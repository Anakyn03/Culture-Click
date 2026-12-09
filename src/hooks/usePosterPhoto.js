import { useResource } from './useResource';
import { fetchPosterPhotos, posterKey } from '../lib/galleryApi';

/**
 * The hero photograph for one entity, drawn from the gallery.
 *
 * Returns `fallback` (the entity's `photoOf(...)`) until the pool arrives, and forever if
 * the gallery has nothing for this subject — so every page keeps its current image while
 * the gallery fills up, and improves on its own once it does.
 *
 * The pool is ordered server-side by closeness and by a hash of `(photo id, five-day
 * bucket)`, which is what makes each state/district/place rotate independently instead of
 * the whole site switching on the same day.
 */
export function usePosterPhoto(kind, id, fallback = null) {
  const { data } = useResource(id ? posterKey(kind, id) : null, () => fetchPosterPhotos(kind, id));
  const pool = Array.isArray(data) ? data : [];
  if (!pool.length) return fallback;

  const pick = pool[0];
  return {
    url: pick.url,
    title: pick.caption ?? '',
    // `resolvePhoto` prints this verbatim instead of the article-credit fallback, so the
    // hero now names the photographer rather than the Wikipedia article.
    credit: pick.photographer ? `${pick.photographer} · ${pick.license}` : undefined,
  };
}

export default usePosterPhoto;
