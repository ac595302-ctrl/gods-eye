/** One way to write money, shares and shares of a whole in the Portfolio. */
export const money = (value: number, digits = 2) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const signedMoney = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${money(value, digits)}`;
export const percent = (value: number, digits = 2) => `${(value * 100).toFixed(digits)}%`;
export const shares = (value: number) => `${value.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${value === 1 ? 'share' : 'shares'}`;
export const tone = (value: number | undefined) => value === undefined ? undefined : value > 0 ? 'up' as const : value < 0 ? 'down' as const : undefined;
/** "AAPL, MSFT and TSLA" */
export const names = (list: string[]) => list.length < 2 ? list[0] || '' : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
