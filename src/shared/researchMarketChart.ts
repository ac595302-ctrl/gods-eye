import {z} from 'zod';
/** Market chart block for research answers and reports (news program pass 4). The model names only the instrument and
 * a range; the app draws the chart from its own market data (the Stock Desk chart and /api/chart). The block never
 * carries prices, dates or values, so a model cannot put invented figures into a chart. */
export const MARKET_CHART_RANGES=['1M','6M','YTD','1Y','5Y'] as const;
export type MarketChartRange=typeof MARKET_CHART_RANGES[number];
export const researchMarketChartSchema=z.object({
 version:z.literal(1),
 symbol:z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9.^=-]{0,19}$/,'Use a listed ticker symbol.').transform(value=>value.toUpperCase()),
 range:z.enum(MARKET_CHART_RANGES).default('6M'),
 note:z.string().trim().max(400).optional(),
}).strict();
export type ResearchMarketChart=z.infer<typeof researchMarketChartSchema>;
/** Throws one short, readable reason (never the validator's full issue list), because the reader sees it. */
export function parseResearchMarketChart(code:string):ResearchMarketChart{
 if(code.length>2000)throw Error('The market chart block is too long.');
 let value:unknown;try{value=JSON.parse(code);}catch{throw Error('The market chart block is not valid JSON.');}
 const parsed=researchMarketChartSchema.safeParse(value);
 if(!parsed.success){const issue=parsed.error.issues[0];throw Error(issue?.path.length?`${issue.path.join('.')}: ${issue.message}`:issue?.message||'Invalid market chart block.');}
 return parsed.data;
}
export const MARKET_CHART_CONTRACT='MARKET CHART: when the answer is about a listed market instrument and its price history matters, you may include one fenced godseye-market JSON object such as {"version":1,"symbol":"AAPL","range":"6M"} (range is 1M, 6M, YTD, 1Y or 5Y; optional short note). The block offers a current chart on request. It carries no saved prices and cannot establish values or dates for the answer. Never write prices, dates or values into the block, and do not add one for a private company, an unlisted asset or a symbol you are unsure of.';
