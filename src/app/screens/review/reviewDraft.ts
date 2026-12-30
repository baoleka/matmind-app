/**
 * The review card on show, as far as you got with it (SPEC §7 Review): turned
 * over or not, what you said, what the AI made of it. Its own links ("See on
 * the map", "Open the technique") leave Review, and coming back asked it again
 * with the recall gone, and the AI's check, already paid for. One card, in
 * memory: given back to that same card, not graded since, for half an hour
 * after it was left; its grade lets go of it, and so does the next card.
 */
import type { CardEntry } from '../../db/repo';
import type { AiState } from './ReviewCard';

export interface OpenCard {
  revealed: boolean;
  text: string;
  ai: AiState;
}

/** Past that, asking again is worth more than the answer still in view. */
export const OPEN_CARD_MS = 30 * 60_000;

const ASKED: OpenCard = { revealed: false, text: '', ai: { status: 'idle' } };

let slot: { key: string; card: OpenCard; at: number } | null = null;

/** A card graded since, here or on the other device, is due at another time: it is asked again. */
const keyOf = (card: CardEntry): string =>
  `${card.technique.id} ${card.srs?.next_review ?? 'never asked'}`;

/** How `card` opens: as it was left, or on its question. */
export function openCard(card: CardEntry, now = Date.now()): OpenCard {
  if (slot === null || slot.key !== keyOf(card) || now - slot.at > OPEN_CARD_MS) return ASKED;
  return slot.card;
}

/** The card on show is this far; the one before it is let go. */
export function keepOpenCard(card: CardEntry, open: OpenCard, now = Date.now()): void {
  // A check still running stops with the screen: only its question is left.
  const ai: AiState = open.ai.status === 'loading' ? ASKED.ai : open.ai;
  slot = { key: keyOf(card), card: { ...open, ai }, at: now };
}

/** Left: its half hour starts here, however long it was on show. */
export function leaveOpenCard(card: CardEntry, now = Date.now()): void {
  if (slot?.key === keyOf(card)) slot.at = now;
}

/** Graded. */
export function forgetOpenCard(): void {
  slot = null;
}
