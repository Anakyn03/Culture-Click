#!/usr/bin/env node
/**
 * Seed Chitrashala (the gallery) with the photographs already attached to the atlas.
 *
 *   npm run seed:gallery
 *   npm run seed:gallery -- --dry-run          # fetch metadata, print, write nothing
 *   npm run seed:gallery -- --state=goa --limit=5
 *
 * Where the photos come from: every entity in data/states/*.json already carries the
 * Commons files its Wikipedia article used (`photo.url` and `photos[]`). Those images
 * are known to depict the subject — unlike a name search, which returns a lot of
 * near-misses — so this pass is safe to approve automatically.
 *
 * What this adds is the part the atlas never had: the *photographer*. The file's
 * Commons metadata (`extmetadata.Artist`) is read for every image, together with its
 * licence, licence URL and source page. Images whose licence is not clearly free are
 * skipped rather than guessed at.
 *
 * Only sized thumbnails (1280 px and 500 px) are stored. Several of the existing
 * `photo_set` URLs point at the original upload — sometimes 10 MB — and this is where
 * that stops reaching a browser.
 *
 * Credentials (same as scripts/seed-atlas.mjs):
 *   VITE_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *
 * Requires supabase/gallery.sql to have been applied first.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = resolve(ROOT, 'data', 'states');
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'CultureClickGallery/1.0 (culture-click gallery seed; contact: project maintainer)';
const BATCH = 40;
const CHUNK = 50;

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? true];
  })
);
const DRY_RUN = Boolean(args['dry-run']);
const STATE_FILTER = typeof args.state === 'string' ? args.state : null;
const LIMIT = Number(args.limit) || Infinity;

// ---------------------------------------------------------------------------
// Credentials (only needed to write)
// ---------------------------------------------------------------------------

function loadEnvFile() {
  const path = resolve(ROOT, '.env.local');
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const fileEnv = loadEnvFile();
const readEnv = (key) => process.env[key] || fileEnv[key];
const SUPABASE_URL = readEnv('SUPABASE_URL') || readEnv('VITE_SUPABASE_URL');
const SERVICE_KEY = readEnv('SUPABASE_SERVICE_ROLE_KEY');

function requireCredentials() {
  if (SUPABASE_URL && SERVICE_KEY) return;
  console.error(
    [
      '',
      'Missing credentials. This script needs:',
      '  VITE_SUPABASE_URL          (Project Settings → API → Project URL)',
      '  SUPABASE_SERVICE_ROLE_KEY  (Project Settings → API → service_role secret)',
      '',
      'Add both to .env.local. The service-role key bypasses RLS — never prefix it',
      'with VITE_ and never commit it.',
      '',
    ].join('\n')
  );
  process.exit(1);
}

// ---------------------------------------------------------------------------
// The atlas dataset
// ---------------------------------------------------------------------------

function readDocuments() {
  return readdirSync(DATA_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8')))
    .filter((doc) => !STATE_FILTER || doc.id === STATE_FILTER);
}

/** The Commons file title inside a URL: strips the `960px-` thumbnail prefix. */
function fileTitle(url) {
  if (typeof url !== 'string' || !url) return null;
  try {
    const path = new URL(url).pathname;
    const segment = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
    const name = segment.replace(/^\d+px-/, '').replace(/_/g, ' ');
    return name ? `File:${name}` : null;
  } catch {
    return null;
  }
}

const documents = readDocuments();
const candidates = [];
const seenFiles = new Set();

for (const doc of documents) {
  const add = (kind, entityId, urls) => {
    for (const url of urls) {
      const title = fileTitle(url);
      if (!title) continue;
      const key = `${kind}:${entityId}:${title}`;
      if (seenFiles.has(key)) continue;
      seenFiles.add(key);
      candidates.push({ kind, entityId, entityName: null, title });
    }
  };

  add('state', doc.id, [doc.photo?.url, ...(doc.photos ?? [])]);
  for (const district of doc.districts ?? []) {
    add('district', district.id, [district.photo?.url, ...(district.photos ?? [])]);
    for (const place of district.places ?? []) {
      add('place', place.id, [place.photo?.url, ...(place.photos ?? [])]);
    }
  }
}

// ---------------------------------------------------------------------------
// Commons metadata
// ---------------------------------------------------------------------------

const ALLOWED_LICENSES = [
  /^cc0/i,
  /^public domain/i,
  /^pd\b/i,
  /^cc[ -]by[ -]sa[ -]?\d/i,
  /^cc[ -]by[ -]?\d/i,
];

const isAllowed = (license) => Boolean(license) && ALLOWED_LICENSES.some((pattern) => pattern.test(license));

const stripHtml = (value) =>
  String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function safeUrl(value) {
  const text = stripHtml(value);
  const match = /https?:\/\/[^\s"'<>]+/.exec(text);
  return match ? match[0] : null;
}

function yearOf(value) {
  const match = /\b(1[89]\d{2}|20\d{2})\b/.exec(stripHtml(value));
  return match ? Number(match[1]) : null;
}

async function fetchMetadata(titles) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'imageinfo',
    iiprop: 'extmetadata|url|size|user',
    iiurlwidth: '1280',
    titles: titles.join('|'),
  });

  const response = await fetch(`${COMMONS}?${params}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Commons answered ${response.status} ${response.statusText}`);

  const body = await response.json();
  return body?.query?.pages ?? [];
}

