# Chitrashala — the gallery that feeds every poster

> **Name.** *Chitrashala* (चित्रशाला, "the picture hall") — gallery tab label
> **"Chitrashala · Gallery"**, route `/gallery`. If you prefer plain English, the whole
> rename is one constant in `src/components/SubNav.jsx` plus the route title.

## 1. What exists today

| Piece | Where | State |
| --- | --- | --- |
| Poster photo fields | `photo_url`, `photo_title`, `photo_set` on states / districts / places | present |
| Rotation clock | `photoBucket()` in `src/lib/photo.js` — 5-day bucket | works |
| Rotation pick | `photoSet[bucket % set.length]` | crude (see §2) |
| Gallery tab | `src/pages/PlacePage.jsx` | **placeholder text only** |
| Credits | `PlaceImage` `showCredit` prop | used on hero only, says "Wikimedia Commons · <article>" |
| User photo upload | — | does not exist |
| Storage bucket | — | none (project has zero buckets) |

Live counts at the time of writing: 36 states / 45 districts / 78 places / 69 festivals.
Rotation coverage is thin and uneven:

| Table | rows | has `photo_set` | ≥2 photos | none |
| --- | --- | --- | --- | --- |
| states | 36 | 0 | 0 | **36** |
| districts | 45 | 1 | 1 | 44 |
| places | 78 | 63 | 63 | 15 |

So today the *most visible* posters (state heroes and homepage cards) never rotate at all,
and the place sets are 2–3 images each.

## 2. What is wrong with the current concept

1. **States are excluded.** `photo_set` was only populated for places (and one district by
   accident), so the home page and every state page show one fixed image forever.
2. **The set is not a gallery.** It is whatever filenames happened to sit on the Wikipedia
   article, with no photographer, no license, no review. `photo_title` credits the *article*,
   not the person who took the photograph — the opposite of trustworthy.
3. **All entities rotate in lockstep.** `photoBucket()` is global, so every card on a page
   switches on the same day, and the `% length` pick can land on the lead image again.
4. **46 of 180 set URLs are full-size originals** (`upload.wikimedia.org/.../File.jpg`, no
   `/thumb/` width), so `resolvePhoto` has no width to rewrite and the browser downloads the
   original — several MB for a 180 px card.
5. **No path for a real photograph.** A visitor who takes a better picture of Hawa Mahal has
   nowhere to put it, so the imagery can only ever be as good as a Wikipedia lead image.

The fix is not "more poster fields". It is **one gallery that owns every image on the site**;
posters become a read-only, time-rotated view over it. Then "change the poster" and "add a
photo" are the same operation.

## 3. Data model

One row per photograph, one primary subject (the entity it is *of*). A photo of Jaipur's
Hawa Mahal belongs to the place; it can still be borrowed by its district and state through
the inheritance chain in §4.

```sql
create type public.photo_status as enum ('pending', 'approved', 'rejected');

create table public.photos (
  id             uuid primary key default gen_random_uuid(),
  subject_kind   text not null check (subject_kind in ('state', 'district', 'place')),
  subject_id     text not null,                    -- states.id / districts.id / places.id
  storage_path   text,                             -- bucket object (user uploads)
  source_url     text,                             -- remote URL (Commons seeds)
  source_page    text,                             -- Commons file page / original post
  width          int,
  height         int,
  mime           text,
  bytes          int,
  -- attribution: the whole point of the tab
  photographer   text not null,                    -- real name or handle
  photographer_url text,                           -- profile / user page, optional
  license        text not null,                    -- 'CC BY-SA 4.0', 'CC0', 'own work'
  license_url    text,
  caption        text,
  shot_year      int,
  -- lifecycle
  status         public.photo_status not null default 'pending',
  featured_rank  int,                              -- curator's "use this one" weight
  uploaded_by    uuid references auth.users(id) on delete set null,
  reviewed_by    uuid references auth.users(id) on delete set null,
  reviewed_at    timestamptz,
  reject_reason  text,
  sha256         text,                             -- exact duplicate guard
  created_at     timestamptz not null default now(),
  unique (sha256)
);

create index photos_subject_idx on public.photos (subject_kind, subject_id, status);
create index photos_credit_idx  on public.photos (photographer);
```

