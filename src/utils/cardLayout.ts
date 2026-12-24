// Sizes the card stack (#149). Phones fill the space; on iPad a wide box would crop square art to a
// strip.

/** The widest the card gets, so it stays a card on a 13" iPad. */
export const MAX_CARD_WIDTH = 600;
/** The tallest the card gets relative to its width: a phone's proportions. */
export const MAX_CARD_ASPECT = 1.3;
/** A programmatic decision's fly-off distance on a phone. */
export const MIN_FLY_OFF = 500;
/**
 * Widest phone card area (440pt less gutters). Up to this the card fills exactly, iPhone SE
 * included.
 */
export const PHONE_MAX_AREA_WIDTH = 440;

/**
 * Card size in `width` x `height`. Phones fill. iPad cards are no wider than the area, its height or
 * MAX_CARD_WIDTH; no taller than the area or MAX_CARD_ASPECT × width.
 */
export function cardSize(width: number, height: number): { width: number; height: number } {
  if (width <= PHONE_MAX_AREA_WIDTH) {
    return { width: Math.max(0, width), height: Math.max(0, height) };
  }
  const cardWidth = Math.max(0, Math.min(width, height, MAX_CARD_WIDTH));
  const cardHeight = Math.max(0, Math.min(height, cardWidth * MAX_CARD_ASPECT));
  return { width: cardWidth, height: cardHeight };
}

/** How far a button sends the card: off a `windowWidth` window, never less than on phones. */
export function flyOffDistance(windowWidth: number): number {
  return Math.max(MIN_FLY_OFF, windowWidth);
}

/** How far (points) a dragged card must go for letting go to decide. */
export const DRAG_THRESHOLD = 80;
/** A flick at least this fast (points per second) decides short of that… */
export const FLING_VELOCITY = 800;
/** …once the card has moved this far, so a tap's jitter never does. */
export const FLING_MIN_DISTANCE = 30;

/**
 * Dragged-card outcome: Keep right, Remove left, past DRAG_THRESHOLD or a flick; else spring back.
 * UI thread.
 */
export function swipeDecision(translationX: number, velocityX: number): 'keep' | 'remove' | null {
  'worklet';
  if (translationX > DRAG_THRESHOLD || (translationX > FLING_MIN_DISTANCE && velocityX > FLING_VELOCITY)) {
    return 'keep';
  }
  if (translationX < -DRAG_THRESHOLD || (translationX < -FLING_MIN_DISTANCE && velocityX < -FLING_VELOCITY)) {
    return 'remove';
  }
  return null;
}
