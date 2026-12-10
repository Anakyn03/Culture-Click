import { useMemo } from 'react';
import { useAtlas } from '../context/AtlasContext';
import { useApp } from '../context/AppContext';
import { fileKey, photoOf } from '../lib/photo';
import MapHero from '../components/MapHero';
import Card from '../components/Card';
import SectionHeading from '../components/SectionHeading';
import ContinueJourney from '../components/ContinueJourney';
import PageSkeleton, { LoadError } from '../components/PageSkeleton';

export default function HomePage() {
  const { status, error, reload, index, states, districtCount, placeCount } = useAtlas();
  const { currentRegion } = useApp();

  const filtered = useMemo(
    () => states.filter((s) => currentRegion === 'All' || s.region === currentRegion),
    [states, currentRegion]
  );

  // The database decides what is "top rated" — it is the only side that can see every place.
  // A highlight can carry the same photograph as the state card above it (the state's photo
  // is often its best-known landmark), so those are skipped: one picture, one card.
  const highlights = useMemo(() => {
    const used = new Set(filtered.map((s) => fileKey(photoOf(s)?.url)));
    return (index?.highlights ?? []).filter((p) => {
      const key = fileKey(photoOf(p)?.url);
      if (!key || used.has(key)) return false;
      used.add(key);
      return true;
    }).slice(0, 4);
  }, [index, filtered]);

  if (status === 'loading') return <PageSkeleton rows={3} />;
  if (status === 'error') return <LoadError error={error} onRetry={reload} title="The atlas could not load" />;

  return (
    <div>
      <MapHero />

      <ContinueJourney />

      <SectionHeading
        title="Explore by state"
        aside={`${filtered.length} of ${states.length} states & UTs`}
        top="wide"
      />
      <div className="card-grid page-x py-[16px] pb-[50px]">
        {filtered.map((s) => (
          <Card
            key={s.id}
            to={`/state/${s.id}`}
            photo={photoOf(s)}
            tag={s.region}
            title={s.name}
            blurb={`${s.tagline} — ${(s.blurb ?? '').slice(0, 86)}…`}
            footLeft={`${s.districtCount} district${s.districtCount === 1 ? '' : 's'}`}
            footRight="Explore →"
            saveKey={`state:${s.id}`}
          />
        ))}
      </div>

      <div className="mx-[clamp(18px,4vw,48px)] my-8 h-px bg-black/10 dark:bg-white/10" />

      <SectionHeading
        title="Top-rated heritage"
        aside={`${placeCount} places catalogued across ${districtCount} districts`}
        top="wide"
      />
      <div className="card-grid page-x py-[16px] pb-[50px]">
        {highlights.map((p) => (
          <Card
            key={p.id}
            to={`/state/${p.stateId}/${p.districtId}/${p.id}`}
            photo={photoOf(p)}
            tag={p.type}
            title={p.name}
            blurb={`${(p.blurb ?? '').slice(0, 90)}…`}
            footLeft={`${p.districtName}, ${p.stateName}`}
            footRight={`★ ${p.rating}`}
            saveKey={`place:${p.id}`}
          />
        ))}
      </div>
    </div>
  );
}
