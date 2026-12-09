#!/usr/bin/env node
/**
 * Harvest verified photographs for Chitrashala.
 *
 *   npm run harvest:gallery -- --dry-run --state=goa
 *   npm run harvest:gallery -- --state=goa --per=12
 *   npm run harvest:gallery -- --per=12                 # every state + place
 *   npm run harvest:gallery -- --prune --dry-run       # re-verify what is already stored
 *
 * Why this exists
 * ---------------
 * The first seed only read the 1–3 images the atlas already carried per place. This script
 * goes to the source instead: every subject is resolved to its Wikimedia Commons category
 * (place.wikiTitle → Wikidata P373), and only files that category — or one of its
 * subcategories — actually contains are accepted. Category membership is the verification
 * step: it is what makes "this photograph is of the Cellular Jail" a fact rather than a
 * guess from the file's name.
 *
 * Filters, applied to every candidate:
 *   • licence must be CC0 / public domain / CC BY / CC BY-SA (never "fair use" or unknown)
 *   • at least 1000 px wide, JPEG or PNG (no SVG/PDF/TIFF derivations)
 *   • file name must not look like a map, locator, flag, logo, seal, diagram, chart or
 *     document — those share a category with the monument but do not depict it
 *   • the original is never stored: 1280 px for the lightbox/hero, 500 px for the grid
 *
 * `--prune` is the other half of the promise: every stored row is re-checked against Commons
 * (still exists, still free, still big enough, still a photograph) and rows that fail are
 * deleted. It deletes only what it can prove is unusable; it never guesses at "beauty".
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = resolve(ROOT, 'data', 'states');
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const UA = 'CultureClickGallery/1.0 (chitrashala harvest; contact: project maintainer)';
const CHUNK = 50;

// ---------------------------------------------------------------------------
// Args + env
// ---------------------------------------------------------------------------

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  })
);
const DRY = Boolean(args['dry-run']);
const STATE = typeof args.state === 'string' ? args.state : null;
const KIND = typeof args.kind === 'string' ? args.kind : null;
const PER = Math.max(1, Number(args.per) || 12);
const PRUNE = Boolean(args.prune);

function loadEnv() {
  const path = resolve(ROOT, '.env.local');
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
const env = loadEnv();
const URL_ = process.env.SUPABASE_URL || env.VITE_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;

// ---------------------------------------------------------------------------
// HTTP: one request at a time, politely
// ---------------------------------------------------------------------------

let lastCall = 0;
async function api(base, params) {
  const qs = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const wait = 1200 - (Date.now() - lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    let res;
    try {
      res = await fetch(`${base}?${qs}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((r) => setTimeout(r, 2500 * attempt));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      // Wikimedia throttles by user agent; back off further and further rather than give up.
      await new Promise((r) => setTimeout(r, 4000 * attempt));
      if (attempt === 5) throw new Error(`${base} answered ${res.status}`);
      continue;
    }
    if (!res.ok) throw new Error(`${base} answered ${res.status} ${res.statusText}`);
    return res.json();
  }
  throw new Error(`${base} unreachable`);
}

// ---------------------------------------------------------------------------
// Licence / quality rules (shared by harvest and prune)
// ---------------------------------------------------------------------------

const LICENSES = [/^cc0/i, /^public domain/i, /^pd\b/i, /^cc[ -]by[ -]sa[ -]?\d/i, /^cc[ -]by[ -]?\d/i];
const licenseOk = (l) => Boolean(l) && LICENSES.some((p) => p.test(l));

// Files that live in a monument's category but are not photographs of it.
const NOT_A_PHOTO = [
  /\bmap\b/i,
  /\bmaps\b/i,
  /\blocator\b/i,
  /\bflag\b/i,
  /\blogo\b/i,
  /\bseal\b/i,
  /\bemblem\b/i,
  /\bcoat[ _]of[ _]arms\b/i,
  /\bdiagram\b/i,
  /\bchart\b/i,
  /\bplan\b/i,
  /\bicon\b/i,
  /\bsymbol\b/i,
  /\bstamp\b/i,
  /\bcoin\b/i,
  /\bbanknote\b/i,
  /\bscreenshot\b/i,
  /\bsignboard\b/i,
  /\bposter\b/i,
  /\bcertificate\b/i,
  /\bdocument\b/i,
  /\bmanuscript\b/i,
  /\bgraph\b/i,
  /\bwikimedia\b/i,
  /\bcommons\b/i,
  // Historic artwork is not a photograph of the place as it stands today.
  /\bpainting\b/i,
  /\bengraving\b/i,
  /\blithograph\b/i,
  /\betching\b/i,
  /\bdrawing\b/i,
  /\bsketch\b/i,
  /\billustration\b/i,
  /\bpostcard\b/i,
  // Event and people photography shares a place's category without showing the place.
  /\bwriters?\b/i,
  /\bpeople\b/i,
  /\bportraits?\b/i,
  /\bconference\b/i,
  /\bseminar\b/i,
  /\bmeeting\b/i,
  /\bwedding\b/i,
  /\bprotest\b/i,
  /\brally\b/i,
  /\bboys?\b/i,
  /\bgirls?\b/i,
  /\bmen\b/i,
  /\bwomen\b/i,
  /\bman\b/i,
  /\bwoman\b/i,
  /\bchild(?:ren)?\b/i,
  /\bkids?\b/i,
  /\bcrowd\b/i,
  /\btourists?\b/i,
  /\bvisitors?\b/i,
  /\bselfie\b/i,
  /\bfestival\b/i,
  /\bholi\b/i,
  /\bprocession\b/i,
  /\bdancers?\b/i,
  /\bperformance\b/i,
  /\bceremony\b/i,
  // Wildlife lives in a park's category but does not show the park.
  /\bbirds?\b/i,
  /\bkingfisher\b/i,
  /\bpeacock\b/i,
  /\bdeer\b/i,
  /\btiger\b/i,
  /\bleopard\b/i,
  /\bmonkey\b/i,
  /\blangur\b/i,
  /\bsquirrel\b/i,
  /\bbutterfl(?:y|ies)\b/i,
  /\binsects?\b/i,
  /\bsnake\b/i,
  /\bcrocodile\b/i,
  /\bflowers?\b/i,
  // Nineteenth-century prints and engravings of a place are not photographs of it today.
  /\b18\d{2}\b/i,
  // Scanned books, maps with coordinates, wildlife and fairs are not views of a place.
  /\bhandbook\b/i,
  /\bguidebook\b/i,
  /\bbook\b/i,
  /\bgps\b/i,
  /\bcoordinates\b/i,
  /\bfair\b/i,
  /\bhoopoe\b/i,
  /\bupupa\b/i,
  /\([A-Z][a-z]{2,} [a-z]{2,}\)/,
];
const looksUnrelated = (title) => NOT_A_PHOTO.some((p) => p.test(title));

const stripHtml = (v) =>
  String(v ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const safeUrl = (v) => {
  const m = /https?:\/\/[^\s"'<>]+/.exec(stripHtml(v));
  return m ? m[0] : null;
};

const yearOf = (v) => {
  const m = /\b(1[89]\d{2}|20\d{2})\b/.exec(stripHtml(v));
  return m ? Number(m[1]) : null;
};

// ---------------------------------------------------------------------------
// Does this file actually name its subject?
//
// Being filed under "Category:Fort Kochi" is a strong signal, but it also catches a kite
// flown on that beach and a 1663 engraving of the harbour. Requiring the file's own title
// or description to name the subject ("Aguada", "Kochi", "Basilica") removes exactly those,
// and it is a rule that can be checked rather than guessed at.
// ---------------------------------------------------------------------------

const STOP = new Set([
  'the', 'of', 'and', 'at', 'in', 'on', 'a', 'an', 'de', 'da',
  'fort', 'temple', 'palace', 'lake', 'national', 'park', 'beach', 'island', 'caves',
  'museum', 'garden', 'gardens', 'village', 'river', 'hill', 'hills', 'tomb', 'mosque',
  'church', 'monastery', 'falls', 'bridge', 'market', 'city', 'district', 'old', 'new',
  'bom', 'jesus', 'sun', 'mata', 'devi', 'ka', 'ki', 'the', 'heritage', 'memorial',
]);

const fold = (s) =>
  stripHtml(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** The names a photograph might use: "Red Fort" out of "Red Fort (Lal Qila)". */
