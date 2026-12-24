/**
 * Whether a launch argument is on: iOS gives `-Name true`/YES/1 as string or boolean. Maestro's
 * unquoted booleans aren't readable, so flows quote "true".
 */
export function launchFlagOn(value: unknown): boolean {
  return value === true || value === 1 || (typeof value === 'string' && /^(true|yes|1)$/i.test(value));
}
