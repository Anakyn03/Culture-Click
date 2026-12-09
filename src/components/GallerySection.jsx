import { useGalleryPhotos } from '../hooks/useGalleryPhotos';
import GalleryGrid from './GalleryGrid';

/**
 * A gallery grid that fetches its own page of photographs.
 *
 * Used inside a tab, so the request only happens when the tab is actually opened — a place
 * page should not pay for its gallery on the way to the overview.
 */
export default function GallerySection({ kind, entityId, stateId, photographer, limit = 12, emptyNote, columns }) {
  const { status, photos, error } = useGalleryPhotos({ kind, entityId, stateId, photographer, limit });
  return (
    <GalleryGrid
      photos={photos}
      loading={status === 'loading'}
      error={error}
      emptyNote={emptyNote}
      columns={columns}
    />
  );
}