function nameVariants(entity) {
  const base = String(entity.name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const out = new Set([
    base,
    base.replace(/\s*\([^)]*\)\s*/g, ' ').trim(),
    base.split(/\s+[-–—]\s+/)[0].trim(),
  ]);
  return [...out].filter((n) => n.length >= 3);
}

/**
 * What a photograph of this subject is expected to say. The whole name first ("city
 * palace"), then its distinctive words: "fort" and "palace" prove nothing, but
 * "pichola" and "qila" do.
 */
function distinctiveTokens(entity) {
  const terms = new Set();
  for (const variant of nameVariants(entity)) {
    terms.add(variant);
    for (const word of variant.split(/[^a-z0-9]+/)) {
      if (word.length >= 3 && !STOP.has(word)) terms.add(word);
    }
  }
  return [...terms];
}

function namesSubject(tokens, title, description) {
  const hay = `${fold(title)} ${fold(description)}`;
  return tokens.some((t) => hay.includes(t) || (t.length > 6 && hay.includes(t.slice(0, 6))));
}

// ---------------------------------------------------------------------------
// The atlas
// ---------------------------------------------------------------------------

const allDocs = readdirSync(DATA_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(DATA_DIR, f), 'utf8')));

const entities = [];
for (const state of allDocs) {
  entities.push({ kind: 'state', id: state.id, name: state.name, wiki: state.wikiTitle ?? state.name, stateId: state.id });
  for (const district of state.districts ?? []) {
    entities.push({
      kind: 'district',
      id: district.id,
      name: district.name,
      wiki: district.wikiTitle ?? `${district.name}, ${state.name}`,
      stateId: state.id,
      districtName: district.name,
    });
    for (const place of district.places ?? []) {
      entities.push({
        kind: 'place',
        id: place.id,
        name: place.name,
        wiki: place.wikiTitle ?? null,
        stateId: state.id,
        stateName: state.name,
        districtName: district.name,
      });
    }
  }
}
const entityIndex = new Map(entities.map((e) => [`${e.kind}:${e.id}`, e]));

