import type { LucideIcon } from 'lucide-react';
import { CandlestickChart, Database, Filter, HelpCircle, ListOrdered, Sparkles, TrendingUp, Users } from 'lucide-react';
import { IconAlerts, IconApps, IconFeed, IconFiles, IconGlobe, IconReport, IconWorld } from '../../../shared/ui/appIcons';
import type { StepKindId } from '../runtime/flowClient';

/** Each step has the icon of the feature that it reads or fills, so a person sees where a result comes from and goes to. */
export const STEP_ICONS: Record<StepKindId, LucideIcon> = {
  'find-news': IconFeed, 'check-stocks': TrendingUp, 'unusual-trading': CandlestickChart, 'read-apps': IconApps, 'read-memory': Database, 'read-page': IconGlobe,
  research: HelpCircle, 'ask-model': Sparkles, 'people-places': Users, timeline: ListOrdered, 'keep-only': Filter,
  report: IconReport, 'save-memory': Database, 'save-file': IconFiles, 'show-map': IconWorld, 'tell-me': IconAlerts,
};
