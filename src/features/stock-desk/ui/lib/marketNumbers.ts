/** One way to write a price and a move anywhere on the desk: thousands separated, and enough digits that a sub-dollar
 * asset's move is never rounded away to zero. */
const digits = (reference: number) => { const size = Math.abs(reference); return size >= 1 || size === 0 ? 2 : Math.min(8, Math.max(4, Math.ceil(-Math.log10(size)) + 3)); };
export const priceText = (value: number, reference = value) => value.toLocaleString(undefined, { minimumFractionDigits: digits(reference), maximumFractionDigits: digits(reference) });
/** A signed move in the same digits as the price it belongs to. */
export const moveText = (move: number, price: number) => `${move > 0 ? '+' : ''}${priceText(move, price)}`;
/** A provider's accounting parentheses, "($0.38)", read as the loss they mean. */
export const signedMoney = (value: string) => {
  const cents = (amount: string) => /^-?\d+\.\d{3,}$/.test(amount) ? Number(amount).toFixed(2) : amount;
  const loss = /^\(\s*\$?\s*([\d.,]+)\s*\)$/.exec(value.trim()), plain = /^(\$?)(-?\d+\.\d{3,})$/.exec(value.trim());
  return loss ? `-$${cents(loss[1])}` : plain ? `${plain[1]}${cents(plain[2])}` : value;
};
/** Offer prices on the US IPO calendar are dollars; the provider sends bare numbers. */
export const offerPrice = (value: string) => value.trim().replace(/(^|[-–]\s*)(\d[\d.,]*)/g, (_, lead: string, amount: string) => `${lead.replace(/[-–]\s*/, '–')}$${amount}`);
/** One stage, said once: "Priced", or "Filed, expected pricing date". */
export const ipoStage = (status?: string, basis?: string) => {
  const stage = (status || "").trim(), dated = (basis || "").trim();
  const text = !stage ? dated || "Stage not supplied" : !dated || dated.toLowerCase() === stage.toLowerCase() ? stage : `${stage}, ${dated}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
};