/** One Commons page → one `photos` row, or null when it is unusable. */
function toRow(candidate, page) {
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return null;

  const meta = info.extmetadata ?? {};
  const license = stripHtml(meta.LicenseShortName?.value);
  const width = Number(info.thumbwidth) || Number(info.width) || 0;

  // Reject the three things that make a photograph unusable on a card: no free
  // licence, no resolution, or a file that is not a photograph at all.
  if (!isAllowed(license)) return { skipped: `licence "${license || 'unstated'}"` };
  if (width < 900) return { skipped: `only ${width}px wide` };

  const photographer =
    stripHtml(meta.Artist?.value) ||
    stripHtml(meta.Credit?.value) ||
    stripHtml(info.user) ||
    'Wikimedia Commons contributor';

  const sourcePage = info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`;
  const thumbUrl = info.thumburl;
  const thumb500 = thumbUrl.replace(/\/1280px-/, '/500px-');

  return {
    row: {
      kind: candidate.kind,
      entity_id: candidate.entityId,
      url: thumbUrl,
      thumb_url: thumb500 === thumbUrl ? null : thumb500,
      width,
      height: Number(info.thumbheight) || null,
      photographer: photographer.slice(0, 200),
      photographer_url: info.user
        ? `https://commons.wikimedia.org/wiki/User:${encodeURIComponent(String(info.user).replace(/ /g, '_'))}`
        : null,
      license: license.slice(0, 80),
      license_url: safeUrl(meta.LicenseUrl?.value) ?? 'https://commons.wikimedia.org/wiki/Commons:Licensing',
      source_page: sourcePage,
      caption: stripHtml(meta.ImageDescription?.value).slice(0, 240) || null,
      shot_year: yearOf(meta.DateTimeOriginal?.value) ?? yearOf(meta.DateTime?.value),
      status: 'approved',
      sha256: createHash('sha256').update(`commons:${page.title}`).digest('hex'),
    },
  };
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const selected = candidates.slice(0, LIMIT === Infinity ? candidates.length : LIMIT);

console.log(`\nChitrashala — gallery seed${DRY_RUN ? ' (dry run)' : ''}`);
console.log(`  target: ${SUPABASE_URL ?? '(no Supabase URL configured)'}`);
console.log(`  atlas:  ${documents.length} state file(s)`);
console.log(`  files:  ${selected.length} Commons file(s) to look up\n`);

if (!selected.length) {
  console.error('  ✗ No photographs found in data/states/*.json.\n');
  process.exit(1);
}

const rows = [];
const skipped = new Map();
let failed = 0;

for (let i = 0; i < selected.length; i += BATCH) {
  const batch = selected.slice(i, i + BATCH);
  let pages;
  try {
    pages = await fetchMetadata(batch.map((candidate) => candidate.title));
  } catch (error) {
    failed += batch.length;
    console.warn(`  ! batch ${i / BATCH + 1}: ${error.message}`);
    continue;
  }

  const byTitle = new Map(pages.map((page) => [String(page.title).replace(/_/g, ' '), page]));

  for (const candidate of batch) {
    const page = byTitle.get(candidate.title);
    if (!page || page.missing) {
      skipped.set('not found on Commons', (skipped.get('not found on Commons') ?? 0) + 1);
      continue;
    }
    const result = toRow(candidate, page);
    if (!result) {
      skipped.set('no thumbnail', (skipped.get('no thumbnail') ?? 0) + 1);
    } else if (result.skipped) {
      skipped.set(result.skipped, (skipped.get(result.skipped) ?? 0) + 1);
    } else {
      rows.push(result.row);
    }
  }

  process.stdout.write(`\r  fetched ${Math.min(i + BATCH, selected.length)} / ${selected.length}`);
  // Wikimedia asks for a reasonable request rate; one batch per second is well inside it.
  if (i + BATCH < selected.length) await new Promise((r) => setTimeout(r, 1000));
}
process.stdout.write('\n');

const byKind = rows.reduce((acc, row) => ({ ...acc, [row.kind]: (acc[row.kind] ?? 0) + 1 }), {});
const licenses = rows.reduce((acc, row) => ({ ...acc, [row.license]: (acc[row.license] ?? 0) + 1 }), {});

console.log('\n  photographs ready:');
for (const [kind, count] of Object.entries(byKind)) console.log(`      ${kind}: ${count}`);
console.log('  licences:');
for (const [license, count] of Object.entries(licenses).sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`      ${license}: ${count}`);
}
if (skipped.size) {
  console.log('  skipped:');
  for (const [reason, count] of [...skipped.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`      ${reason}: ${count}`);
  }
}
if (failed) console.log(`  ! ${failed} file(s) could not be looked up`);

const sample = rows[0];
if (sample) {
  console.log('\n  example row:');
  console.log(`      ${sample.kind}:${sample.entity_id}`);
  console.log(`      📷 ${sample.photographer} · ${sample.license}`);
  console.log(`      ${sample.url}`);
}

if (DRY_RUN) {
  // Calling `process.exit()` right after `fetch` trips a libuv assertion on Windows
  // (`UV_HANDLE_CLOSING`) while undici's keep-alive sockets are still closing, which made a
  // successful dry run report exit code 127. The process is left to end on its own instead.
  console.log('\n  dry run — nothing written.\n');
}

if (!DRY_RUN) {
  requireCredentials();
  const client = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  let written = 0;
  try {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK);
    const { error } = await client
      .from('photos')
      .upsert(batch, { onConflict: 'sha256', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    written += batch.length;
    process.stdout.write(`\r  written ${written} / ${rows.length}`);
  }
  process.stdout.write('\n');
  console.log('\nDone. The gallery is live at /gallery, and entity heroes read from it.\n');
} catch (error) {
  console.error(`\n  ✗ ${error.message}`);
  if (/photos|relation|schema cache/i.test(error.message)) {
    console.error(
      '    The photos table does not exist yet. Run supabase/gallery.sql in the\n' +
        '    Supabase SQL Editor (Dashboard → SQL Editor → New query → paste → Run),\n' +
        '    then run this script again.\n'
    );
  }
  process.exitCode = 1;
  }
}
