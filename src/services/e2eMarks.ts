// E2E only: named moments flows or the audit wait for, not clocks (jbhirsh/ci#58). E2eMarker shows
// them in E2E builds. Plain functions, so services and state can mark.

const marked = new Set<string>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** Marks `name` as reached. */
export function mark(name: string): void {
  if (marked.has(name)) return;
  marked.add(name);
  changed();
}

/** Unmarks `name`, for a moment that can come round again. */
export function unmark(name: string): void {
  if (marked.delete(name)) changed();
}

/** Whether `name` has been reached. */
export function isMarked(name: string): boolean {
  return marked.has(name);
}

/** Calls `listener` whenever a mark changes; returns the unsubscribe. */
export function subscribeMarks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