// A state photo has to show something in the state. Its places supply the words a
// landscape or monument photo of that state would use ("Alleppey", "India Gate"); press
// conferences, maps and portraits mention only the state's name and fail this test.
const placeTermsByState = new Map();
for (const e of entities) {
  if (e.kind !== 'place' || !e.stateId) continue;
  const set = placeTermsByState.get(e.stateId) ?? new Set();
  for (const term of [...nameVariants(e), ...distinctiveTokens(e)]) {
    if (term.length >= 5) set.add(term);
  }
  placeTermsByState.set(e.stateId, set);
}

function mentionsPlaceOfState(entity, page) {
  const terms = placeTermsByState.get(entity.stateId);
  if (!terms || !terms.size) return true;
  const hay = fold(`${page.title} ${page.imageinfo?.[0]?.extmetadata?.ImageDescription?.value ?? ''}`);
  for (const term of terms) if (hay.includes(term)) return true;
  return false;
}
const wanted = entities.filter((e) => (STATE ? e.stateId === STATE : true)).filter((e) => (KIND ? e.kind === KIND : e.kind !== 'district'));

// ---------------------------------------------------------------------------
// Resolve a subject → photographs, and prove they belong to that subject
//
// A category named after the subject is not enough. "Basilica of Bom Jesus" is
// also a basilica in Tremembé, Brazil, whose category holds dozens of
// photographs; the Goa basilica — the one the atlas means — files its own
// photographs under "Basilica of Bom Jesus, Goa". So a candidate must satisfy
// two tests at once:
//
//   1. its own title or description names the subject, and
//   2. it is filed in a category that contains the subject's full name, or the
//      name of the state / district it belongs to.
//
// Test 2 is the geographic anchor. It is what keeps a same-named monument on
// another continent out of the gallery.
// ---------------------------------------------------------------------------

const foldName = (s) => fold(String(s ?? '')).replace(/\s+/g, ' ').trim();

function regionNames(entity) {
  return [entity.kind === 'state' ? entity.name : null, entity.stateName, entity.districtName]
    .map(foldName)
    .filter((n) => n.length >= 3);
}

const categoryList = (page) =>
  (page?.categories ?? []).map((c) => fold(c.title.replace(/^Category:/, '')));