`photo_url/photo_title/photo_set` stay in place as the **fallback layer** — the site keeps
working while the gallery is seeded, and a subject with no approved photo still renders.

## 4. Poster selection (replaces `photoBucket() % length`)

`poster_photos(p_kind, p_id, p_limit, p_bucket)` returns up to N candidates, server-side:

1. **Pool** = approved photos whose subject is this entity, then its parent district, then its
   state, then (for a state) any place inside it. Most-specific wins; a state with no own photo
   borrows from its best places instead of showing one static image.
2. **Order** = deterministic hash of `(photo.id, bucket)` weighted by `featured_rank`, so each
   entity rotates on its own schedule instead of the whole page switching at once.
3. **De-duplicate** within a page: no image twice, no two consecutive photos by the same
   photographer in the gallery grid.
4. **Bucket length** stays configurable (`POSTER_BUCKET_DAYS`, default 5). A per-entity
   offset is derived from the id, not stored.
5. Client fallback: gallery → `photo_set[bucket % len]` → `photo_url` → gradient.

Rotation needs no cron and no table writes: it is a pure function of `(id, bucket)`, exactly
like today, just scoped and join-aware.

## 5. Filling the gallery (no AI, real photographers)

### 5a. Seed pass — Wikimedia Commons (immediate volume, verifiable authorship)

`scripts/seed-gallery.mjs`, run with the service-role key:

- For every state / district / place, ask Commons for candidate files: the entity's Commons
  **category** first, then the files already on the Wikipedia article, then a Commons search
  restricted to `filetype:bitmap`.
- Pull `extmetadata`: `Artist` (strip HTML → **photographer**), `Credit`, `LicenseShortName`,
  `LicenseUrl`, `ImageDescription`, `DateTimeOriginal`, `UsageTerms`.
- **License allowlist only**: CC0, public domain, CC BY 2.0/3.0/4.0, CC BY-SA 2.0/3.0/4.0.
  Anything non-free, "fair use", or unstated is skipped, not guessed.
- Reject maps, logos, flags, diagrams, and images narrower than 1200 px.
- Store **sized thumbnails only** (960 for cards, 1920 for heroes) — never the original file,
  which also retires the 46-original bug in §2.4.
- Target 6–10 approved photos per place, 8–12 per state, so every poster has a real pool.

This is what makes the tab trustworthy on day one: a named photographer, a license, and a link
to the source page for every single frame.

### 5b. Visitor uploads — "post your photograph"

Signed-in only, and deliberately small in scope for v1:

1. `/gallery` and each entity's Gallery tab show **Add your photograph**.
2. Choose a subject (pre-filled when opened from a state/district/place page; free choice on
   the main gallery page).
3. Client-side prep in a `<canvas>`: downscale to max 2000 px on the long edge, re-encode as
   WebP q0.82 (**this also strips EXIF/GPS**, which is a privacy feature, not a side effect),
   enforce ≤ 5 MB.
4. Upload to Storage bucket `gallery` at `{subject_kind}/{subject_id}/{uuid}.webp`.
5. Insert a `photos` row with `status='pending'`, `photographer = profile display name`,
   `license = 'own work'`, `uploaded_by = auth.uid()`.
6. The row is invisible on the site until approved. Uploader sees "In review" in their account.

Bucket policy: public **read**, insert/update/delete only under the uploader's own prefix,
`image/webp` only, 5 MB cap. No service-role key is ever in the browser.

### 5c. Moderation

- v1: approve/reject from the Supabase dashboard (one query away), plus
  `scripts/moderate-gallery.mjs --list|--approve <id>|--reject <id>` for a faster loop.
- Rules checked at review: subject actually matches, no people without consent, no
  watermarks/screenshots, no AI-generated imagery, credit line is a real person.
- Rate limit: 10 pending uploads per user per day (counted server-side in the insert RPC).
- Duplicate: `sha256` unique constraint; optional perceptual hash later.

### 5d. "Not AI generated" — stated honestly

No technical test can prove a photograph is not generated. What the site can promise, and
should say in those words: **every image carries a named photographer, a license, and a source
link**; uploads are declared as the uploader's own work and reviewed by a human before they
appear. For seeded Commons images, the source page is the proof. A badge that claims
"AI-free" without that would be theatre.

