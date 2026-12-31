import type { MarketFlowFinraShortVolume } from '../ui/lib/marketFlow';

const amount = (value: string | undefined) => value?.trim() ? Number(value) : NaN;

/** One day of FINRA short sale volume, kept as the file's own text (0.5 MB). A lookup reads one line of it: the parsed
 * form of the eight days a chart needs held 21 MB for one symbol (19 Dec 2026). The last line of a symbol counts. */
export class FinraShortDay {
  readonly text: string;
  constructor(text: string) { this.text = `\n${text.toUpperCase()}`; }

  get(symbol: string): MarketFlowFinraShortVolume | undefined {
    const wanted = symbol.toUpperCase();
    if (!wanted || /[|\r\n]/.test(wanted)) return undefined;
    for (let at = this.text.lastIndexOf(`|${wanted}|`); at > 0; at = this.text.lastIndexOf(`|${wanted}|`, at - 1)) {
      const start = this.text.lastIndexOf('\n', at) + 1, end = this.text.indexOf('\n', at);
      const [date, name, shortVolume, shortExemptVolume, totalVolume] = this.text.slice(start, end < 0 ? undefined : end).trimEnd().split('|');
      // The symbol is the second field; the same letters can stand in the market field.
      if (name !== wanted || !/^\d{8}$/.test(date)) continue;
      const volumes = [shortVolume, shortExemptVolume, totalVolume].map(amount);
      if (!volumes.every(Number.isFinite)) return undefined; // an unreadable line is missing, not zero
      return {
        date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, symbol: wanted,
        shortVolume: volumes[0], shortExemptVolume: volumes[1], totalVolume: volumes[2],
        source: 'FINRA CNMS daily short sale volume',
      };
    }
    return undefined;
  }
}
