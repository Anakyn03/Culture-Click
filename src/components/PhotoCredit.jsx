/**
 * The credit line for a photograph: who took it, and under what licence.
 *
 * One component so that the gallery grid, the lightbox and the hero all say the same
 * thing in the same order. The name links to the photographer's profile and the licence
 * links to its deed, because CC BY and CC BY-SA require attribution to travel with the
 * image — a caption that only says "Wikimedia Commons" does not satisfy that.
 */
export default function PhotoCredit({ photo, className = '' }) {
  if (!photo?.photographer) return null;

  const linkClass = 'underline decoration-current/40 underline-offset-2 hover:decoration-current';

  return (
    <span className={className}>
      📷{' '}
      {photo.photographerUrl ? (
        <a href={photo.photographerUrl} target="_blank" rel="noreferrer noopener" className={linkClass}>
          {photo.photographer}
        </a>
      ) : (
        photo.photographer
      )}
      {photo.license && (
        <>
          {' · '}
          {photo.licenseUrl ? (
            <a href={photo.licenseUrl} target="_blank" rel="noreferrer noopener" className={linkClass}>
              {photo.license}
            </a>
          ) : (
            photo.license
          )}
        </>
      )}
    </span>
  );
}
