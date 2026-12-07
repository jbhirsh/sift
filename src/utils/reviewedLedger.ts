import type { MusicProvider, SiftSource } from '../types';

/**
 * The ledger of songs kept in earlier sifts (#143), as stored: a map from a
 * source key to the kept track ids. Library sifts leave kept songs where
 * they are, so without it every library sift offered every kept song again.
 */
export type ReviewedLedger = Record<string, string[]>;

/**
 * Where a source's kept ids live in the ledger. Keyed by provider as well,
 * since track ids are only unique within one service.
 */
export function ledgerKey(provider: MusicProvider, source: SiftSource): string {
  return source.type === 'playlist'
    ? `${provider}:playlist:${source.playlist.id}`
    : `${provider}:library`;
}

/**
 * Parse a stored ledger. Anything that isn't an object of string arrays is
 * left out entry by entry, so one bad value can't cost the rest; a blob that
 * isn't JSON at all throws, for the caller to report.
 */
export function parseLedger(json: string | null): ReviewedLedger {
  const parsed: unknown = JSON.parse(json ?? '{}');
  // JSON.parse builds plain objects, so this leaves out null, strings,
  // numbers and booleans in one test.
  if (!(parsed instanceof Object) || Array.isArray(parsed)) return {};
  const ledger: ReviewedLedger = {};
  const entries: [string, unknown][] = Object.entries(parsed);
  for (const [key, value] of entries) {
    if (Array.isArray(value)) {
      const ids: unknown[] = value;
      ledger[key] = ids.filter((id): id is string => typeof id === 'string');
    }
  }
  return ledger;
}

/** Add ids to a source's entry, without duplicates. Returns a new ledger. */
export function mergeIntoLedger(
  ledger: ReviewedLedger,
  key: string,
  ids: Iterable<string>,
): ReviewedLedger {
  const merged = new Set(ledger[key] ?? []);
  for (const id of ids) merged.add(id);
  return { ...ledger, [key]: [...merged] };
}

/**
 * Take ids out of a source's entry (a keep changed to something else).
 * Returns a new ledger; an entry left empty is dropped.
 */
export function removeFromLedger(
  ledger: ReviewedLedger,
  key: string,
  ids: Iterable<string>,
): ReviewedLedger {
  const drop = new Set(ids);
  const kept = (ledger[key] ?? []).filter((id) => !drop.has(id));
  const { [key]: _old, ...rest } = ledger;
  return kept.length > 0 ? { ...rest, [key]: kept } : rest;
}

/** Setup's footnote under "Include songs I've already sifted". */
export function reviewedNote(count: number, included: boolean): string {
  if (included)
    return 'Songs you’ve already kept are included in new sifts. Songs you removed stay out.';
  const n = count.toLocaleString('en-US');
  return count === 1
    ? '1 song you’ve already kept is left out of new sifts.'
    : `${n} songs you’ve already kept are left out of new sifts.`;
}
