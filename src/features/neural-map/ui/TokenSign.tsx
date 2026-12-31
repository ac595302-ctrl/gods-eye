import type { MemoryRecordType } from '../../../shared/memoryRecordPresentation';
import { TOKEN_SIGNS } from './tokenSigns';
/** The map's token for a record type, small enough for a legend. */
export function TokenSign({ type, color, size = 15 }: { type: MemoryRecordType; color: string; size?: number }) {
  return <svg className="neural-token-sign" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.500" fill={color} fillOpacity=".16" stroke={color} strokeWidth="2.200"/><g transform="translate(7 7) scale(.75)" fill="none" stroke={color} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round"><path d={TOKEN_SIGNS[type]}/></g></svg>;
}
