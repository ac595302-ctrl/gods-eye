import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronRight, Globe, X } from 'lucide-react';
import { useCloseOnOutside } from '../../../shared/ui/closeOnOutside';

export type FeedRuleKey = 'allowedSourceIds' | 'boostedSourceIds' | 'blockedSourceIds' | 'requiredKeywords' | 'blockedKeywords';
type Choice<V extends string> = { value: V; label: string };
export type FeedSourceRow = { id: string; name: string; origin: string; find: string };

const RULE_WORDS: Record<FeedRuleKey, string> = { allowedSourceIds: 'Only', boostedSourceIds: 'More of', blockedSourceIds: 'Never', requiredKeywords: 'Only with', blockedKeywords: 'Never with' };
const SOURCE_RULES = [['allowedSourceIds', 'Only'], ['boostedSourceIds', 'More'], ['blockedSourceIds', 'Never']] as const;

/** Where the stories come from: a region and a language, and behind one more press the person's own rules for sources and
 * words. The button says what applies now ("Europe · English · 2 rules"). */
export default function FeedSourcesMenu<R extends string, L extends string>({ regions, region, onRegion, languages, language, onLanguage, rules, isRuled, onRule, readSources, onReset, onOpen, room }: {
  regions: readonly Choice<R>[]; region: R; onRegion(value: R): void;
  languages: readonly Choice<L>[]; language: L; onLanguage(value: L): void;
  rules: Record<FeedRuleKey, string[]>; isRuled(key: FeedRuleKey, id: string): boolean;
  onRule(key: FeedRuleKey, value: string, mode?: 'toggle' | 'add' | 'remove'): void;
  /** Read only when the rules are open: every source of this region and language, by name. */
  readSources(): FeedSourceRow[];
  onReset(): void; onOpen?(): void;
  /** How much height the menu may take. */
  room(): number;
}) {
  const [open, setOpen] = useState(false), [page, setPage] = useState<'all' | 'rules'>('all'), [find, setFind] = useState(''), [height, setHeight] = useState(520);
  const root = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  useEffect(() => { if (!open) { setPage('all'); setFind(''); } }, [open]);
  useEffect(() => { if (open) menu.current?.focus({ preventScroll: true }); }, [open, page]);
  const active = (Object.keys(RULE_WORDS) as FeedRuleKey[]).flatMap(key => rules[key].map(value => ({ key, value })));
  const sources = useMemo(() => open && page === 'rules' ? readSources() : [], [open, page, readSources]);
  const shown = useMemo(() => { const query = find.trim().toLowerCase(); return (query ? sources.filter(source => source.find.includes(query)) : sources).slice(0, 28); }, [sources, find]);
  const nameOf = (id: string) => sources.find(source => source.id === id)?.name || id;
  const word = (event: FormEvent<HTMLFormElement>, key: FeedRuleKey) => {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem('word') as HTMLInputElement;
    if (field.value.trim()) onRule(key, field.value, 'add');
    field.value = '';
  };
  const regionWord = regions.find(item => item.value === region)?.label || 'Global', languageWord = languages.find(item => item.value === language)?.label || '';
  const anyLanguage = language === languages[0]?.value, changed = active.length > 0 || !anyLanguage || region !== regions[0]?.value;
  const row = (label: string, on: boolean, choose: () => void) => <button key={label} type="button" role="menuitemradio" aria-checked={on} onClick={choose}><span>{label}</span>{on && <Check size={15} aria-hidden="true" />}</button>;
  return <div className="global-priority-control" ref={root}>
    <button type="button" className="feed-region-button" title={`Stories from: ${regionWord}. Language: ${languageWord}. Your rules: ${active.length}.`} aria-haspopup="menu" aria-expanded={open}
      onClick={() => { setHeight(room()); if (!open) onOpen?.(); setOpen(value => !value); }}>
      <Globe aria-hidden="true" /><span>{regionWord}{anyLanguage ? '' : ` · ${languageWord}`}{active.length ? ` · ${active.length} ${active.length === 1 ? 'rule' : 'rules'}` : ''}</span><ChevronDown aria-hidden="true" />
    </button>
    {open && page === 'all' && <div ref={menu} tabIndex={-1} className="feed-popover feed-sources-menu" role="menu" aria-label="Where stories come from" style={{ maxHeight: height }}>
      <p>Sources from</p>
      <div className="feed-menu-columns">{regions.map(item => row(item.label, item.value === region, () => onRegion(item.value)))}</div>
      <hr />
      <p>Language</p>
      <div className="feed-menu-columns">{languages.map(item => row(item.label, item.value === language, () => onLanguage(item.value)))}</div>
      <hr />
      <button type="button" role="menuitem" onClick={() => setPage('rules')}><span>Your rules for sources and words</span>{active.length > 0 && <em>{active.length}</em>}<ChevronRight size={15} aria-hidden="true" /></button>
      {changed && <button type="button" role="menuitem" onClick={() => { onReset(); setOpen(false); }}><span>Back to the usual sources</span></button>}
    </div>}
    {open && page === 'rules' && <div ref={menu} tabIndex={-1} className="feed-popover feed-rules" role="dialog" aria-label="Your rules for sources and words" style={{ maxHeight: height }}>
      <button type="button" className="feed-more-back" onClick={() => setPage('all')}><ArrowLeft size={16} aria-hidden="true" /><span>Your rules</span></button>
      {active.length > 0 && <ul className="feed-rules-active">{active.map(({ key, value }) => <li key={`${key}-${value}`}><span>{RULE_WORDS[key]} <b>{key.endsWith('Ids') ? nameOf(value) : value}</b></span><button type="button" aria-label={`Remove the rule: ${RULE_WORDS[key]} ${value}`} onClick={() => onRule(key, value, 'remove')}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
      <form onSubmit={event => word(event, 'requiredKeywords')}><input name="word" aria-label="Show only stories with a word" placeholder="Only stories with this word" /><button type="submit">Add</button></form>
      <form onSubmit={event => word(event, 'blockedKeywords')}><input name="word" aria-label="Hide stories with a word" placeholder="Never stories with this word" /><button type="submit">Add</button></form>
      <form onSubmit={event => event.preventDefault()}><input value={find} onChange={event => setFind(event.target.value)} aria-label="Find a source" placeholder="Find a source" /></form>
      <ul className="feed-rules-sources">{shown.map(source => <li key={source.id}>
        <span><b>{source.name}</b><small>{source.origin}</small></span>
        <div role="group" aria-label={`Rule for ${source.name}`}>{SOURCE_RULES.map(([key, label]) => <button key={key} type="button" aria-pressed={isRuled(key, source.id)} onClick={() => onRule(key, source.id)}>{label}</button>)}</div>
      </li>)}</ul>
      {!shown.length && <p>No source has this name.</p>}
    </div>}
  </div>;
}
