import {
  PROVIDER_DISPLAY,
  SORT_ORDER_DISPLAY,
  type MusicProvider,
  type PendingDecision,
  type Playlist,
  type RemovalRecord,
  type SiftSession,
  type SiftSource,
  type SortOrder,
  type Track,
} from '../types';
import type { CompactSession, StoredTracks } from './sessionFormat';

/**
 * Type guards for stored data, which may be old, new or truncated JSON with wrong shapes. Checked
 * once at the boundary.
 */

type UnknownRecord = Record<string, unknown>;

function isObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  // Number.isFinite is false for anything that isn't a number (it never coerces).
  return Number.isFinite(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value);
}

function isArrayOf<T>(value: unknown, guard: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

export function isSortOrder(value: unknown): value is SortOrder {
  return typeof value === 'string' && Object.hasOwn(SORT_ORDER_DISPLAY, value);
}

function isMusicProvider(value: unknown): value is MusicProvider {
  return typeof value === 'string' && Object.hasOwn(PROVIDER_DISPLAY, value);
}

export function isTrack(value: unknown): value is Track {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.artist === 'string' &&
    typeof value.album === 'string' &&
    isFiniteNumber(value.duration) &&
    isFiniteNumber(value.playCount) &&
    typeof value.dateAdded === 'string' &&
    isOptionalString(value.artworkURL) &&
    isOptionalString(value.previewURL) &&
    isOptionalFiniteNumber(value.trackNumber) &&
    isOptionalFiniteNumber(value.discNumber)
  );
}

function isPlaylist(value: unknown): value is Playlist {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    isFiniteNumber(value.trackCount) &&
    isOptionalString(value.artworkURL)
  );
}

export function isSiftSource(value: unknown): value is SiftSource {
  if (!isObject(value)) return false;
  if (value.type === 'library') return true;
  return value.type === 'playlist' && isPlaylist(value.playlist);
}

/**
 * A usable history record. Checks only fields read (`track.id`, `source.type`,
 * `source.playlist.id`), so other drift doesn't drop records.
 */
export function isRemovalRecord(value: unknown): value is RemovalRecord {
  if (!isObject(value) || !isObject(value.track) || typeof value.track.id !== 'string') {
    return false;
  }
  if (value.collected !== undefined && typeof value.collected !== 'boolean') return false;
  const source = value.source;
  if (!isObject(source)) return false;
  if (source.type === 'library') return true;
  return source.type === 'playlist' && isObject(source.playlist) && typeof source.playlist.id === 'string';
}

/**
 * A Spotify local file record (null id). Local files are skipped now: expected legacy, not
 * corruption.
 */
export function isLegacyLocalFileRecord(value: unknown): boolean {
  return isObject(value) && isObject(value.track) && value.track.id === null;
}

/** A track main's builds kept for a Spotify local file: its id is null. */
function isIdlessTrack(value: unknown): boolean {
  return isObject(value) && value.id === null;
}

/**
 * Upgrade an older session before validation: drop null-id local-file tracks and move the cursor
 * back accordingly. Else unchanged.
 */
export function migrateLegacySession(value: unknown): unknown {
  if (!isObject(value) || !Array.isArray(value.tracks)) return value;
  const migrated: UnknownRecord = { ...value };
  const { tracks, cursor } = value;
  if (typeof cursor === 'number') {
    const droppedBeforeCursor = tracks.slice(0, Math.max(0, cursor)).filter(isIdlessTrack).length;
    migrated.cursor = cursor - droppedBeforeCursor;
  }
  for (const key of ['tracks', 'kept', 'removed', 'skipped', 'pendingKeeps']) {
    const list = value[key];
    if (Array.isArray(list)) {
      const items: unknown[] = list;
      migrated[key] = items.filter((item) => !isIdlessTrack(item));
    }
  }
  return migrated;
}

function isPendingDecision(value: unknown): value is PendingDecision {
  return (
    isObject(value) &&
    typeof value.trackId === 'string' &&
    (value.decision === 'keep' || value.decision === 'remove' || value.decision === 'skip') &&
    isFiniteNumber(value.at)
  );
}

/** Fields full and compact sessions (#150) share: cursor, sort, saved time and optional ones. */
function hasSessionFields(value: UnknownRecord): boolean {
  return (
    isFiniteNumber(value.cursor) &&
    Number.isInteger(value.cursor) &&
    value.cursor >= 0 &&
    isSortOrder(value.sortOrder) &&
    typeof value.savedAt === 'string' &&
    (value.provider === undefined || isMusicProvider(value.provider)) &&
    (value.source === undefined || isSiftSource(value.source)) &&
    (value.removalErrors === undefined || isArrayOf(value.removalErrors, isString)) &&
    (value.failedRemovalIds === undefined || isArrayOf(value.failedRemovalIds, isString)) &&
    (value.pending === undefined || value.pending === null || isPendingDecision(value.pending))
  );
}

export function isSiftSession(value: unknown): value is SiftSession {
  return (
    isObject(value) &&
    isArrayOf(value.tracks, isTrack) &&
    isArrayOf(value.kept, isTrack) &&
    isArrayOf(value.removed, isTrack) &&
    isArrayOf(value.skipped, isTrack) &&
    hasSessionFields(value)
  );
}

/**
 * Legacy pendingKeeps never sent to "- Sifted". Doesn't affect loading; only usable tracks return.
 */
export function legacyPendingKeeps(value: unknown): Track[] {
  if (!isObject(value) || !Array.isArray(value.pendingKeeps)) return [];
  return value.pendingKeeps.filter(isTrack);
}

/**
 * The "<name> - Sifted" playlist a session saved by those builds named (its
 * siftedPlaylistId), or null when it named none usable.
 */
export function legacySiftedPlaylistId(value: unknown): string | null {
  if (!isObject(value)) return null;
  const id = value.siftedPlaylistId;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** From a build that copied playlist keeps to "- Sifted" (has pendingKeeps or siftedPlaylistId). */
export function savedBeforeKeepsRemembered(value: unknown): boolean {
  return isObject(value) && ('pendingKeeps' in value || 'siftedPlaylistId' in value);
}

/** A stored compact session (#150), before it is joined to its track list. */
export function isCompactSession(value: unknown): value is CompactSession {
  return (
    isObject(value) &&
    value.v === 2 &&
    (value.tracksSlot === 'a' || value.tracksSlot === 'b') &&
    typeof value.tracksVersion === 'string' &&
    isArrayOf(value.keptIds, isString) &&
    isArrayOf(value.removedIds, isString) &&
    isArrayOf(value.skippedIds, isString) &&
    hasSessionFields(value)
  );
}

/** The stored track list a compact session points at (#150). */
export function isStoredTracks(value: unknown): value is StoredTracks {
  return isObject(value) && typeof value.version === 'string' && isArrayOf(value.tracks, isTrack);
}
