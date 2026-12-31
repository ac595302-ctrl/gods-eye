import { useState } from 'react';
import { Building2, CalendarDays, CandlestickChart, FileSearch, FileText, Hash, Image, MapPin, MessageSquareText, Newspaper, ScrollText, StickyNote, Trash2, User } from 'lucide-react';
import type { KeptInvestigationItem } from '../../../shared/investigationRecord';
import { MEMORY_RECORD_TYPES, type MemoryRecordType } from '../../../shared/memoryRecordPresentation';

const TYPE_ICONS: Partial<Record<string, typeof User>> = { person: User, organization: Building2, place: MapPin, event: CalendarDays, topic: Hash, source: Newspaper, note: StickyNote, report: ScrollText, instrument: CandlestickChart };
const KIND_ICONS = { record: FileText, story: Newspaper, chat: MessageSquareText, picture: Image, market: CandlestickChart, source: FileSearch, place: MapPin };
export function itemIcon({ item }: KeptInvestigationItem) { return (item.kind === 'record' && TYPE_ICONS[item.recordType || '']) || KIND_ICONS[item.kind]; }
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
/** A publication date as the publisher gave it: a date without a time is that calendar day, never the day before. */
function published(value: string) {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value.trim()), at = Date.parse(dateOnly ? value.trim() + 'T12:00:00Z' : value);
  if (!Number.isFinite(at)) return '';
  const date = new Date(at), year = date.getFullYear() !== new Date().getFullYear();
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), ...(dateOnly ? { timeZone: 'UTC' } : {}) });
}
export function itemDetail({ item }: KeptInvestigationItem) {
  if (item.subtitle) return item.subtitle;
  switch (item.kind) {
    case 'story': return [host(item.url), item.publishedAt ? published(item.publishedAt) : ''].filter(Boolean).join(' · ');
    case 'chat': return 'Intel Search';
    case 'picture': return 'Lens';
    case 'market': return item.symbol;
    case 'place': return `${item.lat.toFixed(3)}, ${item.lng.toFixed(3)}`;
    case 'record': return MEMORY_RECORD_TYPES[(item.recordType || 'other') as MemoryRecordType]?.label || 'Memory record';
    case 'source': return item.context.kind === 'market' ? 'Market window' : 'Analytics';
  }
}
/** One collected thing: open it, read or write why it is here, take it out. */
export default function InvestigationItemRow({ kept, onOpen, onRemove, onNote, busy }: { kept: KeptInvestigationItem; onOpen(): void; onRemove(): void; onNote(note: string): void; busy?: boolean }) {
  const Icon = itemIcon(kept), [failed, setFailed] = useState(false), [writing, setWriting] = useState(false), [note, setNote] = useState(kept.item.note || '');
  const unavailable = kept.state === 'unavailable';
  return <li className="inv-item" data-unavailable={unavailable || undefined}>
    <div className="inv-item-row">
      <button type="button" className="inv-item-open" onClick={onOpen}>
        <span className="inv-item-mark">{kept.item.thumb && !failed ? <img src={kept.item.thumb} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/> : <Icon size={15} aria-hidden="true"/>}</span>
        <span className="inv-item-text"><strong>{kept.item.title}</strong><small>{unavailable ? 'No longer available under its source’s rules' : itemDetail(kept)}</small></span>
      </button>
      <button type="button" className="inv-icon" aria-label={`Note for ${kept.item.title}`} title={kept.item.note ? 'Edit note' : 'Add a note'} aria-expanded={writing} data-on={Boolean(kept.item.note)} onClick={() => { setNote(kept.item.note || ''); setWriting(value => !value); }}><StickyNote size={14}/></button>
      <button type="button" className="inv-icon" data-tone="danger" aria-label={`Remove ${kept.item.title}`} title="Remove from this investigation" disabled={busy} onClick={onRemove}><Trash2 size={14}/></button>
    </div>
    {!writing && kept.item.note && <p className="inv-item-note">{kept.item.note}</p>}
    {writing && <form className="inv-item-write" onSubmit={event => { event.preventDefault(); onNote(note.trim()); setWriting(false); }}><textarea autoFocus aria-label={`Why ${kept.item.title} is here`} rows={2} maxLength={2000} value={note} placeholder="Why it is here" onChange={event => setNote(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setWriting(false); } if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}/><button type="submit" className="ge-btn ge-btn-small">Save note</button></form>}
  </li>;
}
