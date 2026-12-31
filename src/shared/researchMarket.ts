import {z} from 'zod';
import {sportsDeskContext} from '../features/global-feed/contracts/researchSports';
export const researchMarketSymbol=z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-^=]{1,24}$/);
export const researchDeskSchema=z.union([z.object({desk:z.literal('stock'),symbol:researchMarketSymbol,watchlist:z.array(researchMarketSymbol).max(8),positionScope:z.enum(["holding","portfolio"]).optional(),portfolioKey:z.string().regex(/^[a-f0-9]{16}$/).optional(),drawingKey:z.string().regex(/^[a-f0-9]{16}$/).optional()}).strict(),sportsDeskContext]);
export type ResearchDeskContext=z.infer<typeof researchDeskSchema>;
