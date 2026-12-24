import * as Sentry from '@sentry/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MusicProvider } from '../types';
import type { MusicProviderService } from './MusicProviderInterface';
import { collectedRemovalIds, collectsRemovals, deletionCandidates } from '../utils/libraryRemovals';
import { loadHistory } from './RemovalHistoryStore';
import { trace } from './trace';

// Once a launch, Setup says how many collected songs the user deleted in Music (#183). Such songs
// left "Sift — Removed" and the library. Silent without access. SiftDeletedInMusic fakes it (flow
// 27).

/**
 * Already-reported deletions, id lists by provider. Removal records stay: songs can return (lapsed
 * subscription, sync) and must stay excluded, just not recounted.
 */
const REPORTED_KEY = 'sift_deleted_in_music_reported';

interface Look {
  provider: MusicProvider;
  /** Deleted since, not said yet. */
  deleted: string[];
  /** Every song still collected, to keep the reported list to those. */
  collected: Set<string>;
}

// Kept until a Setup shows it: one gone early leaves it for the next.
let look: Promise<Look> | null = null;
let shown = false;

async function storedReported(): Promise<Record<string, string[]>> {
  // Non-object values read as none; null throws, and callers catch.
  const parsed = JSON.parse((await AsyncStorage.getItem(REPORTED_KEY)) ?? '{}') as Record<string, unknown>;
  const lists: Record<string, string[]> = {};
  for (const [provider, value] of Object.entries(parsed)) {
    if (!Array.isArray(value)) continue;
    const ids: unknown[] = value;
    lists[provider] = ids.filter((id): id is string => typeof id === 'string');
  }
  return lists;
}

async function lookNow(service: MusicProviderService, provider: MusicProvider): Promise<Look> {
  const nothing: Look = { provider, deleted: [], collected: new Set() };
  try {
    if (!collectsRemovals(provider) || !service.deletedFromLibrary) return nothing;
    // Silent without library access: this never asks for it.
    if (!(await service.isAuthorized())) return nothing;
    const history = await loadHistory();
    // A provider with no list yet has none reported (new Set(undefined) is empty).
    const reported = new Set((await storedReported().catch((): Record<string, string[]> => ({})))[provider]);
    const candidates = deletionCandidates(history, provider).filter((t) => !reported.has(t.id));
    if (candidates.length === 0) return nothing;
    const deleted = await service.deletedFromLibrary(candidates);
    if (deleted.length > 0) trace('deleted-in-music', { count: deleted.length });
    return { provider, deleted, collected: collectedRemovalIds(history, provider) };
  } catch (err) {
    Sentry.captureException(err, { tags: { flow: 'deleted-in-music' } });
    return nothing;
  }
}

/**
 * Count of collected songs the user deleted in Music (#183). Looks once per launch, if anything to
 * look up, until shown, then 0. Also 0 without access or on failure. Never rejects.
 */
export async function deletedInMusicCount(service: MusicProviderService, provider: MusicProvider): Promise<number> {
  look ??= lookNow(service, provider);
  const result = await look;
  return shown ? 0 : result.deleted.length;
}

/** Marks those songs reported, never recounted. Never rejects. */
export async function markDeletedInMusicShown(): Promise<void> {
  if (shown || !look) return;
  shown = true;
  const { provider, deleted, collected } = await look;
  if (deleted.length === 0) return;
  try {
    const lists = await storedReported().catch((): Record<string, string[]> => ({}));
    // Only songs still collected: a restored one's records are gone.
    const reported = new Set(lists[provider]);
    for (const id of deleted) reported.add(id);
    const ids = [...reported].filter((id) => collected.has(id));
    await AsyncStorage.setItem(REPORTED_KEY, JSON.stringify({ ...lists, [provider]: ids }));
  } catch (err) {
    Sentry.captureException(err, { tags: { flow: 'deleted-in-music' } });
  }
}
