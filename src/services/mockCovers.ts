import { Paths } from 'expo-file-system';
import { tracing } from './trace';
import covers from './mockCovers.json';

/**
 * Mock album covers. `mock-cover:<slug>` resolves to E2E's bundled file, so no flow waits on
 * network. Elsewhere it uses Apple's server. mockCovers.json is shared with fetch-mock-covers.ts.
 */
const PREFIX = 'mock-cover:';

const pathBySlug = new Map(covers.map((cover) => [cover.slug, cover.path]));

/** A track's artworkURL for a mock cover. */
export const mockCoverURL = (slug: string) => `${PREFIX}${slug}`;

/**
 * What `expo-image` loads for `url`. Non-`mock-cover:` URLs and unlisted slugs (stored data) pass
 * unchanged: never a path outside `mock-covers/`.
 */
export function mockCoverSource(url: string): string {
  if (!url.startsWith(PREFIX)) return url;
  const slug = url.slice(PREFIX.length);
  const coverPath = pathBySlug.get(slug);
  if (coverPath === undefined) return url;
  if (tracing) return `${Paths.bundle.uri.replace(/\/+$/, '')}/mock-covers/${slug}.jpg`;
  // The same URL as scripts/fetch-mock-covers.ts downloads.
  return `https://is1-ssl.mzstatic.com/image/thumb/${coverPath}/1000x1000bb.jpg`;
}
