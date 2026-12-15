import { clampMascotRatio } from '../shared/effects.ts';

export const MASCOT_RESET_EVENT = 'aether:mascot-reset-position';
const positionKey = 'agy-aether:mascot-pos';

export type MascotPositions = [number | null, number | null];

export function readMascotPositions(doc: Document): MascotPositions {
  try {
    const value: unknown = JSON.parse(doc.defaultView?.localStorage.getItem(positionKey) ?? 'null');
    if (Array.isArray(value)) {
      const parse = (ratio: unknown) =>
        typeof ratio === 'number' && Number.isFinite(ratio) ? clampMascotRatio(ratio) : null;
      return [parse(value[0]), parse(value[1])];
    }
  } catch {
    // Storage may be disabled or contain an older, invalid value.
  }
  return [null, null];
}

export function saveMascotPositions(doc: Document, positions: MascotPositions) {
  try {
    doc.defaultView?.localStorage.setItem(positionKey, JSON.stringify(positions));
  } catch {
    // The mounted stage can still use the in-memory positions.
  }
}

export function clearMascotPositions(doc: Document) {
  try {
    doc.defaultView?.localStorage.removeItem(positionKey);
  } catch {
    // Reset the visible positions even when storage is unavailable.
  }
}

export function resetMascotPositions(doc: Document) {
  clearMascotPositions(doc);
  (doc.defaultView ?? doc).dispatchEvent(new Event(MASCOT_RESET_EVENT));
}
