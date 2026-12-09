import { supabase, isSupabaseConfigured, supabaseConfigIssue } from './supabaseClient';
import { photoBucket } from './photo';

/**
 * Chitrashala reads.
 *
 * Everything in the gallery comes from three RPCs (supabase/gallery.sql), never from a
 * direct table read: `gallery_photos` for the grid, `poster_photos` for the hero pool and
 * `gallery_credits` for the credits page. Keeping them as functions means the filters, the
 * subject joins and the rotation all run in Postgres, and the client can ask for a page of
 * 60 while the pool it draws from is much larger.
 *
 * A missing table is a normal state during setup, not a crash: the gallery is layered over
 * the existing `photo_url` / `photo_set` fallback, so the site has to keep working before
 * `supabase/gallery.sql` has been run. That is why poster lookups resolve to an empty array
 * and callers fall back to the old fields.
 */

const MISSING_SCHEMA =
  /does not exist|schema cache|Could not find the function|relation .* does not exist|PGRST202/i;

export const GALLERY_SETUP_MESSAGE =
  'The gallery is not set up yet. Run supabase/gallery.sql in the Supabase SQL Editor.';

async function rpc(name, params) {
  if (!isSupabaseConfigured) {
    throw new Error(supabaseConfigIssue ?? 'The content database is not configured.');
  }
  const { data, error } = await supabase.rpc(name, params);
  if (error) {
    throw new Error(MISSING_SCHEMA.test(error.message) ? GALLERY_SETUP_MESSAGE : error.message);
  }
  return data;
}

/** Share one request between StrictMode's double mount and any repeat render. */
const inFlight = new Map();
function once(key, load, remember = true) {
  if (remember && cache.has(key)) return Promise.resolve(cache.get(key));
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = load()
    .then((value) => {
      if (remember) cache.set(key, value);
      return value;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}
const cache = new Map();

/**
 * One page of the gallery.
 *
 * Filters are all optional: `kind` narrows to states/districts/places, `entityId` to one
 * subject, `stateId` to everything inside a state (including its districts and places),
 * and `photographer` is a plain substring match on the credit line.
 */
export async function fetchGalleryPhotos({
  kind = null,
  entityId = null,
  stateId = null,
  photographer = null,
  limit = 60,
  offset = 0,
} = {}) {
  const data = await rpc('gallery_photos', {
    p_kind: kind || null,
    p_entity_id: entityId || null,
    p_state_id: stateId || null,
    p_photographer: photographer?.trim() || null,
    p_limit: limit,
    p_offset: offset,
  });
  return { total: Number(data?.total) || 0, photos: Array.isArray(data?.photos) ? data.photos : [] };
}

export const posterKey = (kind, id) => `posters:${kind}:${id}:${photoBucket()}`;

/**
 * The hero pool for one entity: its own photographs first, then those of its district and
 * state, already rotated for the current five-day bucket. An empty array simply means the
 * gallery has nothing for this subject yet, and the caller renders `photo_set` as before.
 */
export function fetchPosterPhotos(kind, id) {
  if (!kind || !id) return Promise.resolve([]);
  return once(posterKey(kind, id), () =>
    rpc('poster_photos', { p_kind: kind, p_entity_id: id, p_limit: 6 })
      .then((data) => (Array.isArray(data) ? data : []))
      // A hero must never break because the gallery has not been created yet.
      .catch(() => [])
  );
}

export const creditsKey = (bucket = photoBucket()) => `gallery-credits:${bucket}`;

/** Every photographer/licence pair with a count. Throws, so the credits page can say why. */
export function fetchGalleryCredits() {
  return once(creditsKey(), () =>
    rpc('gallery_credits').then((data) => (Array.isArray(data) ? data : []))
  );
}