/** Filed under the subject itself, or under the state/district it sits in? */
function inSubjectRegion(entity, page) {
  const cats = categoryList(page);
  if (!cats.length) return false;
  const hay = cats.join(' | ');
  // Commons spells the same place both ways — "Toorji Ka Jhalra" sits in "Toor Ji Ka
  // Jhalra" — so compare once as written and once without any spaces.
  const hayTight = hay.replace(/\s+/g, '');
  const matches = (n) => hay.includes(n) || hayTight.includes(n.replace(/\s+/g, ''));
  if (nameVariants(entity).some(matches)) return true;
  return regionNames(entity).some(matches);
}

const IMAGE_PROPS = {
  prop: 'imageinfo|categories',
  cllimit: 'max',
  iiprop: 'extmetadata|url|size|mime',
  iiurlwidth: '1280',
  iiextmetadatafilter: 'Artist|Credit|LicenseShortName|LicenseUrl|ImageDescription|DateTimeOriginal',
};

async function categoryFiles(category) {
  const data = await api(COMMONS, {
    action: 'query',
    generator: 'categorymembers',
    gcmtitle: `Category:${category}`,
    gcmtype: 'file',
    gcmlimit: '100',
    redirects: '1',
    ...IMAGE_PROPS,
  });
  return data?.query?.pages ?? [];
}

/** Commons full-text search, restricted to image files. */
async function searchFiles(query) {
  const data = await api(COMMONS, {
    action: 'query',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: '50',
    ...IMAGE_PROPS,
  });
  return data?.query?.pages ?? [];
}

// ---------------------------------------------------------------------------
// A Commons page → a `photos` row
// ---------------------------------------------------------------------------

