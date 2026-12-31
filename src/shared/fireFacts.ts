/** What a satellite fire detection says, in words. The source gives a confidence, a power and a time, and no threat level. */
export interface FireDetection { confidence?: string | number | null; frp?: string | number | null; acqDate?: string | null; acqTime?: string | number | null; source?: string | null; instrument?: string | null }
/** The source's confidence in words: h, n and l from one instrument, a percentage from the other; empty when it gives none. */
export function fireConfidence(value: unknown): string {
  const raw = String(value ?? '').trim();
  return LEVELS[raw.toLowerCase()] || (/^\d+(\.\d+)?$/.test(raw) ? `${raw}%` : '');
}
const LEVELS: Record<string, string> = { h: 'High', high: 'High', n: 'Nominal', nominal: 'Nominal', l: 'Low', low: 'Low' };

export function fireFacts(fire: FireDetection): { summary: string; spots: string[] } {
  const level = fireConfidence(fire.confidence);
  const power = fire.frp === null || fire.frp === undefined || fire.frp === '' ? NaN : Number(fire.frp);
  const time = /^\d{1,4}$/.test(String(fire.acqTime ?? '')) ? String(fire.acqTime).padStart(4, '0').replace(/^(\d\d)(\d\d)$/, '$1:$2') : String(fire.acqTime ?? '');
  const seen = [fire.acqDate, time && `${time} UTC`].filter(Boolean).join(' ');
  return {
    summary: ['A satellite measured heat here that can be a fire.', seen && `Seen ${seen}.`, Number.isFinite(power) && `Fire radiative power: ${power.toLocaleString('en-US')} MW.`].filter(Boolean).join(' '),
    spots: ['NASA FIRMS', fire.source || fire.instrument || '', level && `${level} confidence`].filter(Boolean),
  };
}
