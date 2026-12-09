import { useEffect, useState } from 'react';
import { fetchGalleryPhotos } from '../lib/galleryApi';

/**
 * One filtered page of the gallery.
 *
 * The filter object is serialised into the effect key, so changing a state, a subject type
 * or the photographer string refetches exactly once, and an answer that arrives after the
 * filters have moved on is discarded instead of overwriting the newer one.
 *
 * `status` distinguishes "still loading" from "the gallery has nothing matching", which the
 * grid needs in order to show a spinner rather than an empty-state invitation.
 */
export function useGalleryPhotos({ kind = null, entityId = null, stateId = null, photographer = null, limit = 60 } = {}) {
  const key = JSON.stringify({ kind, entityId, stateId, photographer, limit });

  const [state, setState] = useState({ key: null, status: 'loading', photos: [], total: 0, error: null });

  useEffect(() => {
    let current = true;
    fetchGalleryPhotos(JSON.parse(key))
      .then(({ photos, total }) => {
        if (current) setState({ key, status: 'ready', photos, total, error: null });
      })
      .catch((error) => {
        if (current) setState({ key, status: 'error', photos: [], total: 0, error: error.message });
      });
    return () => {
      current = false;
    };
  }, [key]);

  // The key changed during render but the effect has not run yet: report loading rather
  // than the previous filter's photographs.
  if (state.key !== key) return { status: 'loading', photos: [], total: 0, error: null };
  return state;
}

export default useGalleryPhotos;
