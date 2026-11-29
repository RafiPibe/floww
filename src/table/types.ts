// Shared props for the table parts.
import type { CardId } from '../../supabase/functions/_shared/rules/types.ts';

/** Where a zoomed card was opened from: a card in my hand can be played from the zoom. */
export type ZoomFrom = 'hand' | 'table';

/** Opens a card large. */
export type OpenZoom = (id: CardId, from: ZoomFrom) => void;
