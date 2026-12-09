-- ============================================================================
-- Culture Click — Chitrashala (the gallery)
--
-- Run this in the Supabase SQL Editor, *after* supabase/schema.sql:
--   Dashboard → SQL Editor → New query → paste → Run
--
-- Safe to re-run: every object is `if not exists` or `create or replace`.
--
-- What this adds
--   1. `photos` — one row per photograph, with the photographer, the licence and
--      the source page. This is the single place imagery is described.
--   2. `gallery_photos()` — the gallery grid, filtered by subject/state/photographer.
--   3. `poster_photos()` — the hero pool for one entity, already rotated for the
--      current five-day bucket. The old `photo_url` / `photo_set` columns stay as
--      the fallback, so nothing breaks on a subject the gallery has not reached.
--   4. `gallery_credits()` — the `/credits` page.
--
-- Row Level Security is read-only for the browser: only approved photos are
-- visible, and only the service-role key (scripts/seed-gallery.mjs, or G2's
-- moderation script) can write. Visitor uploads arrive in phase G2.
--
-- `entity_id` has no foreign key on purpose: it points at states.id,
-- districts.id or places.id depending on `kind`, and Postgres cannot express a
-- three-way conditional FK. The seed script validates the id before inserting.
-- ============================================================================

create table if not exists public.photos (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('state', 'district', 'place')),
  entity_id        text not null,
  -- Sized thumbnails, never the original file: a full-resolution Commons upload
  -- is often 8–15 MB and this table exists partly to stop serving those.
  url              text not null,             -- 1280 px, used by the hero and lightbox
  thumb_url        text,                      -- 500 px, used by the grid
  width            int,
  height           int,
  -- Attribution. This is the point of the gallery, so none of it is optional:
  -- a photograph without a named photographer does not belong here.
  photographer     text not null,
  photographer_url text,
  license          text not null,
  license_url      text,
  source_page      text,
  caption          text,
  shot_year        int,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  featured_rank    int,
  uploaded_by      uuid references auth.users(id) on delete set null,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  reject_reason    text,
  -- Stable identity for a source image, so re-running the seed is idempotent.
  -- For Commons rows this hashes the file title, not the bytes: the same file is
  -- never inserted twice, and nothing has to be downloaded to find out.
  sha256           text unique,
  created_at       timestamptz not null default now()
);

create index if not exists photos_subject_idx on public.photos (kind, entity_id, status);
create index if not exists photos_status_idx  on public.photos (status, created_at desc);
create index if not exists photos_credit_idx  on public.photos (photographer);

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.photos enable row level security;

drop policy if exists "Approved photos are public" on public.photos;
create policy "Approved photos are public" on public.photos
  for select using (status = 'approved');

grant select on public.photos to anon, authenticated;
-- No insert/update/delete policy in G1: the gallery is curated. G2 adds an
-- insert-own policy together with the moderation queue.

-- ---------------------------------------------------------------------------
-- The gallery grid
-- ---------------------------------------------------------------------------