## 6. UI

- **`/gallery` (Chitrashala)** — the new tab in `SubNav`, next to Heritage Timeline.
  - Masonry grid, `object-cover`, lazy loaded, sized from stored `width`/`height` (no layout
    shift).
  - Filters: state → district → place, plus subject type and photographer.
  - Lightbox: full caption, `📷 Photographer · License` with the license/source links,
    previous/next, and **Use as poster** for a signed-in curator.
  - Empty state names the next step ("Be the first to add a photograph of X").
- **Entity pages** — the existing placeholder Gallery tab in `PlacePage` becomes the real grid
  (same component), and State/District pages gain a 6-image strip linking into the filtered
  gallery. Hero images read from the poster pool.
- **Credits** — a `/credits` page listing licenses in bulk, linked in the footer. CC BY-SA
  requires attribution to travel with the image; a caption on every image plus a credits page
  is the honest way to do it.
- Every `<img>` keeps the photographer credit visible on hover/focus in the gallery, and in the
  hero caption (`showCredit` already exists).

## 7. What changes in code

| File | Change |
| --- | --- |
| `supabase/schema.sql` | `photos` table, enum, indexes, RLS, `gallery_index()` and `poster_photos()` RPCs, `gallery_add_photo()` insert guard |
| `scripts/seed-gallery.mjs` | new — Commons seeding with credits + licenses |
| `scripts/moderate-gallery.mjs` | new — list/approve/reject |
| `src/lib/galleryApi.js` | new — fetch gallery page, poster candidates, submit photo |
| `src/lib/photo.js` | `photoOf()` delegates to the poster pool with the existing fields as fallback |
| `src/pages/GalleryPage.jsx` | new — filters, grid, lightbox, upload entry |
| `src/components/GalleryGrid.jsx` | new — shared by the page and the entity tabs |
| `src/components/PhotoCredit.jsx` | new — photographer + license + source, one shape everywhere |
| `src/components/UploadPhotoDialog.jsx` | new — subject picker, file prep, declaration checkbox |
| `src/pages/PlacePage.jsx` | replace the placeholder gallery tab |
| `src/pages/StatePage.jsx`, `DistrictPage.jsx` | gallery strip |
| `src/components/SubNav.jsx`, `src/App.jsx` | tab + route |
| `index.html` | preconnect to the Storage host |

## 8. Rollout

| Phase | Scope | Done when |
| --- | --- | --- |
| **G1 — read-only gallery** | schema, Commons seed, `/gallery`, entity tabs, posters read from the pool, credits page | every state and place shows ≥6 credited photos; posters rotate from the pool; no original-size downloads; `photo_set` still the fallback |
| **G2 — uploads** | bucket + policies, upload dialog, canvas prep, pending queue, moderation script, account "in review" list | a signed-in user can submit, sees "in review", an admin approves, the photo appears in the gallery and enters rotation |
| **G3 — curation** | featured rank, "use as poster", report photo, photographer filter/pages, per-image analytics (views → saves) | a curator can pin a poster; a reported photo can be hidden without deleting it |
| **G4 — polish** | festival-month weighting, "on this day", blurhash placeholders, state-level curated hero rotation | rotation visibly reacts to the calendar |

Each phase is independently shippable; G1 alone already retires the static-state-poster problem.

## 9. Risks / decisions for you

1. **Name** — Chitrashala (recommended) vs plain "Art Gallery".
2. **Moderation owner** — somebody has to approve uploads; without that, v1 should ship
   read-only (G1) and defer G2.
3. **License policy** — allow only CC0/PD/CC BY(-SA), or also "displayed with permission"
   for visitor uploads? Recommended: own-work declaration + the site's standard display license
   (e.g. CC BY-SA 4.0) so downstream reuse stays legal.
4. **Quality bar** — minimum 1200 px, no watermarks, subject must be recognisable. Rejecting
   is normal; say so in the upload copy.
5. **Storage cost** — 78 places × 10 photos × ~300 KB ≈ 230 MB. Fine, but note that Supabase
   Storage bills egress; sized thumbnails keep this small.
6. **Copyright** — a takedown address is required the moment uploads open; put it in the
   footer and the upload dialog.
