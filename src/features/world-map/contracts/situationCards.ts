import { z } from 'zod';

/** References on a saved scene contain no streams, personal posts, text, images or credentials.
 * Public items are read again under the current Memory policy when the situation becomes active. */
export const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
const sourcePattern = /^(?:news_article_[a-f0-9]{24}|radio:radio-browser:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|video:(?:youtube|x|reddit):[a-zA-Z\d_-]{1,80}|social:x:\d{1,24}|social:bluesky:at:\/\/did:[a-z]+:[a-zA-Z0-9._:%-]{1,160}\/app\.bsky\.feed\.post\/[a-zA-Z0-9._~-]{1,80})$/;
export const isCardSource = (id: string) => id.length <= 320 && sourcePattern.test(id);
export const sourceKind = (id: string) => id.startsWith('news_article_') ? 'story'
  : id.startsWith('radio:') ? 'radio' : id.startsWith('video:') ? 'watch' : 'social';
export const widgetLabels = { story: 'Story', radio: 'Radio', watch: 'Watch', social: 'Social' } as const;

const card = z.object({
  layer: z.string().min(1).max(96).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/).optional(),
  source: z.string().max(320).refine(isCardSource).optional(),
  at: z.enum(CORNERS),
}).strict().refine(item => !!item.layer !== !!item.source, 'A card needs exactly one source or layer.');
export const cardKey = (pin: z.infer<typeof card>) => pin.source ?? pin.layer!;
export const situationCardsSchema = z.array(card).max(CORNERS.length).refine(cards =>
  new Set(cards.map(cardKey)).size === cards.length && new Set(cards.map(c => c.at)).size === cards.length,
  'Give each card its own corner.');
export type SituationCardPin = z.infer<typeof card>;