create or replace function public.gallery_photos(
  p_kind         text default null,   -- 'state' | 'district' | 'place' | null (all)
  p_entity_id    text default null,   -- one subject
  p_state_id     text default null,   -- every photo of that state and its children
  p_photographer text default null,   -- substring match on the credit
  p_limit        int  default 60,
  p_offset       int  default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with scoped as (
    select
      ph.id, ph.kind, ph.entity_id,
      ph.url, ph.thumb_url, ph.width, ph.height,
      ph.photographer, ph.photographer_url,
      ph.license, ph.license_url,
      ph.source_page, ph.caption, ph.shot_year,
      coalesce(pl.name, dst.name, st.name) as subject_name,
      st.id  as state_id,
      coalesce(pl.district_id, dst.id)     as district_id,
      pl.id  as place_id
    from public.photos ph
    left join public.places pl
      on ph.kind = 'place' and pl.id = ph.entity_id
    left join public.districts dst
      on ph.kind = 'district' and dst.id = ph.entity_id
    left join public.districts parent
      on pl.id is not null and parent.id = pl.district_id
    left join public.states st
      on st.id = case
        when ph.kind = 'state'    then ph.entity_id
        when ph.kind = 'district' then dst.state_id
        else parent.state_id
      end
    where ph.status = 'approved'
  ),
  filtered as (
    select * from scoped
    where (p_kind is null or p_kind = '' or kind = p_kind)
      and (p_entity_id is null or p_entity_id = '' or entity_id = p_entity_id)
      and (p_state_id is null or p_state_id = '' or state_id = p_state_id)
      and (p_photographer is null or p_photographer = '' or photographer ilike '%' || p_photographer || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'photos', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', id,
          'kind', kind,
          'entityId', entity_id,
          'url', url,
          'thumbUrl', coalesce(thumb_url, url),
          'width', width,
          'height', height,
          'photographer', photographer,
          'photographerUrl', photographer_url,
          'license', license,
          'licenseUrl', license_url,
          'sourcePage', source_page,
          'caption', caption,
          'shotYear', shot_year,
          'subjectName', subject_name,
          'stateId', state_id,
          'districtId', district_id,
          'placeId', place_id
        ) order by subject_name nulls last, photographer
      )
      from (
        select * from filtered
        order by subject_name nulls last, photographer
        limit greatest(p_limit, 0) offset greatest(p_offset, 0)
      ) page
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- The poster pool
--
-- The hero of a state/district/place asks for its pool and renders the first
-- row. Each row is ranked by closeness — the subject's own photographs first,
-- then its district, then its state, then (for a state) its places — and then
-- ordered by a hash of (photo id, five-day bucket). The result is that every
-- entity rotates on its own schedule, instead of the whole site switching on the
-- same day the way `photoBucket() % photo_set.length` used to.
-- ---------------------------------------------------------------------------

create or replace function public.poster_photos(
  p_kind      text,
  p_entity_id text,
  p_limit     int default 6
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with bucket as (
    select floor(extract(epoch from now()) / 86400 / 5)::bigint as n
  ),
  ctx as (
    select
      case when p_kind = 'place' then (
        select pl.district_id from public.places pl where pl.id = p_entity_id
      ) end as district_id,
      case
        when p_kind = 'place' then (
          select d.state_id from public.places pl
          join public.districts d on d.id = pl.district_id
          where pl.id = p_entity_id
        )
        when p_kind = 'district' then (
          select d.state_id from public.districts d where d.id = p_entity_id
        )
        when p_kind = 'state' then p_entity_id
      end as state_id
  ),
  pool as (
    select
      ph.*,
      case
        when ph.kind = p_kind and ph.entity_id = p_entity_id then 0
        when p_kind = 'place' and ph.kind = 'district' and ph.entity_id = ctx.district_id then 1
        when p_kind = 'district' and ph.kind = 'place' and ph.entity_id in (
          select pl.id from public.places pl where pl.district_id = p_entity_id
        ) then 1
        when ph.kind = 'state' and ph.entity_id = ctx.state_id then 2
        when p_kind = 'state' and ph.kind = 'place' and ph.entity_id in (
          select pl.id from public.places pl
          join public.districts d on d.id = pl.district_id
          where d.state_id = ctx.state_id
        ) then 3
        else 9
      end as closeness
    from public.photos ph, ctx, bucket
    where ph.status = 'approved' and (
      (ph.kind = p_kind and ph.entity_id = p_entity_id)
      or (p_kind = 'place' and ph.kind = 'district' and ph.entity_id = ctx.district_id)
      or (ph.kind = 'state' and ph.entity_id = ctx.state_id)
      or (p_kind = 'district' and ph.kind = 'place' and ph.entity_id in (
        select pl.id from public.places pl where pl.district_id = p_entity_id
      ))
      or (p_kind = 'state' and ph.kind = 'place' and ph.entity_id in (
        select pl.id from public.places pl
        join public.districts d on d.id = pl.district_id
        where d.state_id = ctx.state_id
      ))
    )
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'kind', kind,
      'entityId', entity_id,
      'url', url,
      'thumbUrl', coalesce(thumb_url, url),
      'width', width,
      'height', height,
      'photographer', photographer,
      'photographerUrl', photographer_url,
      'license', license,
      'licenseUrl', license_url,
      'sourcePage', source_page,
      'caption', caption,
      'shotYear', shot_year
    ) order by closeness, md5(id::text || bucket_text)
  ), '[]'::jsonb)
  from (
    select p.*, (select n from bucket)::text as bucket_text
    from pool p
    order by closeness, md5(id::text || (select n from bucket)::text)
    limit greatest(p_limit, 0)
  ) t;
$$;

-- ---------------------------------------------------------------------------
-- Credits
-- ---------------------------------------------------------------------------

create or replace function public.gallery_credits()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  -- Aggregated in a subquery so that an empty gallery returns `[]` rather than null:
  -- a grouped aggregate over zero rows produces no row at all.
  select coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'photographer', photographer,
        'license', license,
        'licenseUrl', license_url,
        'count', photo_count
      ) order by photographer, license
    )
    from (
      select photographer, license, max(license_url) as license_url, count(*) as photo_count
      from public.photos
      where status = 'approved'
      group by photographer, license
    ) credits
  ), '[]'::jsonb);
$$;

grant execute on function
  public.gallery_photos(text, text, text, text, int, int),
  public.poster_photos(text, text, int),
  public.gallery_credits()
  to anon, authenticated;