function toRow(entity, page, opts = {}) {
  const info = page?.imageinfo?.[0];
  if (!info?.thumburl) return { skip: 'no thumbnail' };

  const title = page.title.replace(/_/g, ' ');
  if (looksUnrelated(title)) return { skip: 'not a photograph' };

  const mime = String(info.mime ?? '');
  if (!/^image\/(jpeg|png)$/.test(mime)) return { skip: `not a photograph (${mime || 'unknown type'})` };

  const meta = info.extmetadata ?? {};
  if (opts.named) {
    const description = meta.ImageDescription?.value ?? '';
    if (!namesSubject(opts.tokens, title, description)) return { skip: 'does not name the subject' };
  }
  const license = stripHtml(meta.LicenseShortName?.value);
  const width = Number(info.thumbwidth) || Number(info.width) || 0;

  if (!licenseOk(license)) return { skip: `licence "${license || 'unstated'}"` };
  if (width < 1000) return { skip: `only ${width}px wide` };

  const photographer =
    stripHtml(meta.Artist?.value) || stripHtml(meta.Credit?.value) || stripHtml(info.user) || 'Wikimedia Commons contributor';
  const thumb = info.thumburl;
  const small = thumb.replace(/\/1280px-/, '/500px-');

  return {
    row: {
      kind: entity.kind,
      entity_id: entity.id,
      url: thumb,
      thumb_url: small === thumb ? null : small,
      width,
      height: Number(info.thumbheight) || null,
      photographer: photographer.slice(0, 200),
      photographer_url: info.user
        ? `https://commons.wikimedia.org/wiki/User:${encodeURIComponent(String(info.user).replace(/ /g, '_'))}`
        : null,
      license: license.slice(0, 80),
      license_url:
        safeUrl(meta.LicenseUrl?.value) ?? 'https://commons.wikimedia.org/wiki/Commons:Licensing',
      source_page:
        info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`,
      caption: stripHtml(meta.ImageDescription?.value).slice(0, 240) || null,
      shot_year: yearOf(meta.DateTimeOriginal?.value) ?? yearOf(meta.DateTime?.value),
      status: 'approved',
      sha256: createHash('sha256').update(`commons:${page.title}`).digest('hex'),
    },
  };
}

// ---------------------------------------------------------------------------
// Harvest
// ---------------------------------------------------------------------------

async function harvest(entity) {
  const tokens = distinctiveTokens(entity);
  const skipped = new Map();
  const bump = (reason) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1);

  const rows = [];
  const accepted = [];
  const seen = new Set();

  const take = (pages) => {
    for (const page of pages ?? []) {
      if (rows.length >= PER) return;
      if (!page || page.missing || !page.title || seen.has(page.title)) continue;
      seen.add(page.title);
      if (!inSubjectRegion(entity, page)) {
        bump('filed under another place of the same name');
        continue;
      }
      if (isState && !mentionsPlaceOfState(entity, page)) {
        bump('names no landmark of this state');
        continue;
      }
      const result = toRow(entity, page, { named: true, tokens });
      if (result.skip) bump(result.skip);
      else {
        rows.push(result.row);
        accepted.push(page.title.replace(/_/g, ' '));
      }
    }
  };

  const region = entity.stateName ?? entity.name;
  const isState = entity.kind === 'state';
  // The name without its parenthetical: "French Quarter", not "French Quarter (White Town)".
  const plain = nameVariants(entity).slice(-1)[0] ?? entity.name;
  // A state's name alone matches press conferences and portraits; "tourism" steers the
  // search towards its scenery and monuments instead.
  // "&" and brackets are not search terms ("Gajner Palace & Lake" searched literally returns
  // nothing); turn them into plain spaces.
  const searchable = plain.replace(/[^a-z0-9]+/g, ' ').trim();
  const queries = isState
    ? [`${searchable} tourism`, `${searchable} landscape`]
    : [`${searchable} ${entity.districtName ?? region}`, `${searchable} ${region}`, `${searchable} India`]
        .map((q) => q.replace(/\s+/g, ' ').trim());

  // Last resort for a compound name Commons does not index as written: "Gajner Palace & Lake"
  // is filed as "Gajner Wildlife Sanctuary". The region and subject tests still apply.
  const firstWord = searchable.split(' ')[0];
  if (!isState && firstWord.length >= 5 && !STOP.has(firstWord)) queries.push(firstWord);

  // The article's own category first (precise), then full-text search, widening each time.
  if (entity.wiki) take(await categoryFiles(entity.wiki));
  for (const query of [...new Set(queries)]) {
    if (rows.length >= PER) break;
    take(await searchFiles(query));
  }

  return { entity, category: `search: ${queries[0]}`, rows: rows.slice(0, PER), skipped, titles: accepted.slice(0, PER) };
}

// ---------------------------------------------------------------------------
// Prune: re-verify what is already stored
// ---------------------------------------------------------------------------

const fileTitleOf = (row) => {
  const source = row.source_page ?? '';
  const match = /\/wiki\/(.+)$/.exec(source);
  if (match) return decodeURIComponent(match[1]).replace(/_/g, ' ');
  try {
    const path = new URL(row.url).pathname;
    const seg = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)).replace(/^\d+px-/, '');
    return seg ? `File:${seg.replace(/_/g, ' ')}` : null;
  } catch {
    return null;
  }
};

async function verifyRows(client) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client
      .from('photos')
      .select('id,kind,entity_id,source_page,url,photographer,license,width')
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  console.log(`\n  re-verifying ${rows.length} stored photo(s)`);

  const verdicts = new Map(); // id → reason
  const batches = [];
  for (let i = 0; i < rows.length; i += CHUNK) batches.push(rows.slice(i, i + CHUNK));

  for (const batch of batches) {
    const titles = batch.map(fileTitleOf).filter(Boolean);
    const info = new Map();
    const unchecked = new Set();
    if (titles.length) {
      try {
        const data = await api(COMMONS, {
          action: 'query',
          titles: titles.join('|'),
          prop: 'imageinfo|categories',
          cllimit: 'max',
          iiprop: 'extmetadata|size|mime|url',
          iiurlwidth: '1280',
          iiextmetadatafilter: 'LicenseShortName|ImageDescription',
        });
        for (const page of data?.query?.pages ?? []) {
          info.set(String(page.title).replace(/_/g, ' '), page);
        }
      } catch {
        // Throttled: leave this batch exactly as it is. "Could not check" is not "gone".
        for (const title of titles) unchecked.add(title);
        console.log(`\n  ! Commons throttled — ${titles.length} row(s) left unchecked this pass`);
      }
    }

    for (const row of batch) {
      const title = fileTitleOf(row);
      if (!title) {
        verdicts.set(row.id, 'no Commons source');
        continue;
      }
      if (unchecked.has(title)) continue;
      const page = info.get(title);
      if (!page || page.missing) {
        verdicts.set(row.id, 'file no longer on Commons');
        continue;
      }
      if (looksUnrelated(title)) {
        verdicts.set(row.id, 'not a photograph (map/logo/diagram)');
        continue;
      }
      const image = page.imageinfo?.[0];
      const mime = String(image?.mime ?? '');
      if (mime && !/^image\/(jpeg|png)$/.test(mime)) {
        verdicts.set(row.id, `not a photograph (${mime})`);
        continue;
      }
      const license = stripHtml(image?.extmetadata?.LicenseShortName?.value) || row.license;
      if (!licenseOk(license)) {
        verdicts.set(row.id, `licence "${license}"`);
        continue;
      }
      const width = Number(image?.thumbwidth) || Number(image?.width) || row.width || 0;
      if (width && width < 900) {
        verdicts.set(row.id, `only ${width}px wide`);
        continue;
      }
      const entity = entityIndex.get(`${row.kind}:${row.entity_id}`);
      // A place photo must be filed under that place (or its state). A state photo may be
      // one of its landmarks — filed under "Kamakhya Temple", not "Assam" — so the test
      // there is that it names a landmark of the state.
      if (entity?.kind === 'place' && page.categories?.length && !inSubjectRegion(entity, page)) {
        verdicts.set(row.id, 'filed under another place of the same name');
        continue;
      }
      if (entity?.kind === 'state' && !mentionsPlaceOfState(entity, page)) {
        verdicts.set(row.id, 'names no landmark of this state');
        continue;
      }
    }
  }

  return { rows, verdicts };
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

if (!URL_ || !KEY) {
  console.error('\nMissing VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local.\n');
  process.exit(1);
}
const client = createClient(URL_, KEY, { auth: { persistSession: false } });

if (args['refill-states']) {
  // Restore each state's borrowed rotation from photographs already stored for its places.
  // No Commons calls: every place row has already been verified.
  const existing = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client
      .from('photos')
      .select('kind,entity_id,url,thumb_url,width,height,photographer,photographer_url,license,license_url,source_page,caption,shot_year,sha256')
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    existing.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const byState = new Map();
  for (const row of existing) {
    if (row.kind !== 'place') continue;
    const owner = entityIndex.get(`place:${row.entity_id}`);
    if (!owner?.stateId) continue;
    const list = byState.get(owner.stateId) ?? [];
    list.push(row);
    byState.set(owner.stateId, list);
  }

  const copies = [];
  for (const state of entities.filter((e) => e.kind === 'state')) {
    const own = existing.filter((r) => r.kind === 'state' && r.entity_id === state.id);
    let have = own.length;
    for (const src of byState.get(state.id) ?? []) {
      if (have >= PER) break;
      const sha = createHash('sha256').update(`commons-state:${src.source_page}`).digest('hex');
      if (own.some((r) => r.sha256 === sha)) continue;
      copies.push({ ...src, kind: 'state', entity_id: state.id, sha256: sha, status: 'approved' });
      have += 1;
    }
  }

  let written = 0;
  for (let i = 0; i < copies.length; i += CHUNK) {
    const { error } = await client
      .from('photos')
      .upsert(copies.slice(i, i + CHUNK), { onConflict: 'sha256', ignoreDuplicates: true });
    if (error) {
      console.error(`  ✗ ${error.message}`);
      process.exitCode = 1;
      break;
    }
    written = Math.min(i + CHUNK, copies.length);
  }
  console.log(`\n  state rotation topped up: ${written} of ${copies.length} row(s)\n`);
  process.exit(0);
}

if (PRUNE) {
  const { rows, verdicts } = await verifyRows(client);
  const byReason = new Map();
  for (const reason of verdicts.values()) byReason.set(reason, (byReason.get(reason) ?? 0) + 1);

  console.log(`  to remove: ${verdicts.size} of ${rows.length}`);
  for (const [reason, n] of [...byReason].sort((a, b) => b[1] - a[1])) console.log(`      ${n}  ${reason}`);
  for (const row of rows.filter((r) => verdicts.has(r.id)).slice(0, 25)) {
    console.log(`      - ${row.kind}:${row.entity_id}  ${verdicts.get(row.id)}`);
  }

  if (!verdicts.size) {
    console.log('\n  nothing to remove — every stored photograph still verifies.\n');
  } else if (DRY) {
    console.log('\n  dry run — no rows deleted.\n');
  } else {
    const ids = [...verdicts.keys()];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { error } = await client.from('photos').delete().in('id', ids.slice(i, i + CHUNK));
      if (error) {
        console.error(`  ✗ delete failed: ${error.message}`);
        process.exitCode = 1;
        break;
      }
    }
    console.log(`\n  removed ${ids.length} photograph(s) that no longer verify.\n`);
  }
  process.exit(0);
}

console.log(`\nChitrashala — harvest${DRY ? ' (dry run)' : ''}`);
console.log(`  target : ${URL_}`);
console.log(`  scope  : ${wanted.length} subject(s), up to ${PER} photograph(s) each\n`);

const allRows = [];
const report = [];

for (const [index, entity] of wanted.entries()) {
  let result = null;
  let failure = null;
  // A subject throttled by Wikimedia is worth one more attempt after a pause.
  for (let tryIndex = 0; tryIndex < 2 && !result; tryIndex += 1) {
    if (tryIndex) await new Promise((r) => setTimeout(r, 6000));
    try {
      result = await harvest(entity);
    } catch (error) {
      failure = error;
    }
  }
  if (result) {
    allRows.push(...result.rows);
    report.push({
      entity,
      category: result.category,
      added: result.rows.length,
      titles: result.titles,
      skipped: [...result.skipped].sort((a, b) => b[1] - a[1]).slice(0, 2),
    });
  } else {
    report.push({ entity, category: null, added: 0, skipped: [['error: ' + failure.message, 1]] });
  }
  process.stdout.write(`\r  ${index + 1} / ${wanted.length}  ${entity.kind}:${entity.id}            `);
}
process.stdout.write('\n');

// A state gallery is a gallery of that state's landmarks. Where a state's own search came
// up short, its places' verified photographs fill the rotation — they are already proven to
// show something in that state, which is exactly what a state gallery needs.
const placeRowsByState = new Map();
for (const row of allRows) {
  if (row.kind !== 'place') continue;
  const owner = entityIndex.get(`place:${row.entity_id}`);
  if (!owner?.stateId) continue;
  const list = placeRowsByState.get(owner.stateId) ?? [];
  list.push(row);
  placeRowsByState.set(owner.stateId, list);
}
for (const state of wanted.filter((e) => e.kind === 'state')) {
  const own = allRows.filter((r) => r.kind === 'state' && r.entity_id === state.id);
  let have = own.length;
  for (const src of placeRowsByState.get(state.id) ?? []) {
    if (have >= PER) break;
    if (own.some((r) => r.sha256 === src.sha256)) continue;
    allRows.push({
      ...src,
      kind: 'state',
      entity_id: state.id,
      sha256: createHash('sha256').update(`commons-state:${src.source_page}`).digest('hex'),
    });
    have += 1;
  }
  const entry = report.find((r) => r.entity === state);
  if (entry) entry.added = have;
}

if (DRY) {
  console.log('\n  resolved categories / acceptance:');
  for (const r of report) {
    console.log(
      `      ${r.added.toString().padStart(2)}  ${r.entity.kind}:${r.entity.id}  ${r.category ?? '(no category)'}${
        r.skipped.length ? '  [' + r.skipped.map(([k, v]) => `${k} ×${v}`).join('; ') + ']' : ''
      }`
    );
    for (const title of (r.titles ?? []).slice(0, 3)) console.log(`            · ${title.replace(/^File:/, '')}`);
  }
  console.log(`\n  would write ${allRows.length} row(s) — nothing written.\n`);
  process.exit(0);
}

let written = 0;
for (let i = 0; i < allRows.length; i += CHUNK) {
  const batch = allRows.slice(i, i + CHUNK);
  const { error } = await client.from('photos').upsert(batch, { onConflict: 'sha256', ignoreDuplicates: true });
  if (error) {
    console.error(`\n  ✗ ${error.message}`);
    process.exitCode = 1;
    break;
  }
  written += batch.length;
  process.stdout.write(`\r  written ${written} / ${allRows.length}`);
}
process.stdout.write('\n');

const short = report.filter((r) => r.added < PER);
console.log(`\n  subjects reaching ${PER}: ${report.length - short.length} / ${report.length}`);
if (short.length) {
  console.log('  short:');
  for (const r of short.filter((r) => r.entity.kind === 'place').slice(0, 40)) {
    console.log(`      ${r.added}  ${r.entity.id}`);
  }
}
console.log('');
