/** Holdings from a brokerage CSV export (24 Nov 2026). Columns are read by their names, never by position: a symbol
 * (Symbol, Ticker), a quantity (Quantity, Qty, Shares, Units) and, when present, a per-share cost (Average Cost, Cost
 * per Share, Unit Cost, Price Paid) or a total cost (Cost Basis Total, Total Cost, Cost Basis) divided by the quantity.
 * Rows that are not a long position in a market symbol (cash, totals, short or blank quantities) are listed as skipped
 * with the reason; nothing is guessed. Lots of one symbol are combined at their weighted cost. */
export type Holding = { symbol: string; quantity: number; costBasis?: number };
export type HoldingsImport = { holdings: Holding[]; skipped: Array<{ line: number; text: string; reason: string }>; columns: { symbol: string; quantity: string; cost?: string } };

const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
export const MAX_HOLDINGS = 400;

/** One CSV line into fields: commas, quoted fields and doubled quotes. */
function fields(line: string) {
  const out: string[] = []; let current = '', quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) { if (char === '"' && line[index + 1] === '"') { current += '"'; index += 1; } else if (char === '"') quoted = false; else current += char; }
    else if (char === '"') quoted = true;
    else if (char === ',') { out.push(current.trim()); current = ''; }
    else current += char;
  }
  out.push(current.trim());
  return out;
}
/** "$1,234.50" → 1234.5; "(12.00)" → −12; "--" or "n/a" → NaN. */
export function csvNumber(text: string) {
  const value = text.trim(), wrapped = value.startsWith('(') && value.endsWith(')');
  const signed = (wrapped ? value.slice(1, -1) : value).trim();
  const match = /^(?:(-)\$?|\$(-)?)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.exec(signed);
  if (!match || (wrapped && (match[1] || match[2]))) return Number.NaN;
  const amount = Number(match[3].replace(/,/g, ''));
  if (!Number.isFinite(amount)) return Number.NaN;
  return wrapped || match[1] || match[2] ? -amount : amount;
}
const find = (headers: string[], pattern: RegExp) => headers.findIndex((header) => pattern.test(header.toLowerCase()));

export function parseHoldingsCsv(text: string): HoldingsImport | { error: string } {
  if (text.length > 1_000_000) return { error: 'The file is larger than 1 MB; export only the positions.' };
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  // The header is the first line that names a symbol and a quantity column (exports often start with account lines).
  const headerIndex = lines.findIndex((line) => { const names = fields(line); return find(names, /^(symbol|ticker)$/) >= 0 && find(names, /^(quantity|qty|shares|units)$/) >= 0; });
  if (headerIndex < 0) return { error: 'No header row names a Symbol (or Ticker) column and a Quantity (or Shares) column.' };
  const headers = fields(lines[headerIndex]);
  const symbolAt = find(headers, /^(symbol|ticker)$/), quantityAt = find(headers, /^(quantity|qty|shares|units)$/);
  const unitCostAt = find(headers, /^(average cost|avg cost|average cost basis|cost per share|unit cost|price paid)$/);
  const totalCostAt = unitCostAt >= 0 ? -1 : find(headers, /^(cost basis total|total cost|cost basis)$/);
  const lots = new Map<string, { quantity: number; cost: number; costed: number }>(), skipped: HoldingsImport['skipped'] = [];
  lines.slice(headerIndex + 1).forEach((line, offset) => {
    if (!line.trim()) return;
    const row = fields(line), number = headerIndex + offset + 2, symbol = (row[symbolAt] || '').toUpperCase().replace(/\*+$/, '');
    if (row.length > headers.length || (line.match(/"/g)?.length || 0) % 2)
      return skipped.push({ line: number, text: line.slice(0, 80), reason: 'Check the number of columns and the quotation marks.' });
    const quantity = csvNumber(row[quantityAt] || '');
    if (!SYMBOL.test(symbol)) return skipped.push({ line: number, text: line.slice(0, 80), reason: 'Not a market symbol (cash, a total or a note).' });
    if (!(quantity > 0)) return skipped.push({ line: number, text: line.slice(0, 80), reason: quantity < 0 ? 'A short position; only long holdings are read.' : 'No quantity.' });
    const unit = unitCostAt >= 0 ? csvNumber(row[unitCostAt] || '') : totalCostAt >= 0 ? csvNumber(row[totalCostAt] || '') / quantity : Number.NaN;
    const lot = lots.get(symbol) || { quantity: 0, cost: 0, costed: 0 };
    lot.quantity += quantity;
    if (unit > 0) { lot.cost += unit * quantity; lot.costed += quantity; }
    lots.set(symbol, lot);
  });
  if (!lots.size) return { error: 'No valid long positions were found. Check the symbol and quantity columns. Your holdings are unchanged.' };
  if (lots.size > MAX_HOLDINGS) return { error: `This file has ${lots.size} different symbols. Choose up to ${MAX_HOLDINGS} before importing. Your holdings are unchanged.` };
  const holdings = [...lots.entries()].map(([symbol, lot]) => ({ symbol, quantity: lot.quantity,
    ...(lot.costed === lot.quantity && lot.cost > 0 ? { costBasis: lot.cost / lot.quantity } : {}) }));
  if (!validHoldings(holdings)) return { error: 'Check the share and cost totals. Your holdings are unchanged.' };
  return { holdings, skipped, columns: { symbol: headers[symbolAt], quantity: headers[quantityAt], ...(unitCostAt >= 0 ? { cost: headers[unitCostAt] } : totalCostAt >= 0 ? { cost: `${headers[totalCostAt]} ÷ quantity` } : {}) } };
}

/** Holdings as Memory stores them: exact, bounded shapes only. */
export function validHoldings(value: unknown): Holding[] | null {
  return Array.isArray(value) && value.length <= MAX_HOLDINGS && new Set(value.map(item=>item?.symbol)).size===value.length && value.every((item) => item && typeof item === 'object' && typeof item.symbol==='string' && SYMBOL.test(item.symbol)
    && Number.isFinite(item.quantity) && item.quantity > 0 && (item.costBasis === undefined || (Number.isFinite(item.costBasis) && item.costBasis > 0))) ? value as Holding[] : null;
}
