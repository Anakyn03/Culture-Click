/**
 * Helpers every data script needs.
 *
 * The .env reader and the Wikimedia metadata cleanup (HTML entities, licence names,
 * years) were copied into each script and had started to differ. They live here once.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Minimal .env reader — avoids adding a dependency for one file. */
export function loadEnv(root) {
  const path = resolve(root, '.env.local');
  if (!existsSync(path)) return {};

  const out = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) out[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Wikimedia returns HTML fragments; this turns one into plain text. */
export const stripHtml = (value) =>
  String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The first http(s) link inside a stripped HTML fragment. */
export function safeUrl(value) {
  const match = /https?:\/\/[^\s"'<>]+/.exec(stripHtml(value));
  return match ? match[0] : null;
}

/** A four-digit year inside a date field, or null. */
export function yearOf(value) {
  const match = /\b(1[89]\d{2}|20\d{2})\b/.exec(stripHtml(value));
  return match ? Number(match[1]) : null;
}

/** Licences a photograph may carry to be shown on the site. */
const LICENSES = [/^cc0/i, /^public domain/i, /^pd\b/i, /^cc[ -]by[ -]sa[ -]?\d/i, /^cc[ -]by[ -]?\d/i];

export const licenseOk = (license) => Boolean(license) && LICENSES.some((pattern) => pattern.test(license));
