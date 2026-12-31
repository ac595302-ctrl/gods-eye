import {openAlerts} from '../../../alerts/runtime/alertSignals';
import {DEFAULT_LEAGUES,MORE_LEAGUES,MAX_LEAGUES,LEAGUES_KEY,readAddedLeagues} from '../../shared/sportsLeagueCatalog';
import {SportsGraphButton} from './SportsGraphButton';
import { calendarDay, scheduleWindow, sportsNumber, sportsInstant, uniqueSportsStats } from '../../contracts/sportsObservations';
import React, { useState, useEffect, useRef } from 'react';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import {useSportsResource,useSportsVisible,sportsResourceKey,sportsSnapshotSummary} from '../../runtime/sports/useSportsResource';
import {teamsNamed} from '../../runtime/sports/sportsHeadlines';
import {selectedSportsContext,type SportsDeskContext} from '../../contracts/researchSports';
import {sportsProbabilityPresentation,sportsStartingStatus} from '../../runtime/sports/matchPresentation';
import './sportsDialogs.css';
import SportsHeadlines from './SportsHeadlines';
import { localDateTime, SportsScoreboard, SportsStandings, sportKind, MatchHero, RaceDetail, leagueKind } from './SportsScoreboard';
import './sportsScoreboard.css';
import { tryImageFallback } from '../../../../utils/imageFallback';
import { Activity, RefreshCw, Newspaper, List, Grid, ArrowRight, Clock, Flame, X, BarChart2, Users, Plus, Search, CalendarDays, User, Target, Database, Sparkles } from 'lucide-react';
import {
    fetchSportsAthleteDetails,
    fetchSportsScores,fetchSportsNewsResource,fetchSportsDirectory,fetchSportsTable,sportsLeagueToken,sportsLeagueEndpoint,
    fetchSportsMatchDetails,
    fetchSportsTeamDetails,
    type Match,
    type SportsAthleteProfile,
    type SportsNewsItem,
    type SportsScoringEvent,
    type SportsTeamDetail,
    type SportsTeamProfile,
    type Standing
} from '../../runtime/sports/sportsApi';
import { useAppStore } from '../../../../store/useAppStore';
import { useForYouStore } from '../../../../store/useForYouStore';
import { useNewsStore } from '../../../../store/useNewsStore';
import { normalizeSportsFeedArticles } from '../../runtime/for-you/forYouFeed';
import { startIntelBackgroundInvestigation, type IntelBackgroundJobStatusUpdate } from '../../../intel-search/runtime/execution/intelSearchBridge';
import { IntelBridgeStatus, triggerIntelBridgeHaptic } from '../../../stock-desk/ui/components/IntelBridgeStatus';

const PLACE_KEY = 'gods-eye:sports-place:v1';
const EMPTY_MATCHES:Match[]=[],EMPTY_TEAMS:SportsTeamProfile[]=[],EMPTY_STANDINGS:Standing[]=[];
const EMPTY_NEWS={news:[] as SportsNewsItem[],headlines:[] as SportsNewsItem[],videos:[] as SportsNewsItem[]};
type SportsView = 'hub' | 'matches' | 'standings' | 'teams';
const readPlace = (): { league?: string; view?: SportsView } => { try { const value = JSON.parse(sessionStorage.getItem(PLACE_KEY) || '{}'); return { league: typeof value.league === 'string' ? value.league : undefined, view: ['hub', 'matches', 'standings', 'teams'].includes(value.view) ? value.view : undefined }; } catch { return {}; } };
const SPORTS_FOR_YOU_KEYWORDS = ['injury', 'trade', 'transfer', 'playoffs', 'odds', 'draft', 'contract', 'highlights'];

const sportsTextBlob = (article: Partial<SportsNewsItem> | any) =>
    [article?.title, article?.headline, article?.summary, article?.description, article?.source, article?.category, article?.leagueId, article?.tacticalContext]
        .map((value) => String(value || '').toLowerCase())
        .join(' ');

const scoreSportsArticle = (
    article: Partial<SportsNewsItem> | any,
    forYouKeywords: string[] = [],
    leagueIds: string[] = [],
    activeLeagueId = ''
) => {
    const text = sportsTextBlob(article);
    let score = 2;
    forYouKeywords.forEach((keyword) => {
        if (text.includes(keyword.toLowerCase())) score += 18;
    });
    const leagueText = `${article?.leagueId || ''} ${article?.category || ''}`.toUpperCase();
    leagueIds.forEach((leagueId) => {
        if (leagueText.includes(leagueId.toUpperCase()) || text.includes(leagueId.toLowerCase())) score += 20;
    });
    if (activeLeagueId && activeLeagueId !== 'HOME' && leagueText.includes(activeLeagueId.toUpperCase())) score += 24;
    if (sportsArticleImage(article)) score += 5;
    const timestamp = Date.parse(article?.publishedAt || article?.published || article?.pubDate || '');
    if (Number.isFinite(timestamp)) score += Math.max(0, 10 - Math.floor((Date.now() - timestamp) / 86_400_000));
    return score;
};

const getInitials = (name: string) =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map(part => part[0]?.toUpperCase())
        .join('') || 'GE';

const TeamBadge = ({ src, name, size = 'md' }: { src?: string; name: string; size?: 'md' | 'lg' }) => {
    const sizeClass = size === 'lg' ? 'w-16 h-16' : 'w-14 h-14';
    if (src) {
        return <img src={src} alt={name} loading="lazy" decoding="async" fetchPriority="low" className={`${sizeClass} object-contain drop-shadow-lg`} onError={(e) => (e.currentTarget.style.display = 'none')} />;
    }
    // No boxed initials in place of a missing logo: the team's name stands beside it; the slot keeps alignment.
    return <div className={sizeClass} aria-hidden="true" />;
};

const stripSportsHtml = (value: unknown) =>
    String(value || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

const sportsArticleUrl = (article: any) =>
    article?.url ||
    article?.link ||
    article?.links?.web?.href ||
    article?.links?.mobile?.href ||
    '';

const sportsArticleApiUrl = (article: any) =>
    article?.apiUrl ||
    article?.links?.api?.self?.href ||
    article?.links?.self?.href ||
    '';

const sportsArticleImage = (article: any) =>
    article?.imageUrl ||
    article?.image ||
    article?.images?.[0]?.url ||
    article?.images?.[0]?.href ||
    '';

const sportsArticleTitle = (article: any) =>
    article?.title || article?.headline || article?.shortHeadline || 'Sports Article';

const sportsArticleSource = (article: any) =>
    article?.source || article?.byline || article?.provider || 'Sports Wire';

const buildSportsReaderArticle = (article: any) => {
    const summary = stripSportsHtml(article?.summary || article?.description || article?.shortDescription || article?.story || article?.tacticalContext || '');
    return {
        id: String(article?.id || sportsArticleUrl(article) || sportsArticleTitle(article)),
        link: sportsArticleUrl(article),
        title: sportsArticleTitle(article),
        description: summary,
        summary,
        contentSnippet: summary,
        source: sportsArticleSource(article),
        pubDate: article?.publishedAt || article?.published || article?.lastModified || article?.originalPublishDate || '',
        image: sportsArticleImage(article),
        sourceType: 'sports',
        category: article?.category || article?.sport || article?.league || article?.leagueId || 'sports',
        leagueId: article?.leagueId || article?.league || article?.sport || '',
        apiUrl: sportsArticleApiUrl(article),
        provider: 'sports-command',
    };
};

const openSportsArticleInReader = (openWindow: ReturnType<typeof useAppStore.getState>['openWindow'], article: any) => {
    const payload = buildSportsReaderArticle(article);
    if (!payload.link) return;
    openWindow('reader', 'SECURE READER PROTOCOL', payload, { width: 1000, height: 700 });
};

const groupStatsByCategory = (stats: AthleteStat[] = []) =>
    uniqueSportsStats(stats).reduce<Record<string, AthleteStat[]>>((groups, stat) => {
        (groups[stat.category || 'Stats'] ??= []).push(stat);
        return groups;
    }, Object.create(null));

type AthleteStat = NonNullable<SportsAthleteProfile['stats']>[number];
type AthleteSportKind = 'basketball' | 'football' | 'baseball' | 'hockey' | 'soccer' | 'racing' | 'general';

const normalizeToken = (value: string) => value.toLowerCase().replace(/[^a-z0-9%/+.-]/g, '');

export const tidyStats = uniqueSportsStats;

const getSportKind = (league: { id: string; label: string; espn: string }): AthleteSportKind => {
    const source = `${league.id} ${league.label} ${league.espn}`.toLowerCase();
    if (source.includes('basketball') || source.includes('nba') || source.includes('wnba')) return 'basketball';
    if (source.includes('football') || source.includes('nfl') || source.includes('cfb') || source.includes('college-football')) return 'football';
    if (source.includes('baseball') || source.includes('mlb')) return 'baseball';
    if (source.includes('hockey') || source.includes('nhl')) return 'hockey';
    if (source.includes('soccer') || source.includes('premier') || source.includes('liga') || source.includes('mls') || source.includes('uefa')) return 'soccer';
    if (source.includes('racing') || source.includes('f1') || source.includes('formula')) return 'racing';
    return 'general';
};

const getAthleteRole = (sport: AthleteSportKind, position?: string) => {
    const pos = normalizeToken(position || '');
    if (sport === 'basketball') {
        if (['pg', 'sg', 'g'].includes(pos)) return 'Backcourt creator';
        if (['sf', 'f'].includes(pos)) return 'Wing connector';
        if (['pf', 'c', 'fc'].includes(pos)) return 'Frontcourt anchor';
        return 'Rotation athlete';
    }
    if (sport === 'football') {
        if (pos === 'qb') return 'Quarterback';
        if (['rb', 'fb'].includes(pos)) return 'Backfield weapon';
        if (['wr', 'te'].includes(pos)) return 'Pass-game target';
        if (['cb', 's', 'fs', 'ss', 'db'].includes(pos)) return 'Coverage defender';
        if (['de', 'dt', 'dl', 'lb', 'olb', 'ilb', 'mlb'].includes(pos)) return 'Front-seven defender';
        if (['k', 'p'].includes(pos)) return 'Special teams specialist';
        return 'Football athlete';
    }
    if (sport === 'baseball') {
        if (['sp', 'rp', 'cp', 'p'].includes(pos)) return 'Pitcher';
        if (pos === 'c') return 'Catcher';
        if (['ss', '2b', '3b', '1b'].includes(pos)) return 'Infielder';
        if (['lf', 'cf', 'rf', 'of'].includes(pos)) return 'Outfielder';
        return 'Position player';
    }
    if (sport === 'hockey') {
        if (pos === 'g') return 'Goalie';
        if (pos === 'd') return 'Defenseman';
        if (['c', 'rw', 'lw', 'f'].includes(pos)) return 'Forward';
        return 'Skater';
    }
    if (sport === 'soccer') {
        if (pos === 'gk') return 'Goalkeeper';
        if (['d', 'df', 'cb', 'lb', 'rb', 'defender'].includes(pos)) return 'Defender';
        if (['m', 'mf', 'cm', 'dm', 'am', 'midfielder'].includes(pos)) return 'Midfielder';
        if (['f', 'fw', 'st', 'cf', 'lw', 'rw', 'forward'].includes(pos)) return 'Attacker';
        return 'Footballer';
    }
    if (sport === 'racing') return 'Driver';
    return position || 'Athlete';
};

const roleStatConfig = (sport: AthleteSportKind, role: string) => {
    const lowerRole = role.toLowerCase();
    if (sport === 'basketball') {
        if (lowerRole.includes('frontcourt')) {
            return {
                focus: 'Interior scoring, glass control, rim pressure',
                categories: ['Offensive', 'Defensive', 'General'],
                labels: ['PPG', 'RPG', 'DRPG', 'BPG', 'FG%', 'TS%', 'MPG', 'REB', 'BLK', 'OREB'],
            };
        }
        if (lowerRole.includes('backcourt')) {
            return {
                focus: 'Creation, shot efficiency, ball security',
                categories: ['Offensive', 'General', 'Defensive'],
                labels: ['PPG', 'APG', 'AST/TO', 'TOPG', '3P%', 'FG%', 'TS%', 'SPG', 'MPG'],
            };
        }
        return {
            focus: 'Two-way production and rotation value',
            categories: ['Offensive', 'Defensive', 'General'],
            labels: ['PPG', 'RPG', 'APG', 'FG%', '3P%', 'TS%', 'SPG', 'MPG'],
        };
    }
    if (sport === 'football') {
        if (lowerRole.includes('quarterback')) {
            return {
                focus: 'Passing efficiency, explosive creation, pressure cost',
                categories: ['Passing', 'Rushing', 'General'],
                labels: ['CMP%', 'Pass Yards', 'Touchdowns', 'INT', 'Quarterback Rating', 'RTG', 'Rush Yards', 'Rushing Touchdowns', 'Sacks'],
            };
        }
        if (lowerRole.includes('backfield')) {
            return {
                focus: 'Rushing volume, efficiency, scoring and receiving utility',
                categories: ['Rushing', 'Receiving', 'General'],
                labels: ['Rush Yards', 'Rushing Attempts', 'Rushing Touchdowns', 'YDS/G', 'AVG', 'REC', 'Receiving Yards', 'Fumbles'],
            };
        }
        if (lowerRole.includes('target')) {
            return {
                focus: 'Target conversion, yards after catch, scoring threat',
                categories: ['Receiving', 'Rushing', 'General'],
                labels: ['REC', 'Receiving Yards', 'Receiving Touchdowns', 'YDS/G', 'AVG', 'LONG', 'Targets'],
            };
        }
        if (lowerRole.includes('defender')) {
            return {
                focus: 'Disruption, tackling reliability, turnover creation',
                categories: ['Defensive', 'General'],
                labels: ['Total Tackles', 'TOT', 'Solo Tackles', 'Sacks', 'INT', 'PD', 'FF', 'FR'],
            };
        }
        return {
            focus: 'Role-specific production and availability',
            categories: ['General', 'Passing', 'Rushing', 'Receiving', 'Defensive'],
            labels: ['GP', 'GS', 'YDS/G', 'Touchdowns', 'Total Tackles', 'Rating'],
        };
    }
    if (sport === 'baseball') {
        if (lowerRole.includes('pitcher')) {
            return {
                focus: 'Run prevention, workload, strikeout/walk control',
                categories: ['Pitching', 'General'],
                labels: ['ERA', 'WHIP', 'W', 'L', 'SV', 'K', 'IP', 'BB', 'HR', 'QS'],
            };
        }
        return {
            focus: 'Plate production, on-base skill, power and baserunning',
            categories: ['Batting', 'Fielding', 'General'],
            labels: ['AVG', 'OBP', 'SLG', 'OPS', 'HR', 'RBI', 'H', 'BB', 'K', 'SB', 'WAR'],
        };
    }
    if (sport === 'hockey') {
        if (lowerRole.includes('goalie')) {
            return {
                focus: 'Save quality, workload, goals prevention',
                categories: ['Goaltending', 'General'],
                labels: ['GAA', 'SV%', 'Saves', 'SV', 'W', 'L', 'SO', 'GA'],
            };
        }
        return {
            focus: 'Scoring, playmaking, usage and defensive impact',
            categories: ['Scoring', 'General', 'Defensive'],
            labels: ['Goals', 'Assists', 'Points', 'PIM', 'Plus/Minus', 'SOG', 'TOI/G', 'Hits', 'BLK'],
        };
    }
    if (sport === 'soccer') {
        if (lowerRole.includes('goalkeeper')) {
            return {
                focus: 'Shot stopping, clean sheets, goals allowed',
                categories: ['Goalkeeping', 'General'],
                labels: ['Saves', 'Save Percentage', 'Clean Sheets', 'Goals Against', 'Wins', 'Losses'],
            };
        }
        if (lowerRole.includes('defender')) {
            return {
                focus: 'Defensive volume, progression and discipline',
                categories: ['Defensive', 'Passing', 'General', 'Scoring'],
                labels: ['Tackles', 'Interceptions', 'Clearances', 'Assists', 'Passes', 'Yellow Cards', 'Goals'],
            };
        }
        if (lowerRole.includes('midfielder')) {
            return {
                focus: 'Chance creation, progression and two-way activity',
                categories: ['Passing', 'Scoring', 'Defensive', 'General'],
                labels: ['Assists', 'Chances Created', 'Passes', 'Goals', 'Shots', 'Tackles', 'Interceptions'],
            };
        }
        return {
            focus: 'Final-third production and chance quality',
            categories: ['Scoring', 'General', 'Passing'],
            labels: ['Goals', 'Assists', 'Shots', 'Shots On Target', 'Conversion Rate', 'Minutes'],
        };
    }
    return {
        focus: 'Availability, production and role fit',
        categories: ['General'],
        labels: ['GP', 'GS', 'Rating', 'Wins', 'Points', 'YDS/G', 'AVG'],
    };
};

const isStatLabelMatch = (statLabel: string, wantedLabel: string) => {
    const stat = normalizeToken(statLabel);
    const wanted = normalizeToken(wantedLabel);
    return stat === wanted || stat.includes(wanted) || wanted.includes(stat);
};

const statLabelMatchQuality = (statLabel: string, wantedLabel: string) => {
    const stat = normalizeToken(statLabel);
    const wanted = normalizeToken(wantedLabel);
    if (!stat || !wanted) return 0;
    if (stat === wanted) return 4;
    if (stat.endsWith(wanted) || wanted.endsWith(stat)) return 3;
    if (stat.includes(wanted)) return 2;
    if (stat.length >= 3 && wanted.includes(stat)) return 1;
    return 0;
};

const categoryPriority = (category: string, preferredCategories: string[]) => {
    const index = preferredCategories.findIndex((preferred) => normalizeToken(preferred) === normalizeToken(category));
    return index === -1 ? preferredCategories.length + 1 : index;
};

const statScore = (stat: AthleteStat, config: ReturnType<typeof roleStatConfig>) => {
    const labelMatches = config.labels
        .map((label, index) => ({ index, quality: statLabelMatchQuality(stat.label, label) }))
        .filter((match) => match.quality > 0)
        .sort((a, b) => b.quality - a.quality || a.index - b.index);
    const labelMatch = labelMatches[0];
    const labelBoost = !labelMatch ? 0 : 150 - labelMatch.index * 6 + labelMatch.quality * 18;
    const categoryBoost = Math.max(0, 60 - categoryPriority(stat.category, config.categories) * 12);
    const signalBoost = (stat.numericValue ?? sportsNumber(stat.value)) === undefined ? 4 : 10;
    const readableBoost = stat.label.length > 4 ? 6 : 0;
    return labelBoost + categoryBoost + signalBoost + readableBoost;
};

const getFeaturedAthleteStats = (stats: AthleteStat[], config: ReturnType<typeof roleStatConfig>) => {
    const selected: AthleteStat[] = [];
    const available = [...stats];

    config.labels.forEach((label) => {
        const matchIndex = available
            .map((stat, index) => {
                const quality = Math.max(statLabelMatchQuality(stat.label, label), (stat as { short?: string }).short ? statLabelMatchQuality(String((stat as { short?: string }).short), label) : 0);
                return { stat, index, score: quality > 0 ? quality * 1000 + statScore(stat, config) : -Infinity };
            })
            .sort((a, b) => b.score - a.score)[0]?.index;
        if (matchIndex !== undefined && matchIndex >= 0 && (isStatLabelMatch(available[matchIndex].label, label) || Boolean((available[matchIndex] as { short?: string }).short && isStatLabelMatch(String((available[matchIndex] as { short?: string }).short), label)))) {
            selected.push(available.splice(matchIndex, 1)[0]);
        }
    });

    return selected
        .concat(available.sort((a, b) => statScore(b, config) - statScore(a, config)).slice(0, 8))
        .filter((stat, index, arr) => arr.findIndex((item) => normalizeToken(item.label) === normalizeToken(stat.label)) === index)
        .slice(0, 6);
};

const buildAthleteStatView = (league: { id: string; label: string; espn: string }, athlete: SportsAthleteProfile) => {
    const sport = getSportKind(league);
    const role = getAthleteRole(sport, athlete.position);
    const config = roleStatConfig(sport, role);
    const stats = tidyStats(athlete.stats || []).sort((a, b) => statScore(b, config) - statScore(a, config));
    const featured = getFeaturedAthleteStats(stats, config);
    const supporting = stats.filter(stat => !featured.includes(stat));
    const grouped = groupStatsByCategory(supporting);
    const orderedGroups = Object.entries(grouped).sort(([a], [b]) => categoryPriority(a, config.categories) - categoryPriority(b, config.categories));
    return { sport, role, config, stats, featured, orderedGroups };
};

const formatSportLabel = (sport: AthleteSportKind) => sport === 'general' ? 'Multi-sport' : sport[0].toUpperCase() + sport.slice(1);

const StatPill = ({ label, value, rank }: { label: string; value?: string; rank?: string }) => (
    <div className="sports-stat-pill min-w-0 p-3">
        <div className="text-[11px] font-semibold text-(--ge-ink-3) break-words">{label}</div>
        <div className="mt-1 flex items-end justify-between gap-2">
            <div className="text-sm font-semibold text-(--ge-ink) break-words">{value || '-'}</div>
            {rank && <div className="text-[11px] font-semibold text-[#9fc3e0] shrink-0">{rank}</div>}
        </div>
    </div>
);

const FeaturedAthleteMetric = ({ stat, index }: { stat: AthleteStat; index: number }) => {
    const tone = 'border-[rgba(130,170,210,.18)] bg-[rgba(60,110,150,.12)] text-[#cfe2f3]';
    void index;

    return (
        <div className={`rounded-2xl border ${tone} p-4 min-w-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]`}>
            <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] font-semibold opacity-70 break-words">{stat.category}</div>
                {stat.rank && <div className="rounded-full border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-0.5 text-[11px] font-semibold text-(--ge-ink-2)">{stat.rank}</div>}
            </div>
            <div className="mt-3 text-3xl font-semibold tracking-tight text-(--ge-ink) break-words">{stat.value || '-'}</div>
            <div className="mt-1 min-h-[32px] text-xs font-semibold text-(--ge-ink-2) leading-tight">{stat.label}</div>
        </div>
    );
};

const AthleteStatRow = ({ stat }: { stat: AthleteStat }) => (
    <div className="flex items-baseline justify-between gap-4 border-b border-(--ge-hair) px-4 py-2 text-[13px] last:border-b-0">
        <span className="min-w-0 break-words text-(--ge-ink-3)">{stat.label}</span>
        <span className="flex shrink-0 items-baseline gap-2 font-semibold tabular-nums text-(--ge-ink)">{stat.value || '-'}{stat.rank && <span className="text-[11px] font-normal text-(--ge-ink-3)">{stat.rank}</span>}</span>
    </div>
);

const AthleteStatDashboard = ({
    league,
    details,
    loading,
}: {
    league: { id: string; label: string; espn: string };
    details: SportsAthleteProfile;
    loading: boolean;
}) => {
    const view = buildAthleteStatView(league, details);
    const hasStats = view.stats.length > 0;
    const bioSignals = [
        { label: 'College or origin', value: details.college || details.birthPlace || 'Not listed' },
        { label: 'Salary (as listed)', value: details.salary || (loading ? 'Loading…' : 'Not listed') },
    ];

    return (
        <div className="space-y-5">
            {/* The athlete's facts in one row of tiles, as the team overview: sport, position, origin, salary. */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatPill label="Sport" value={formatSportLabel(view.sport)} />
                <StatPill label="Position" value={details.position || view.role} />
                {bioSignals.map((signal) => <StatPill key={signal.label} label={signal.label} value={signal.value} />)}
            </div>

            {hasStats ? (
                <>
                    <div>
                        <div className="mb-3 flex items-center justify-between gap-3">
                            <h3 className="flex items-center gap-2 text-[11px] font-semibold text-[#9fc3e0]">
                                <BarChart2 className="h-3.5 w-3.5" /> {details.statsScope === 'career' ? 'Career figures' : !details.statsScope || details.statsScope === 'unspecified' ? 'Key figures · Period unspecified' : [details.statsScope, 'Key figures'].filter(Boolean).join(' · ')}
                            </h3>
                        </div>
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                            {view.featured.map((stat, index) => (
                                <FeaturedAthleteMetric key={`${stat.category}-${stat.label}-${index}`} stat={stat} index={index} />
                            ))}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {view.orderedGroups.map(([category, stats]) => (
                            <div key={category} className="ge-card overflow-hidden">
                                <div className="flex items-center justify-between border-b border-(--ge-hair) [background:var(--ge-inset)] px-4 py-3">
                                    <h3 className="text-sm font-semibold text-(--ge-ink-2)">{category}</h3>
                                </div>
                                <div className="divide-y divide-(--ge-hair)">
                                    {stats
                                        .sort((a, b) => statScore(b, view.config) - statScore(a, view.config))
                                        .map((stat, index) => <AthleteStatRow key={`${stat.label}-${index}`} stat={stat} />)}
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            ) : (
                <EmptyTelemetry label={loading ? 'Loading athlete stat splits...' : 'Athlete stat splits unavailable for this league/player'} />
            )}
        </div>
    );
};

const EmptyTelemetry = ({ label }: { label: string }) => (
    <div className="rounded-xl border border-dashed border-(--ge-hair) [background:var(--ge-inset)] p-8 text-center text-[11px] font-semibold text-(--ge-ink-3)">
        {label}
    </div>
);

const SportsForYouRail = ({
    items,
    keywords,
    leagueIds,
    leagues,
    onToggleKeyword,
    onToggleLeague,
    onOpenArticle,
}: {
    items: SportsNewsItem[];
    keywords: string[];
    leagueIds: string[];
    leagues: typeof DEFAULT_LEAGUES;
    onToggleKeyword: (keyword: string) => void;
    onToggleLeague: (leagueId: string) => void;
    onOpenArticle: (article: SportsNewsItem) => void;
}) => (
    <section className="sports-for-you-panel">
        <div className="sports-for-you-header">
            <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-(--ge-accent)">
                    <Sparkles className="h-3.5 w-3.5" />
                    My Sports
                </div>
                <p className="mt-1 text-xs text-(--ge-ink-3)">Only stories matching at least one selected league or signal.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {SPORTS_FOR_YOU_KEYWORDS.map((keyword) => (
                    <button
                        key={keyword}
                        type="button"
                        onClick={() => onToggleKeyword(keyword)}
                        className={`sports-for-you-chip ${keywords.includes(keyword) ? 'is-active' : ''}`}
                    >
                        {keyword}
                    </button>
                ))}
            </div>
        </div>
        <div className="sports-for-you-leagues">
            {leagues.slice(0, 8).map((league) => (
                <button
                    key={league.id}
                    type="button"
                    onClick={() => onToggleLeague(league.id)}
                    className={`sports-for-you-league ${leagueIds.includes(league.id) ? 'is-active' : ''}`}
                >
                    {league.label}
                </button>
            ))}
        </div>
        <div className="sports-for-you-grid">
            {items.slice(0, 4).map((article) => (
                <button key={article.id || article.url || article.title} type="button" onClick={() => onOpenArticle(article)} className="sports-for-you-card">
                    <div className="flex items-center justify-between gap-3">
                        <span className="break-words text-[11px] font-semibold text-(--ge-accent)">{article.source || 'Sports Wire'}</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-(--ge-ink-3)" />
                    </div>
                    <h4 className="mt-2 text-left text-sm font-semibold leading-snug text-(--ge-ink)">{article.title}</h4>
                    <p className="mt-2 text-left text-xs leading-relaxed text-(--ge-ink-3)">{article.summary || article.tacticalContext || 'Open article for full context.'}</p>
                </button>
            ))}
            {items.length === 0 && (
                <div className="sports-for-you-empty">
                    No current stories match these preferences. Change a league or signal above.
                </div>
            )}
        </div>
    </section>
);

const scoringActorText = (event: SportsScoringEvent) => {
    const primary = event.primary?.name
        ? `${event.primary.role ? `${event.primary.role}: ` : ''}${event.primary.name}`
        : '';
    const secondary = (event.secondary || [])
        .map((actor) => `${actor.role ? `${actor.role}: ` : ''}${actor.name}`)
        .join(' • ');
    return [primary, secondary].filter(Boolean).join(' • ');
};

const ScoringLedger = ({ scoreOrder, events }: { scoreOrder?: string; events: SportsScoringEvent[] }) => {
    const hasEvents = events.length > 0;
    const title = events.some((event) => event.sport === 'soccer')
        ? 'Goals and assists'
        : 'Scoring plays';

    return (
        <div className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-6 shadow-lg">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="flex items-center text-[11px] font-semibold text-amber-300">
                        <Flame className="mr-2 h-3.5 w-3.5" /> {title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-(--ge-ink-3)">
                        {scoreOrder ? `Score after each play: ${scoreOrder}.` : 'Score after each play, as the provider lists it.'}
                    </p>
                </div>
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold text-amber-200">
                    {events.length} {events.length === 1 ? 'play' : 'plays'}
                </div>
            </div>
            {hasEvents ? (
                <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1 custom-scrollbar">
                    {events.map((event, index) => (
                        <div key={event.id || index} className="grid grid-cols-[72px_minmax(0,1fr)] gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                            <div className="flex flex-col items-center justify-center rounded-lg border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-2 text-center">
                                <div className="text-[11px] font-semibold text-(--ge-accent)">{[periodLabel(event.sport, event.period), event.clock].filter(Boolean).join(' ') || 'Time not given'}</div>
                                {event.score && <div className="mt-1 font-mono text-xs font-semibold text-(--ge-ink)">{event.score}</div>}
                            </div>
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    {event.teamLogo && <img src={event.teamLogo} loading="lazy" decoding="async" fetchPriority="low" className="h-5 w-5 object-contain" alt={event.teamName || 'team'} onError={(e) => (e.currentTarget.style.display = 'none')} />}
                                    <span className="rounded-full border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-0.5 text-[11px] font-semibold text-(--ge-ink-2)">{event.type}</span>
                                    {event.teamName && <span className="break-words text-[11px] font-semibold text-(--ge-ink-3)">{event.teamName}</span>}
                                </div>
                                <div className="mt-2 text-sm font-semibold leading-snug text-(--ge-ink)">{event.label || event.text}</div>
                                {scoringActorText(event) && <div className="mt-1 text-xs font-medium leading-relaxed text-(--ge-accent)">{scoringActorText(event)}</div>}
                                {event.text && event.text !== event.label && <div className="mt-1 text-[11px] leading-relaxed text-(--ge-ink-3)">{event.text}</div>}
                                {(event.metadata || []).length > 0 && (
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {(event.metadata || []).map((item) => (
                                            <span key={`${event.id}-${item.label}-${item.value}`} className="rounded border border-(--ge-hair) [background:var(--ge-inset)] px-2 py-1 text-[11px] font-semibold text-(--ge-ink-3)">
                                                {item.label}: <b className="text-(--ge-ink-2)">{item.value}</b>
                                            </span>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <EmptyTelemetry label="Scoring detail unavailable for this event" />
            )}
        </div>
    );
};

/** "Q2", "P3" or "T5" where the provider gives a bare number; its own words otherwise. */
const periodLabel = (sport: string | undefined, period: unknown) => {
    const text = String(period ?? '').trim();
    if (!text || !/^\d+$/.test(text)) return text;
    return /hockey/i.test(sport || '') ? `P${text}` : /baseball/i.test(sport || '') ? `Inning ${text}` : /soccer/i.test(sport || '') ? (text === '1' ? 'First half' : text === '2' ? 'Second half' : `Period ${text}`) : `Q${text}`;
};
const moneyLine = (value: unknown) => { const number = Number(value); return value === undefined || value === null || value === '' || !Number.isFinite(number) ? '-' : number > 0 ? `+${number}` : String(number); };
const scheduleText = (value: unknown, fallback = '') => {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (typeof value === 'object') {
        const node = value as any;
        return scheduleText(node.displayValue ?? node.shortDisplayValue ?? node.value ?? node.name ?? node.description, fallback);
    }
    return fallback;
};

const scheduleScoreText = (event: SportsTeamDetail['schedule'][number]) => {
    const score = scheduleText(event.score).trim();
    if (score && score !== '[object Object]-[object Object]') return score;
    const teamScore = scheduleText(event.teamScore).trim();
    const opponentScore = scheduleText(event.opponentScore).trim();
    return teamScore && opponentScore ? `${teamScore}-${opponentScore}` : '';
};

const formatScheduleDate = (date: string) => {
    if (calendarDay(date)) return date;
    const at = sportsInstant(date);
    return at === undefined ? 'Date not set' : new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatScheduleTime = (date: string) => {
    const at = sportsInstant(date);
    return at === undefined ? '' : new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

function SectionTimes({ checked }: { checked?: Record<string, string | undefined> }) {
    if (!checked) return null;
    return <div className="sports-section-times" aria-label="Last provider checks">
        <strong>ESPN</strong>
        {Object.entries(checked).map(([label, value]) => {
            const at = sportsInstant(value);
            if (at === undefined) return null;
            return <span key={label}>{label} <time dateTime={value}>{new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></span>;
        })}
    </div>;
}

const compactLines = (items: string[], fallback = 'none loaded') => {
    const lines = items.map((item) => item.trim()).filter(Boolean);
    return lines.length ? lines.join('\n') : fallback;
};

const sportsIntelTitle = (title: string) => `Sports Intel // ${title}`;

const startSportsIntelJob = ({
    title,
    prompt,
    onStatus,
}: {
    title: string;
    prompt: string;
    onStatus: (update: IntelBackgroundJobStatusUpdate) => void;
}) =>
    startIntelBackgroundInvestigation({
        scope: 'feature',
        source: 'Sports Command',
        title: sportsIntelTitle(title),
        prompt,
        onStatus,
    });

const openSportsIntelModal = (
    openWindow: ReturnType<typeof useAppStore.getState>['openWindow'],
    sessionId?: string | null,
) => {
    const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
    const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
    const width = Math.min(1180, Math.max(360, viewportWidth - 72));
    const height = Math.min(820, Math.max(320, viewportHeight - 72));

    openWindow(
        'intel-search',
        'SPORTS INTEL SEARCH',
        {
            compactLaunch: true,
            hideFunctionControls: true,
            initialScope: 'feature',
            source: 'Sports Command',
            sessionId,
        },
        { width, height }
    );
};

/** Opens the item's own Unified Memory record (kept by the server from what the desk read; sportsMemory.ts). */
const MemoryLink = ({ objectId, label, receipt }: { objectId?: string; label: string; receipt?:Match['memory'] }) =>
  receipt?.state==='unavailable' ? <span role="status" className="sports-keep-failed">Memory save unavailable</span> : objectId ? (
    <button type="button" onClick={() => useAppStore.getState().openWindow('database', 'UNIFIED MEMORY', {query:label,objectId,...(receipt?{sportsReceipt:receipt}:{})})}
        className="ge-btn ge-btn-small">
        <Database className="h-3.5 w-3.5" /> Open in Unified Memory
    </button>
) : null;

/** Escape closes the top dialog only (an athlete opened from a team closes first). */
const escapeStacks = new Map<Window, { stack: Array<() => void>; onEscape: (event: KeyboardEvent) => void }>();
const escapeStackFor = (win: Window) => {
    let entry = escapeStacks.get(win);
    if (!entry) {
        const stack: Array<() => void> = [];
        entry = { stack, onEscape: (event: KeyboardEvent) => { if (event.key === 'Escape' && stack.length) { event.preventDefault(); stack[stack.length - 1](); } } };
        escapeStacks.set(win, entry);
    }
    return entry;
};
const useEscapeToClose = (onClose: () => void) => {
    const latest = useRef(onClose);
    const ownerWindow = useOwnerWindow();
    latest.current = onClose;
    useEffect(() => {
        const close = () => latest.current();
        const { stack, onEscape } = escapeStackFor(ownerWindow);
        if (!stack.length) ownerWindow.addEventListener('keydown', onEscape);
        stack.push(close);
        return () => { const index = stack.lastIndexOf(close); if (index >= 0) stack.splice(index, 1); if (!stack.length) { ownerWindow.removeEventListener('keydown', onEscape); escapeStacks.delete(ownerWindow); } };
    }, [ownerWindow]);
};

const AthleteDetailModal = ({ league, athlete, onClose, team = null }: { league: {id: string, label: string, espn: string}; athlete: SportsAthleteProfile; onClose: () => void; team?: { id: string; name: string } | null }) => {
    const visible=useSportsVisible();
    useEscapeToClose(onClose);
    const openWindow = useAppStore((state) => state.openWindow);
    const [details, setDetails] = useState<SportsAthleteProfile>(athlete);
    const [loading, setLoading] = useState(false);
    const [retry, setRetry] = useState(0);
    const [detailError, setDetailError] = useState('');
    const [intelStatus, setIntelStatus] = useState<IntelBackgroundJobStatusUpdate | null>(null);
    const [intelSessionId, setIntelSessionId] = useState<string | null>(null);
    const lastIntelStatus = useRef<IntelBackgroundJobStatusUpdate['status'] | null>(null);

    useEffect(() => {
        if (!visible||!athlete.id) return;
        const controller = new AbortController();
        const load = async () => {
            setLoading(true);
            setDetailError('');
            try {
                const enriched = await fetchSportsAthleteDetails(league, athlete.id, controller.signal, team);
                if (controller.signal.aborted) return;
                if (enriched?.id !== athlete.id) throw new Error('This profile does not match the roster selection.');
                const missing = enriched.availability;
                if (missing && !missing.profile) setDetailError('Profile unavailable. Showing the selected listing.');
                else if (missing && !missing.statistics) setDetailError('Statistics unavailable.');
                // A field the detail does not supply keeps the value the roster listed (a salary is not replaced by "n/a").
                const supplied = Object.fromEntries(Object.entries(enriched || {}).filter(([, value]) => value !== undefined && value !== null && value !== '' && value !== 'n/a'));
                setDetails({ ...athlete, ...supplied, stats: enriched.stats ?? athlete.stats, memoryObjectId: enriched.memoryObjectId });
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error('Athlete detail fetch failed', error);
                setDetailError(error instanceof Error ? error.message : 'Athlete detail fetch failed.');
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        };
        load();
        return () => controller.abort();
    }, [visible,athlete,league.id,league.espn,team?.id,team?.name,retry]);

    const sendAthleteToIntel = () => {
        lastIntelStatus.current = null;
        const stats = (details.stats || []).slice(0, 36).map((stat) => `${stat.category} / ${stat.label}: ${stat.value}${stat.rank ? ` (${stat.rank})` : ''}`);
        const prompt = [
            `Run a sports intelligence deep dive on athlete/player: ${details.name}.`,
            `League: ${league.label} (${league.espn})`,
            `Position/Jersey: ${details.position || 'n/a'} / ${details.jersey || 'n/a'}`,
            `Bio: age ${details.age || 'n/a'}, ${details.height || 'height n/a'}, ${details.weight || 'weight n/a'}, experience ${details.experience || 'n/a'}, college/origin ${details.college || details.birthPlace || 'n/a'}, status ${details.status || 'n/a'}, salary ${details.salary || 'n/a'}.`,
            `Reported figures (${details.statsScope || 'period not supplied'}):`,
            compactLines(stats),
            '',
            'Intel Search task: verify recent form, injuries/availability, role changes, team fit, tactical strengths/weaknesses, news context, comparable athletes, and what evidence would change the assessment. Produce a concise scouting dossier with confidence levels.',
        ].join('\n');

        const sessionId = startSportsIntelJob({
            title: details.name,
            prompt,
            onStatus: (update) => {
                setIntelStatus(update);
                if (lastIntelStatus.current !== update.status) {
                    triggerIntelBridgeHaptic(update);
                    lastIntelStatus.current = update.status;
                }
            },
        });
        setIntelSessionId(sessionId);
    };

    return (
        <div className="sports-detail-overlay flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Athlete details">
            <div className="ge-card sports-detail-dialog sports-player overflow-hidden flex flex-col">
                <div className="sports-person-head p-6 border-b border-(--ge-hair) flex items-center gap-5 relative">
                    <button onClick={onClose} aria-label="Close athlete details" className="ge-btn ge-btn-small absolute top-4 right-4 !px-2"><X className="w-4 h-4"/></button>
                    <div className="ge-card w-20 h-20 overflow-hidden flex items-center justify-center shrink-0">
                        {details.headshot ? <img src={details.headshot} loading="lazy" decoding="async" fetchPriority="low" className="w-full h-full object-cover" alt={details.name} /> : <User className="w-8 h-8 text-(--ge-ink-3)" />}
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs text-(--ge-ink-3)">{[details.position || 'Athlete', details.jersey ? `#${details.jersey}` : '', team?.name || ''].filter(Boolean).join(' · ')}</div>
                        <h2 className="mt-0.5 text-2xl font-semibold text-(--ge-ink) break-words [letter-spacing:var(--ge-display-tracking)]">{details.name}</h2>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-(--ge-ink-3)">
                            {details.status && <span className="inline-flex items-center gap-1.5 text-(--ge-ink-2)"><span className={`h-1.5 w-1.5 rounded-full ${/^active$/i.test(details.status) ? 'bg-[#8fd6bd]' : 'bg-amber-300'}`} aria-hidden="true"/>{details.status}</span>}
                            {[details.age ? `Age ${details.age}` : '', details.height || '', details.weight || '', details.experience ? `${details.experience} in the league` : ''].filter(Boolean).map((fact) => <span key={fact} className="before:mr-2 before:text-(--ge-ink-3) before:content-['·']">{fact}</span>)}
                        </div>
                    </div>
                    <div className="ml-auto mr-10 flex flex-col gap-2">
                        <button onClick={sendAthleteToIntel} type="button" className="ge-btn ge-btn-small ge-btn-primary">
                            Research this athlete
                        </button>
                        <MemoryLink receipt={details.memory} objectId={details.memoryObjectId} label={details.name} />
                        {intelSessionId && (
                            <button onClick={() => openSportsIntelModal(openWindow, intelSessionId)} type="button" className="ge-btn ge-btn-small">
                                Open Intel
                            </button>
                        )}
                    </div>
                </div>

                <div className="p-6 overflow-y-auto custom-scrollbar space-y-6">
                    <IntelBridgeStatus update={intelStatus} compact onDismiss={() => setIntelStatus(null)} />
                    {detailError && (
                        <div className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
                            {detailError} <button className="ge-btn ge-btn-small" type="button" onClick={() => setRetry(n => n + 1)}>Retry</button>
                        </div>
                    )}
                    <SectionTimes checked={details.checkedAt} />
                    <AthleteStatDashboard league={league} details={details} loading={loading} />
                </div>
            </div>
        </div>
    );
};

function TeamForm({ games, onSelect }: { games: SportsTeamDetail['schedule']; onSelect: (id: string) => void }) {
    const results = games.slice(0, 10).reverse();
    const [inspect, setInspect] = useState('');
    if (!results.some(game => game.result)) return null;
    return <div className="sports-form" role="group" aria-label="Recent form">
        <span>Recent form</span>
        <div onMouseLeave={() => setInspect('')}>{results.map(game => {
            const result = game.result === 'W' ? 'Win' : game.result === 'L' ? 'Loss' : game.result === 'D' ? 'Draw' : 'Result unknown';
            const text = [result, game.opponent, scheduleScoreText(game), formatScheduleDate(game.date)].filter(Boolean).join(' · ');
            return <button key={game.id} type="button" aria-label={text} data-result={game.result}
                onFocus={() => setInspect(text)} onBlur={() => setInspect('')} onMouseEnter={() => setInspect(text)}
                onClick={() => onSelect(game.id)}>{game.result || '–'}</button>;
        })}</div>
        <small>Latest</small>
        <span>{inspect || 'Select a result to see the game'}</span>
    </div>;
}

const TeamDetailModal = ({ league, team, onClose }: { league: {id: string, label: string, espn: string}; team: SportsTeamProfile; onClose: () => void }) => {
    useEscapeToClose(onClose);
    const openWindow = useAppStore((state) => state.openWindow);
    const [details, setDetails] = useState<SportsTeamDetail | null>(null);
    const [baseLoading,setBaseLoading]=useState(true),[previousLoading,setPreviousLoading]=useState(false);
    const [activeTab, setActiveTab] = useState<'overview' | 'roster' | 'stats' | 'schedule'>('overview');
    const visible=useSportsVisible();
    const [scheduleSeasonMode, setScheduleSeasonMode] = useState<'current' | 'previous'>('current');
    const [focusedFixture, setFocusedFixture] = useState('');
    const fixtureRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!focusedFixture || activeTab !== 'schedule') return;
        const fixture = fixtureRef.current;
        if (!fixture) return;
        fixture.focus({ preventScroll: true });
        fixture.scrollIntoView({ block: 'nearest' });
        const resize = new ResizeObserver(() => {
            if (fixture.ownerDocument.activeElement === fixture) fixture.scrollIntoView({ block: 'nearest' });
        });
        resize.observe(fixture);
        const body = fixture.closest('.overflow-y-auto');
        if (body) resize.observe(body);
        return () => resize.disconnect();
    }, [activeTab, focusedFixture]);
    const [previous, setPrevious] = useState<SportsTeamDetail | null>(null);
    const [retry,setRetry]=useState(0),[previousRetry,setPreviousRetry]=useState(0);
    const [baseIssue,setBaseIssue]=useState(''),[previousIssue,setPreviousIssue]=useState('');
    const [selectedAthlete, setSelectedAthlete] = useState<SportsAthleteProfile | null>(null);
    const [intelStatus, setIntelStatus] = useState<IntelBackgroundJobStatusUpdate | null>(null);
    const [intelSessionId, setIntelSessionId] = useState<string | null>(null);
    const lastIntelStatus = useRef<IntelBackgroundJobStatusUpdate['status'] | null>(null);

    const requestedSeason=activeTab==='schedule'&&scheduleSeasonMode==='previous'&&details?.seasonYear?details.seasonYear-1:undefined;
    const issue=requestedSeason?previousIssue:baseIssue,loading=requestedSeason?previousLoading:baseLoading;
    const scheduleDetails = requestedSeason ? (previous?.requestedSeason === requestedSeason ? previous : null) : details;
    const seasonMismatch=Boolean(requestedSeason&&scheduleDetails&&scheduleDetails.seasonYear!==requestedSeason||
      scheduleDetails?.diagnostics.errors.some(error=>error==='schedule:season-mismatch'||error==='schedule:season-unknown'||error==='schedule:mixed-seasons'&&!scheduleDetails.seasonYear));
    const teamSource = activeTab === 'schedule' ? (seasonMismatch ? null : scheduleDetails) : details;
    const selectedSchedule = seasonMismatch ? [] : scheduleDetails?.schedule ?? [];
    const selectedScheduleSeasonYear = seasonMismatch ? 'provider season differs from selection' : scheduleDetails?.seasonYear ?? 'unconfirmed year';
    const scheduleConflict=(activeTab==='schedule'?scheduleDetails:details)?.diagnostics?.errors.includes('schedule:conflicting-duplicates');
    const partial=(activeTab==='schedule'?scheduleDetails:details)?.diagnostics?.errors.filter(message => message.endsWith(':unavailable')||message==='schedule:mixed-seasons'||message==='schedule:partial')
        .map(message => message.split(':')[0]).join(', ');

    useEffect(()=>{
      if(!visible)return;
      const controller=new AbortController();setBaseIssue('');setBaseLoading(true);
      fetchSportsTeamDetails(league,team.id,controller.signal).then(payload=>{
        if(controller.signal.aborted)return;
        if(payload?.team?.id!==team.id)throw Error('Unexpected team');
        setDetails(payload);
      }).catch(()=>{if(!controller.signal.aborted)setBaseIssue('Could not update the current team.');})
        .finally(()=>{if(!controller.signal.aborted)setBaseLoading(false);});
      return()=>controller.abort();
    },[visible,league.id,league.espn,team.id,retry]);
    const previousOwner=useRef<{season:number;retry:number;at:number}|null>(null);
    useEffect(()=>{
      if(!visible||!requestedSeason)return;
      const last=previousOwner.current;
      if(last?.season===requestedSeason&&last.retry===previousRetry&&Date.now()-last.at<30_000)return;
      const controller=new AbortController();setPreviousIssue('');setPreviousLoading(true);
      fetchSportsTeamDetails(league,team.id,controller.signal,requestedSeason,true).then(payload=>{
        if(controller.signal.aborted)return;
        if(payload?.team?.id!==team.id||payload.requestedSeason!==requestedSeason)throw Error('Unexpected schedule selection');
        setPrevious(payload);previousOwner.current={season:requestedSeason,retry:previousRetry,at:Date.now()};
      }).catch(()=>{if(!controller.signal.aborted)setPreviousIssue('Could not update the selected season.');})
        .finally(()=>{if(!controller.signal.aborted)setPreviousLoading(false);});
      return()=>controller.abort();
    },[visible,league.id,league.espn,team.id,requestedSeason,previousRetry]);

    const activeTeam = details?.team || team;
    const groupedStats = groupStatsByCategory(details?.stats);
    const rosterCount = details?.roster.reduce((sum, group) => sum + group.athletes.length, 0) ?? 0;
    const { playedGames, upcomingGames, liveGames } = scheduleWindow(details?.schedule || []);
    const lastGame = playedGames[0];
    const recentGames = [...liveGames, ...playedGames.slice(0, 4), ...upcomingGames.slice(0, 2)];
    const teamSignals = details?.leaders.length
        ? details.leaders.filter((row, index, all) => all.findIndex(other => other.label === row.label &&
            other.value === row.value && other.athlete === row.athlete) === index)
        : tidyStats(details?.stats || []).slice(0, 8);
    const sendTeamToIntel = () => {
        lastIntelStatus.current = null;
        const stats = (details?.stats || []).slice(0, 40).map((stat) => `${stat.category} / ${stat.label}: ${stat.value}${stat.rank ? ` (${stat.rank})` : ''}`);
        const roster = (details?.roster || []).map((group) => `${group.group}: ${group.athletes.slice(0, 14).map((athlete) => `${athlete.name}${athlete.position ? ` (${athlete.position})` : ''}`).join(', ')}`);
        const schedule = (requestedSeason ? selectedSchedule : recentGames).slice(0, 10).map((event) => `${formatScheduleDate(event.date)} ${event.name} ${event.result || ''} ${scheduleScoreText(event)} ${event.status}${event.statusDetail ? ` (${event.statusDetail})` : ''}`);
        const prompt = [
            `Run a sports intelligence deep dive on team: ${activeTeam.name}.`,
            `League: ${league.label} (${league.espn})`,
            `Record/standing: ${activeTeam.recordSummary || 'n/a'} / ${activeTeam.standingSummary || 'n/a'}`,
            `Venue: ${activeTeam.venue || 'n/a'}`,
            `Roster count: ${rosterCount}`,
            '',
            'Team statistics (independent of schedule season):',
            compactLines(stats),
            '',
            'Current roster groups:',
            compactLines(roster),
            '',
            `Schedule samples (${selectedScheduleSeasonYear} ${scheduleSeasonMode} season view):`,
            compactLines(schedule),
            '',
            'Intel Search task: verify current team form, injuries, transfers/trades, tactical identity, depth chart risks, market/media narratives, and next-game implications. Return an evidence-backed team dossier with assumptions and confidence.',
        ].join('\n');

        const sessionId = startSportsIntelJob({
            title: activeTeam.name,
            prompt,
            onStatus: (update) => {
                setIntelStatus(update);
                if (lastIntelStatus.current !== update.status) {
                    triggerIntelBridgeHaptic(update);
                    lastIntelStatus.current = update.status;
                }
            },
        });
        setIntelSessionId(sessionId);
    };

    return (
        <div className="sports-detail-overlay flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Team details">
            {selectedAthlete && <AthleteDetailModal key={selectedAthlete.id} league={league} athlete={selectedAthlete} team={{ id: activeTeam.id, name: activeTeam.name }} onClose={() => setSelectedAthlete(null)} />}
            <div className="ge-card sports-detail-dialog sports-team flex flex-col overflow-hidden" inert={Boolean(selectedAthlete)}>
                <div className="relative p-6 border-b border-(--ge-hair) overflow-hidden">
                    <button onClick={onClose} aria-label="Close team details" className="ge-btn ge-btn-small absolute top-4 right-4 z-10 !px-2"><X className="w-4 h-4"/></button>
                    <div className="sports-person-head flex items-center gap-5">
                        <TeamBadge src={activeTeam.logo} name={activeTeam.name} size="lg" />
                        <div className="min-w-0 flex-1">
                            <div className="text-xs text-(--ge-ink-3)">{league.label} team</div>
                            <h2 className="mt-0.5 text-2xl font-semibold text-(--ge-ink) break-words [letter-spacing:var(--ge-display-tracking)]">{activeTeam.name}</h2>
                            <div className="mt-1.5 flex flex-wrap gap-x-2 text-xs text-(--ge-ink-3)">
                                {[activeTeam.recordSummary ? `Record ${activeTeam.recordSummary}` : '', activeTeam.standingSummary || '', activeTeam.venue || ''].filter(Boolean).map((fact, index) => <span key={fact} className={index ? "before:mr-2 before:text-(--ge-ink-3) before:content-['·']" : 'text-(--ge-ink-2)'}>{fact}</span>)}
                            </div>
                        </div>
                        <div className="mr-10 flex flex-col gap-2 shrink-0">
                            <button type="button" className="ge-btn ge-btn-small" onClick={()=>openAlerts({sportsRule:{seed:{name:`${activeTeam.name} results`, endpoint:sportsLeagueEndpoint(league),teamId:activeTeam.id,teamLabel:activeTeam.name.slice(0,160),condition:'final'}}})}>Alert me</button>
                            <button onClick={sendTeamToIntel} type="button" className="ge-btn ge-btn-small ge-btn-primary">
                                Research this team
                            </button>
                            <MemoryLink receipt={teamSource?.memory} objectId={teamSource?.memoryObjectId} label={activeTeam.name} />
                            {activeTab!=='roster'&&<SportsGraphButton kind="team" endpoint={league.espn} id={team.id}
                                receipt={teamSource?.memory}
                                slot={activeTab==='schedule'?(requestedSeason?'schedule-'+requestedSeason:'schedule'):activeTab==='stats'?'statistics':'profile'}
                                disabled={loading||!!issue||(activeTab==='schedule'&&seasonMismatch)}/>}
                            {intelSessionId && (
                                <button onClick={() => openSportsIntelModal(openWindow, intelSessionId)} type="button" className="ge-btn ge-btn-small">
                                    Open Intel
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                <div className="sports-person-tabs flex border-b border-(--ge-hair) bg-transparent">
                    {[
                        ['overview', Target, 'Overview'],
                        ['roster', Users, 'Roster'],
                        ['stats', BarChart2, 'Stats'],
                        ['schedule', CalendarDays, 'Schedule'],
                    ].map(([id, Icon, label]) => (
                        <button key={id as string} type="button" aria-pressed={activeTab === id} onClick={() => {
                            setFocusedFixture('');
                            if (id !== 'schedule') setScheduleSeasonMode('current');
                            setActiveTab(id as typeof activeTab);
                        }} className={`flex-1 py-4 text-[11px] font-semibold transition-colors flex justify-center items-center ${(activeTab === id) ? 'text-[#9fc3e0] border-b-2 border-[#9fc3e0] [background:var(--ge-inset)]' : 'text-(--ge-ink-3) hover:text-(--ge-ink)'}`}>
                            {React.createElement(Icon as any, { className: 'w-3.5 h-3.5 mr-2' })}{label as string}
                        </button>
                    ))}
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-7 bg-transparent">
                    <IntelBridgeStatus update={intelStatus} compact onDismiss={() => setIntelStatus(null)} />
                    <SectionTimes checked={activeTab === 'schedule' ? scheduleDetails?.checkedAt : details?.checkedAt} />
                    {(issue || partial) && <div className="sports-check-issue" role="status">
                        {issue || (scheduleConflict ? 'Conflicting schedule entries were omitted. Check the source or retry.' : `Unavailable · ${partial}`)}
                        <button className="ge-btn ge-btn-small" type="button" disabled={loading} onClick={()=>requestedSeason?setPreviousRetry(n=>n+1):setRetry(n=>n+1)}>Retry</button>
                    </div>}
                    {loading && !details ? (
                        <div className="h-full flex items-center justify-center text-(--ge-ink-3) text-[11px] font-semibold animate-pulse">Loading the team…</div>
                    ) : details ? (
                        <div className="space-y-7">
                            {activeTab === 'overview' && (
                                <>
                                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                        <StatPill label="Record" value={details.team.recordSummary || activeTeam.recordSummary || 'Not listed'} />
                                        <StatPill label="Last game" value={lastGame ? `${lastGame.result || ''} ${scheduleScoreText(lastGame) || ''} ${lastGame.homeAway === 'away' ? 'at' : 'vs'} ${lastGame.opponent}`.trim() : 'None listed'} />
                                        <StatPill label="Next game" value={upcomingGames[0] ? `${upcomingGames[0].homeAway === 'away' ? 'at' : 'vs'} ${upcomingGames[0].opponent} · ${formatScheduleDate(upcomingGames[0].date)}` : 'None listed'} />
                                        <StatPill label="Roster" value={partial?.includes("roster") ? "Unavailable" : `${rosterCount} ${rosterCount === 1 ? 'player' : 'players'}`} />
                                    </div>
                                    <TeamForm games={playedGames} onSelect={id => {
                                        setScheduleSeasonMode('current');
                                        setFocusedFixture(id);
                                        setActiveTab('schedule');
                                    }} />
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                                        <div className="ge-card p-5">
                                            <h3 className="mb-4 flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-2)"><Target className="w-3.5 h-3.5 text-[#9fc3e0]" /> Key team figures</h3>
                                            <div className="grid grid-cols-2 gap-3">
                                                {teamSignals.map((stat, index) => <StatPill key={index} label={stat.label} value={stat.value} rank={(stat as any).athlete} />)}
                                            </div>
                                        </div>
                                        <div className="ge-card p-5">
                                            <h3 className="mb-4 flex items-center gap-2 text-[11px] font-semibold text-(--ge-ink-2)"><CalendarDays className="w-3.5 h-3.5 text-[#9fc3e0]" /> Recent results and next games</h3>
                                            <div className="space-y-2">
                                                {recentGames.map((event) => (
                                                    <div key={event.id} className="flex items-center justify-between gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                                                        <div className="min-w-0">
                                                            <div className="text-xs font-semibold text-(--ge-ink-2) break-words">{event.opponent}</div>
                                                            <div className="text-[11px] text-(--ge-ink-3)">{formatScheduleDate(event.date)} · {event.homeAway === 'away' ? 'Away' : event.homeAway === 'home' ? 'Home' : 'Neutral'} · {/final/i.test(event.status) ? 'Final' : /scheduled|pre/i.test(event.status) ? 'Scheduled' : event.status}</div>
                                                        </div>
                                                        <div className="text-right">
                                                            <div className="font-mono text-xs font-semibold text-(--ge-ink)">{event.result} {scheduleScoreText(event) || (/scheduled/i.test(event.status) ? 'Upcoming' : 'Score unavailable')}</div>
                                                            {!/final/i.test(event.status) && <div className="mt-0.5 text-[11px] text-(--ge-ink-3)">{/tbd/i.test(event.statusDetail || '') ? 'Time not set' : formatScheduleTime(event.date)}</div>}
                                                        </div>
                                                    </div>
                                                ))}
                                                {!recentGames.length && <EmptyTelemetry label={details.schedule.length ? 'See Schedule for fixtures without a confirmed time or result.' : 'Schedule unavailable'} />}
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}

                            {activeTab === 'roster' && (
                                <div className="space-y-6">
                                    {details.roster.map((group) => (
                                        <div key={group.group} className="ge-card overflow-hidden">
                                            <div className="px-5 py-4 border-b border-(--ge-hair) [background:var(--ge-inset)] text-sm font-semibold text-(--ge-ink-2)">{group.group.charAt(0).toUpperCase() + group.group.slice(1)} <span className="font-normal text-(--ge-ink-3)">· {group.athletes.length} {group.athletes.length === 1 ? 'player' : 'players'}</span></div>
                                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 p-4">
                                                {group.athletes.map((athlete) => (
                                                    <button key={athlete.id || athlete.name} onClick={() => setSelectedAthlete(athlete)} className="flex items-center gap-3 rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3 text-left hover:border-(--ge-hair) hover:bg-white/[0.06] transition-all">
                                                        <div className="w-12 h-12 rounded-xl [background:var(--ge-inset)] border border-(--ge-hair) overflow-hidden flex items-center justify-center shrink-0">
                                                            {athlete.headshot ? <img src={athlete.headshot} loading="lazy" decoding="async" fetchPriority="low" className="w-full h-full object-cover" alt={athlete.name}/> : <User className="w-5 h-5 text-(--ge-ink-3)" />}
                                                        </div>
                                                        <div className="min-w-0 flex-1">
                                                            <div className="text-xs font-semibold text-(--ge-ink) break-words">{athlete.name}</div>
                                                            <div className="mt-0.5 text-xs text-(--ge-ink-3)">{[athlete.jersey ? `#${athlete.jersey}` : '', athlete.position || '', athlete.age ? `age ${athlete.age}` : ''].filter(Boolean).join(' · ')}</div>
                                                            <div className="text-[11px] text-(--ge-ink-3) break-words">{[athlete.height, athlete.weight, athlete.status && !/active/i.test(athlete.status) ? athlete.status : ''].filter(Boolean).join(' · ')}</div>
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                    {!details.roster.length && <EmptyTelemetry label="Roster unavailable" />}
                                </div>
                            )}

                            {activeTab === 'stats' && (
                                Object.keys(groupedStats).length > 0 ? (
                                    Object.entries(groupedStats).map(([category, stats]) => (
                                        <section key={category} className="ge-card mb-5 px-5 pb-3 pt-4">
                                            <h3 className="mb-1 text-sm font-semibold text-(--ge-ink-2)">{category}</h3>
                                            {/* A statistics sheet: the full name, the figure, and the league rank when the provider gives one. */}
                                            <dl className="grid grid-cols-1 md:grid-cols-2 md:gap-x-10">
                                                {stats.map((stat, index) => (
                                                    <div key={`${stat.label}-${index}`} className="flex items-baseline justify-between gap-4 border-b border-(--ge-hair) py-2 text-[13px]">
                                                        <dt className="min-w-0 break-words text-(--ge-ink-3)" title={(stat as { short?: string }).short ? `${stat.label} (${(stat as { short?: string }).short})` : stat.label}>{stat.label}</dt>
                                                        <dd className="flex shrink-0 items-baseline gap-2 font-semibold tabular-nums text-(--ge-ink)">{stat.value}{stat.rank && <span className="text-[11px] font-normal text-(--ge-ink-3)">{stat.rank}</span>}</dd>
                                                    </div>
                                                ))}
                                            </dl>
                                        </section>
                                    ))
                                ) : <EmptyTelemetry label="Team statistics unavailable" />
                            )}

                            {activeTab === 'schedule' && (
                                <div className="ge-card overflow-hidden">
                                    <div className="flex flex-col gap-4 border-b border-(--ge-hair) [background:var(--ge-inset)] p-4 lg:flex-row lg:items-center lg:justify-between">
                                        <div>
                                            <h3 className="flex items-center gap-2 text-[11px] font-semibold text-[#9fc3e0]">
                                                <CalendarDays className="h-3.5 w-3.5" /> Schedule
                                            </h3>
                                            <p className="mt-1 text-xs text-(--ge-ink-3)">
                                                {seasonMismatch ? `Requested ${requestedSeason}. ESPN supplied ${scheduleDetails?.seasonYear}.` :
                                                    scheduleDetails ? `${scheduleDetails.seasonYear || 'Season unconfirmed'} · Local time` : 'Checking season…'}
                                                {!!scheduleDetails?.scheduleOmitted && !seasonMismatch &&
                                                    ` · ${scheduleDetails.scheduleOmitted} ${scheduleDetails.scheduleOmitted === 1 ? 'entry' : 'entries'} omitted`}
                                            </p>
                                        </div>
                                        <div className="flex rounded-xl border border-(--ge-hair) bg-transparent p-1">
                                            {[
                                                ['current', 'This season'],
                                                ['previous', 'Last season'],
                                            ].map(([mode, label]) => (
                                                <button
                                                    key={mode}
                                                    type="button"
                                                    disabled={mode === 'previous' && !details.seasonYear}
                                                    aria-pressed={scheduleSeasonMode === mode}
                                                    onClick={() => { setFocusedFixture(''); setScheduleSeasonMode(mode as 'current' | 'previous'); }}
                                                    className={`rounded-lg px-3 py-2 text-[11px] font-semibold transition-colors ${scheduleSeasonMode === mode ? '[background:var(--ge-inset)] text-(--ge-accent) border border-(--ge-hair)' : 'border border-transparent text-(--ge-ink-3) hover:bg-white/[0.06] hover:text-(--ge-ink-2)'}`}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    {selectedSchedule.length ? selectedSchedule.map((event) => {
                                        const score = scheduleScoreText(event);
                                        return (
                                            <div key={event.id} tabIndex={-1} ref={event.id === focusedFixture ? fixtureRef : undefined}
                                                data-chosen={event.id === focusedFixture || undefined}
                                                className="sports-fixture grid grid-cols-1 gap-3 border-b border-(--ge-hair) p-4 last:border-0 hover:bg-white/[0.06] transition-colors md:grid-cols-[150px_1fr_150px] md:items-center">
                                                <div>
                                                    <div className="text-[11px] font-mono font-semibold text-(--ge-ink-2)">{formatScheduleDate(event.date)}</div>
                                                    <div className="mt-1 text-[11px] text-(--ge-ink-3)">{/tbd/i.test(event.statusDetail || '') ? 'Time not set' : formatScheduleTime(event.date)}</div>
                                                </div>
                                                <div className="flex items-center gap-3 min-w-0">
                                                    {event.opponentLogo && <img src={event.opponentLogo} loading="lazy" decoding="async" fetchPriority="low" className="w-9 h-9 object-contain" alt={event.opponent}/>}
                                                    <div className="min-w-0">
                                                        <div className="text-sm font-semibold text-(--ge-ink) break-words">{event.opponent}</div>
                                                        <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-(--ge-ink-3)">
                                                            {event.homeAway && <span>{event.homeAway === 'away' ? 'Away' : event.homeAway === 'home' ? 'Home' : event.homeAway}</span>}
                                                            {event.name?.trim().length > 1 && event.name !== "Event" && !event.name.includes(event.opponent) && <span>{event.name}</span>}
                                                            {event.venue && <span className="break-words">{event.venue}</span>}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="text-left md:text-right">
                                                    <div className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${event.status === 'FINAL' ? 'border-(--ge-hair) [background:var(--ge-inset)] text-[#9fc3e0]' : event.status === 'LIVE' ? 'border-red-500/25 bg-red-500/10 text-red-300' : 'border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-accent)'}`}>
                                                        {event.status}
                                                    </div>
                                                    <div className="mt-2 font-mono text-sm font-semibold text-(--ge-ink)">{event.result ? `${event.result} ` : ''}{score || (/postponed|cancel/i.test(event.statusDetail || '') ? event.statusDetail : '')}</div>
                                                    {score && event.statusDetail && /OT|SO|AET|PEN/i.test(event.statusDetail) && <div className="mt-0.5 text-[11px] text-(--ge-ink-3)">{event.statusDetail}</div>}
                                                </div>
                                            </div>
                                        );
                                    }) : <EmptyTelemetry label={loading ? 'Checking schedule…' : seasonMismatch ? 'No verified games for the requested season.' : 'Schedule unavailable'} />}
                                </div>
                            )}
                        </div>
                    ) : (
                        <EmptyTelemetry label="Team detail unavailable" />
                    )}
                </div>
            </div>
        </div>
    );
};

export const SportsDetailModal = ({ match:selected, onClose, day }: { match: Match, onClose: () => void, day?:string }) => {
    const visible=useSportsVisible();
    const [failure, setFailure] = useState(false);
    const [retry,setRetry] = useState(0);
    useEscapeToClose(onClose);
    const openWindow = useAppStore((state) => state.openWindow);
    const [details, setDetails] = useState<any>({});
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<'stats' | 'lineups' | 'leaders' | 'media'>('stats');
    const [selectedAthlete, setSelectedAthlete] = useState<SportsAthleteProfile | null>(null);
    const [intelStatus, setIntelStatus] = useState<IntelBackgroundJobStatusUpdate | null>(null);
    const [intelSessionId, setIntelSessionId] = useState<string | null>(null);
    const lastIntelStatus = useRef<IntelBackgroundJobStatusUpdate['status'] | null>(null);

    useEffect(() => {
        if(!visible)return;
        const controller = new AbortController();
        const load = async () => {
            setLoading(true);
            setFailure(false);
            setDetails({});
            try {
                if (!selected.league) throw Error('League unavailable.');
                const d = await fetchSportsMatchDetails(selected.id, selected.league, controller.signal,day||undefined);
                if (controller.signal.aborted) return;
                if (d?.match?.id!==selected.id || d.match.league!==selected.league ||
                    Boolean(d.match.race)!==Boolean(selected.race) ||
                    (!selected.race&&(!d.match.home||!d.match.away||
                        (selected.home.id&&d.match.home.id!==selected.home.id)||
                        (selected.away.id&&d.match.away.id!==selected.away.id))) ||
                    (d.observation?.endpoint && selected.observation?.endpoint && d.observation.endpoint!==selected.observation.endpoint)
                    || (d.match.observation?.checkedAt && selected.observation?.checkedAt &&
                        Date.parse(d.match.observation.checkedAt)<Date.parse(selected.observation.checkedAt) &&
                        (d.match.status!==selected.status || d.match.home.score!==selected.home.score || d.match.away.score!==selected.away.score))) {
                    throw Error('This summary does not match the selected event.');
                }
                setDetails(d);
            } catch {
                if (!controller.signal.aborted) setFailure(true);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        };
        load();
        return () => controller.abort();
    }, [visible,selected,day,retry]);

    const match:Match=details?.match||selected;
    const probabilityModel = details?.probabilityModel || {
        home: Number(details?.probability ?? 50),
        away: 100 - Number(details?.probability ?? 50),
        source: 'baseline',
        detail: 'Baseline model.',
    };
    const homeProbability = Math.max(0, Math.min(100, Math.round(probabilityModel.home ?? 50)));
    const awayProbability = Math.max(0, Math.min(100, Math.round(probabilityModel.away ?? 100 - homeProbability)));
    const tieProbability = probabilityModel.tie;
    const probabilityPresentation=sportsProbabilityPresentation(probabilityModel);
    const sendMatchToIntel = () => {
        lastIntelStatus.current = null;
        const context = [
            `League: ${match.league || 'active league'}`,
            `Venue: ${details?.gameInfo?.venue?.fullName || match.venue}`,
            `Status: ${match.status} / ${match.statusDetail}`,
        ];
        const buildPrompt = () => {
            const {race} = match;
            if (race) return [
                `Research the race ${match.name}.`,
                ...context,
                `Race session: ${race.session || 'unavailable'}`,
                `Order: ${race.order.map(row => `${row.position}. ${row.name}`).join(', ') || 'unavailable'}`,
                '',
                'Intel Search task: verify race context, results, source contradictions and uncertainty. Produce an evidence-backed race intelligence report.',
            ].join('\n');

            const teamStats = (details?.stats || []).map((teamStat: any) => {
                const stats = (teamStat.statistics || []).slice(0, 16).map((stat: any) => `${stat.label || stat.name}: ${stat.displayValue}`).join(', ');
                return `${teamStat.team?.displayName || 'Team'}: ${stats}`;
            });
            const leaders = (details?.leaders || []).map((teamLeader: any) => {
                const rows = (teamLeader.leaders || []).flatMap((category: any) => (category.leaders || []).slice(0, 2).map((leader: any) => `${category.displayName || category.name}: ${leader.athlete?.displayName || leader.displayValue} (${leader.displayValue || leader.value || '-'})`));
                return `${teamLeader.team?.displayName || 'Team leaders'}: ${rows.join('; ')}`;
            });
            const plays = (details?.plays || []).slice(-12).map((play: any) => play.text || play.shortText || play.type?.text || 'Play update');
            const scoringEvents = (details?.scoringEvents || []).slice(-24).map((event: SportsScoringEvent) => {
                const actors = scoringActorText(event);
                return `${event.clock || event.period || 'time n/a'} ${event.teamName || ''} ${event.type}: ${event.label || event.text}${actors ? ` (${actors})` : ''} ${event.score ? `score ${event.score}` : ''}`.trim();
            });
            const odds = (details?.odds || []).slice(0, 4).map((item: any) => `${item.provider?.name || 'Odds'}: ${item.details || 'line n/a'}, O/U ${item.overUnder ?? 'n/a'}, spread ${item.spread ?? 'n/a'}`);
            return [
                `Run a sports intelligence deep dive on game/event: ${match.name}.`,
                ...context,
                `Score: ${match.home.name} ${match.home.score} - ${match.away.score} ${match.away.name}`,
                probabilityPresentation.available?`${probabilityPresentation.label}: ${homeProbability}% ${match.home.name}, ${awayProbability}% ${match.away.name}${tieProbability ? `, ${tieProbability}% draw` : ''}. ${probabilityPresentation.note}`:'Win probability: unavailable; do not treat the fallback 50/50 baseline as evidence.',
                `Probability source: ${probabilityModel.source || 'n/a'} / ${probabilityModel.detail || 'n/a'}`,
                '',
                'Team boxscore telemetry:',
                compactLines(teamStats),
                '',
                'Leaders:',
                compactLines(leaders),
                '',
                'Market/odds signals:',
                compactLines(odds),
                '',
                'Scoring/key event ledger:',
                compactLines(scoringEvents),
                '',
                'Recent play/event log:',
                compactLines(plays),
                '',
                'Intel Search task: verify match context, injury impact, tactical matchup, betting/market consensus, momentum, source contradictions, and prediction factors. Produce an evidence-backed game intelligence report.',
            ].join('\n');
        };
        const prompt = buildPrompt();

        const sessionId = startSportsIntelJob({
            title: match.name,
            prompt,
            onStatus: (update) => {
                setIntelStatus(update);
                if (lastIntelStatus.current !== update.status) {
                    triggerIntelBridgeHaptic(update);
                    lastIntelStatus.current = update.status;
                }
            },
        });
        setIntelSessionId(sessionId);
    };

    return (
        <div className="sports-detail-overlay flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Game details">
            {selectedAthlete && <AthleteDetailModal key={selectedAthlete.id} league={{ id: match.league || 'NFL', label: match.league || 'League', espn: match.league || 'NFL' }} athlete={selectedAthlete} team={(selectedAthlete as { team?: { id: string; name: string } }).team || null} onClose={() => setSelectedAthlete(null)} />}
            <div className="ge-card sports-detail-dialog flex flex-col overflow-hidden relative" inert={Boolean(selectedAthlete)}>
                {/* Header */}
                <div className="sports-match-hero">
                    <div className="sports-match-actions">
                        {(match.observation?.endpoint||match.league)&&<button type="button" className="ge-btn ge-btn-small" onClick={()=>openAlerts({sportsRule:{seed:{name:match.name.slice(0,80),endpoint:match.observation?.endpoint||sportsLeagueEndpoint(match.league!),eventId:match.id,eventLabel:match.name.slice(0,160),day:day||undefined,condition:'final'}}})}>Alert me</button>}
                        <button onClick={sendMatchToIntel} type="button" className="ge-btn ge-btn-small ge-btn-primary">{match.race ? 'Research this race' : 'Research this game'}</button>
                        {intelSessionId && <button onClick={() => openSportsIntelModal(openWindow, intelSessionId)} type="button" className="ge-btn ge-btn-small">Open Intel</button>}
                        <span />
                        <MemoryLink receipt={match.memory} objectId={match.memoryObjectId} label={match.race ? match.race.name : `${match.away.name} at ${match.home.name}`} />
                        <SportsGraphButton kind="match" endpoint={details?.match?.observation?.endpoint} id={selected.id}
                            receipt={details?.match?.memory} disabled={loading||failure}/>
                        <button onClick={onClose} aria-label="Close game details" className="ge-btn ge-btn-small !px-2"><X className="h-4 w-4" aria-hidden="true" /></button>
                    </div>
                    <MatchHero match={match} kind={leagueKind(match.league)} venue={details?.gameInfo?.venue?.fullName} />
                </div>

                {/* Navigation Tabs: a race has a result and news; a game also has rosters and leaders. */}
                <div className="sports-person-tabs flex border-b border-(--ge-hair) bg-transparent">
                    {(([['stats', match.race ? 'Result and sessions' : 'Analytics', BarChart2], ...(match.race ? [] : [['lineups', 'Roster', Users], ['leaders', 'Leaders', Activity]]), ['media', 'League news', Newspaper]]) as Array<[typeof activeTab, string, typeof BarChart2]>).map(([id, label, Icon]) => (
                        <button key={id} type="button" aria-pressed={activeTab === id} onClick={() => setActiveTab(id)} className={`flex flex-1 items-center justify-center gap-2 py-3.5 text-[12.5px] font-semibold transition-colors ${activeTab === id ? 'border-b-2 border-(--ge-hair) [background:var(--ge-inset)] text-(--ge-accent)' : 'text-(--ge-ink-3) hover:text-(--ge-ink)'}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</button>
                    ))}
                </div>

                {/* Content Area */}
                <div className="flex-1 overflow-y-auto bg-transparent p-8 custom-scrollbar">
                    <IntelBridgeStatus update={intelStatus} compact onDismiss={() => setIntelStatus(null)} />
                    {failure && <div role="status" className="sports-game-failure">
                        <span>Summary unavailable. Showing the selected scoreboard entry.</span>
                        <button type="button" className="ge-btn ge-btn-small" onClick={()=>setRetry(n=>n+1)}>Retry summary</button>
                    </div>}
                    {failure&&!details?.match&&!match.race?null:loading&&!details?.match&&!match.race?(
                        <div className="h-full flex items-center justify-center text-(--ge-ink-3) text-xs font-semibold animate-pulse">
                            Loading the game…
                        </div>
                    ) : (
                        <div className="max-w-5xl mx-auto">
                            {details?.fallback&&!match.race&&<p role="status" className="mb-6 rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100">There is no summary of this match now. The headlines below are about the league, not about this match.</p>}
                            {/* --- STATS VIEW --- */}
                            {activeTab === 'stats' && match.race && <RaceDetail race={match.race} />}
                            {activeTab === 'stats' && !match.race && (
                                <div className="space-y-8 animate-in fade-in">
                                    {/* Win Probability */}
                                    {probabilityModel.source==='score-final'?null:probabilityPresentation.available?<div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-6 shadow-lg">
                                        <h3 className="text-[11px] font-semibold text-(--ge-ink-3) mb-4 flex justify-between gap-4">
                                            <span>{probabilityPresentation.label}</span>
                                            <span className="text-(--ge-ink) text-right">{homeProbability}% {match.home.name} / {awayProbability}% {match.away.name}</span>
                                        </h3>
                                        <p className="mb-4 text-xs leading-relaxed text-(--ge-ink-3)">{probabilityPresentation.note}</p>
                                        <div className="h-4 bg-transparent rounded-full overflow-hidden flex relative border border-(--ge-hair)">
                                            <div className="h-full bg-[#6f93b0]" style={{ width: `${homeProbability}%` }}></div>
                                            {tieProbability ? <div className="h-full bg-slate-500" style={{ width: `${tieProbability}%` }}></div> : null}
                                            <div className="h-full bg-slate-600 flex-1"></div>
                                        </div>
                                        <div className="flex justify-between mt-2 text-[11px] font-semibold text-(--ge-ink-3)">
                                            <span>{match.home.name}</span>
                                            {tieProbability ? <span>Draw {tieProbability}%</span> : null}
                                            <span>{match.away.name}</span>
                                        </div>
                                    </div>:<EmptyTelemetry label="No win probability available"/>}

                                    {!(match.status === 'SCHEDULED' && !details.scoringEvents?.length) && <ScoringLedger events={details.scoringEvents || []} scoreOrder={`${match.away.name} – ${match.home.name}`} />}

                                    {/* Team Comparison Stats */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                        {details.stats?.map((teamStat: any, idx: number) => (
                                            <div key={idx} className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-6 shadow-lg">
                                                <div className="flex items-center gap-3 mb-6 border-b border-(--ge-hair) pb-4">
                                                    {teamStat.team.logo && <img src={teamStat.team.logo} loading="lazy" decoding="async" fetchPriority="low" className="w-8 h-8 object-contain" alt={teamStat.team.displayName}/>}
                                                    <h3 className="font-semibold text-(--ge-ink) text-sm">{teamStat.team.displayName}</h3>
                                                </div>
                                                <div className="space-y-4">
                                                    {teamStat.statistics?.slice(0, 8).map((stat: any, sIdx: number) => (
                                                        <div key={sIdx}>
                                                            <div className="flex justify-between text-[11px] text-(--ge-ink-3) mb-2">
                                                                <span>{stat.label || stat.name}</span>
                                                                <span className="text-(--ge-ink) font-mono font-semibold text-xs">{stat.displayValue}</span>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                                        <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-6 shadow-lg">
                                            <h3 className="text-[11px] font-semibold text-[#9fc3e0] mb-4 flex items-center"><Target className="w-3.5 h-3.5 mr-2"/> Betting lines</h3>
                                            <div className="space-y-3">
                                                {(details.odds || []).slice(0, 4).map((odds: any, index: number) => (
                                                    <div key={index} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                                                        <div className="flex justify-between gap-3 text-xs font-semibold text-(--ge-ink)">
                                                            <span>{odds.provider?.name || 'Odds Provider'}</span>
                                                            <span className="font-mono text-(--ge-accent)">{odds.details || 'Line n/a'}</span>
                                                        </div>
                                                        <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-(--ge-ink-3)">
                                                            <span>Total: <b className="text-(--ge-ink)">{odds.overUnder ?? '-'}</b></span>
                                                            <span>Spread: <b className="text-(--ge-ink)">{odds.spread ?? '-'}</b></span>
                                                            <span>{match.home.name}: <b className="text-(--ge-ink)">{moneyLine(odds.homeTeamOdds?.moneyLine)}</b></span>
                                                            <span>{match.away.name}: <b className="text-(--ge-ink)">{moneyLine(odds.awayTeamOdds?.moneyLine)}</b></span>
                                                        </div>
                                                    </div>
                                                ))}
                                                {(!details.odds || details.odds.length === 0) && <EmptyTelemetry label="Market odds unavailable" />}
                                            </div>
                                        </div>
                                        <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-6 shadow-lg">
                                            <h3 className="text-[11px] font-semibold text-(--ge-ink-2) mb-4 flex items-center"><Clock className="w-3.5 h-3.5 mr-2"/> Recent plays</h3>
                                            <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
                                                {(details.plays || []).slice(-10).reverse().map((play: any, index: number) => (
                                                    <div key={play.id || index} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                                                        <div className="text-xs font-semibold text-(--ge-ink-2)">{play.text || play.shortText || play.type?.text || 'Play update'}</div>
                                                        <div className="mt-1 text-[11px] text-(--ge-ink-3)">{[play.period?.displayValue || periodLabel(getSportKind({ id: match.league || '', label: '', espn: match.league || '' }), play.period?.number), play.clock?.displayValue].filter(Boolean).join(' ') || play.scoringType?.displayName || ''}</div>
                                                    </div>
                                                ))}
                                                {(!details.plays || details.plays.length === 0) && <EmptyTelemetry label="Play log unavailable" />}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* --- LINEUPS VIEW --- */}
                            {activeTab === 'lineups' && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 animate-in fade-in">
                                    {['home', 'away'].map((side) => (
                                        <div key={side} className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl overflow-hidden shadow-lg">
                                            <div className="p-4 border-b border-(--ge-hair) [background:var(--ge-inset)]">
                                                <h3 className="text-xs font-semibold text-(--ge-ink-2)">{side === 'home' ? match.home.name : match.away.name} <span className="font-normal text-(--ge-ink-3)">· {side === 'home' ? 'Home' : 'Away'}</span></h3>
                                                {details.rosters?.basis === 'boxscore' && <p className="mt-1 text-[11px] text-(--ge-ink-3)">Players with recorded statistics in this game; the provider lists no line-up.</p>}
                                            </div>
                                            <div className="divide-y divide-(--ge-hair)">
                                                {details.rosters?.[side]?.map((player: any, i: number) => (
                                                    <button key={i} type="button" onClick={() => player.id && setSelectedAthlete({ id: player.id, name: player.name, jersey: player.jersey, position: player.position, headshot: player.headshot, team: { id: side === 'home' ? match.home.id : match.away.id, name: side === 'home' ? match.home.name : match.away.name } } as SportsAthleteProfile)} className="w-full flex items-center p-3 hover:bg-white/[0.06] transition-colors group text-left">
                                                        <div className="w-8 h-8 bg-transparent rounded-full overflow-hidden mr-3 border border-(--ge-hair) shrink-0">
                                                            {player.headshot && <img src={player.headshot} loading="lazy" decoding="async" fetchPriority="low" className="w-full h-full object-cover" onError={(e:any) => e.target.style.display='none'}/>}
                                                        </div>
                                                        <div className="flex-1">
                                                            <div className="text-xs font-semibold text-(--ge-ink-2) group-hover:text-(--ge-ink)">{player.name}</div>
                                                            <div className="text-[11px] text-(--ge-ink-3) mt-0.5">{[player.jersey ? `#${player.jersey}` : '', player.position || ''].filter(Boolean).join(' · ')}</div>
                                                            {/* Some leagues name starters and some never do: where this list names any, an unnamed player says so. */}
                                                            {(typeof player.starter === 'boolean' || details.rosters[side].some((item: any) => typeof item.starter === 'boolean')) && <div className="mt-1 text-[11px] text-(--ge-ink-3)">{sportsStartingStatus(player.starter)}</div>}
                                                        </div>
                                                    </button>
                                                ))}
                                                {(!details.rosters?.[side] || details.rosters[side].length === 0) && (
                                                    <div className="p-8 text-center text-(--ge-ink-3) text-[11px]">{details.fallback?'Event summary unavailable; no roster or starting lineup was qualified.':'No roster members supplied; starting lineup and formation remain unknown.'}</div>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {/* --- LEADERS VIEW --- */}
                            {activeTab === 'leaders' && (
                                <div className="space-y-8 animate-in fade-in">
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                                        {(details.leaders || []).map((teamLeaders: any, index: number) => (
                                            <div key={teamLeaders.team?.id || index} className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl overflow-hidden shadow-lg">
                                                <div className="p-4 border-b border-(--ge-hair) [background:var(--ge-inset)] flex items-center gap-3">
                                                    {teamLeaders.team?.logo && <img src={teamLeaders.team.logo} loading="lazy" decoding="async" fetchPriority="low" className="w-8 h-8 object-contain" alt={teamLeaders.team.displayName}/>}
                                                    <div>
                                                        <h3 className="text-sm font-semibold text-(--ge-ink)">{teamLeaders.team?.displayName || 'Team Leaders'}</h3>
                                                    </div>
                                                </div>
                                                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                                                    {(teamLeaders.leaders || []).flatMap((category: any) =>
                                                        (category.leaders || []).slice(0, 3).map((leader: any, leaderIndex: number) => (
                                                            <div key={`${category.name}-${leaderIndex}`} className="rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-3">
                                                                <div className="text-[11px] font-semibold text-[#9fc3e0]">{category.displayName || category.name}</div>
                                                                <div className="mt-1 text-xs font-semibold text-(--ge-ink) break-words">{leader.athlete?.displayName || leader.displayValue || 'Leader'}</div>
                                                                <div className="mt-1 text-[11px] font-mono text-(--ge-ink-3)">{leader.displayValue || leader.value || '-'}</div>
                                                            </div>
                                                        ))
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                    {(details.injuries || []).length > 0 && (
                                        <div className="[background:var(--ge-inset)] border border-(--ge-hair) rounded-xl p-5">
                                            <h3 className="text-[11px] font-semibold text-amber-400 mb-4">Injuries and availability</h3>
                                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                                                {details.injuries.flatMap((team: any) => (team.injuries || []).map((injury: any, index: number) => (
                                                    <div key={`${team.team?.id}-${index}`} className="rounded-xl border border-amber-500/10 bg-amber-500/5 p-3">
                                                        <div className="text-xs font-semibold text-(--ge-ink)">{injury.athlete?.displayName || injury.athlete?.name || 'Athlete'}</div>
                                                        <div className="mt-1 text-[11px] text-amber-300">{injury.status || injury.type || 'Status unknown'}</div>
                                                        <div className="mt-2 text-[11px] text-(--ge-ink-3)">{injury.details?.detail || injury.detail || injury.comment || 'No detail available'}</div>
                                                    </div>
                                                )))}
                                            </div>
                                        </div>
                                    )}
                                    {(!details.leaders || details.leaders.length === 0) && (!details.injuries || details.injuries.length === 0) && <EmptyTelemetry label="Leader and availability data unavailable" />}
                                </div>
                            )}

                            {/* --- MEDIA VIEW --- */}
                            {activeTab === 'media' && details && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 animate-in fade-in">
                                    <div className="space-y-4 col-span-2">
                                        <p className="mb-4 text-xs text-(--ge-ink-3)">{match.race?"The provider's news for this league.":details.fallback?'League headlines, not linked to this game.':(details.news||[]).some((article:any)=>[match.home,match.away].some((team:any)=>`${article.headline||''} ${article.description||''}`.toLowerCase().includes(String(team?.name||'').toLowerCase().split(' ').pop()||'\u0000')))?"The provider's news for this league; stories that name either team come first.":"The provider's news for this league. None of these stories names either team."}</p>
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                            {/* The provider's news for the league: stories naming either team first, tagged with the team they name. */}
                                            {[...(details.news||[])].map((article:any)=>({article,names:[match.home,match.away].filter((team:any)=>{const text=`${article.headline||''} ${article.description||''}`.toLowerCase(),nick=String(team?.name||'').split(' ').pop()?.toLowerCase()||'';return Boolean(team?.name)&&(text.includes(String(team.name).toLowerCase())||(nick.length>3&&new RegExp(`\\b${nick.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\b`).test(text)));}).map((team:any)=>String(team.name))}))
                                             .sort((a,b)=>b.names.length-a.names.length).map(({article,names}, i:number) => (
                                                <button key={i} type="button" onClick={() => openSportsArticleInReader(useAppStore.getState().openWindow, article)} className="block p-4 [background:var(--ge-inset)] rounded-xl hover:bg-white/[0.06] border border-(--ge-hair) hover:border-(--ge-hair) transition-all group shadow-md flex flex-col justify-between text-left">
                                                    <div>
                                                        {names.length>0&&<span className="mb-1.5 inline-block rounded border border-(--ge-hair) px-1.5 py-0.5 text-[11px] text-(--ge-ink-3)">Names {names.join(' and ')}</span>}
                                                        <h4 className="text-xs font-semibold text-(--ge-ink-2) group-hover:text-[#9fc3e0] mb-2">{article.headline}</h4>
                                                        {article.description && article.description.trim() !== String(article.headline||'').trim() && <p className="text-[11px] text-(--ge-ink-3) leading-relaxed">{article.description}</p>}
                                                    </div>
                                                    <div className="text-[11px] text-(--ge-ink-3) mt-4">{article.byline}</div>
                                                </button>
                                            ))}
                                        </div>
                                        {(!details.news || details.news.length === 0) && <div className="text-(--ge-ink-3) text-[11px] p-4">No related news articles.</div>}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export interface SportsProps {
    onResearchContext?(context:SportsDeskContext):void;
}

/** League, team, player, table and score tooling inside Global Feed; the news itself stays with Global Feed. */
export default function Sports({ onResearchContext }: SportsProps) {
    const openWindow = useAppStore((state) => state.openWindow);
    const setSportsNews = useNewsStore((state) => state.setSportsNews);
    const [leagues, setLeagues] = useState(() => [...DEFAULT_LEAGUES, ...readAddedLeagues()]);
    const [place] = useState(readPlace);
    const [activeLeague, setActiveLeague] = useState<{id: string, label: string, espn: string}>(() => [...DEFAULT_LEAGUES, ...readAddedLeagues()].find((league) => league.id === place.league) || { id: 'HOME', label: 'Global Home', espn: 'all' });
    const [day,setDay]=useState<string|null>(null);
    const [selectedMatch,setSelectedMatch]=useState<Match|null>(null);
    const [matchDay,setMatchDay]=useState<string|null>(null);
    const [selectedTeam,setSelectedTeam]=useState<SportsTeamProfile|null>(null);
    const [viewMode,setViewMode]=useState<SportsView>(()=>place.view||'matches');
    const visible=useSportsVisible(),endpoint=activeLeague.espn,home=activeLeague.id==='HOME';
    const selectedDay=viewMode==='matches'&&!home?day:null;
    // Headline context is independent: load headlines first, and use the
    // directory / current scoreboard only for the team-related panels shown.
    const headlines=useSportsResource(sportsResourceKey('headlines',endpoint),visible&&viewMode==='hub',signal=>fetchSportsNewsResource(activeLeague,signal));
    const directory=useSportsResource(sportsResourceKey('teams',endpoint),visible&&!home&&(viewMode==='teams'||viewMode==='hub'),signal=>fetchSportsDirectory(activeLeague,signal));
    const table=useSportsResource(sportsResourceKey('standings',endpoint),visible&&!home&&viewMode==='standings',signal=>fetchSportsTable(activeLeague,signal));
    const teams=directory.snapshot?.data||EMPTY_TEAMS,standings=table.snapshot?.data||EMPTY_STANDINGS;
    const newsData=headlines.snapshot?.data||EMPTY_NEWS;
    const relatedGames=React.useMemo(()=>!home&&[...newsData.headlines,...newsData.news].some(article=>teamsNamed(article.title+' '+article.summary,teams,1).length>0),[home,newsData,teams]);
    const scoreboard=useSportsResource(sportsResourceKey('scoreboard',endpoint,selectedDay),visible&&(viewMode==='matches'||viewMode==='hub'&&relatedGames),signal=>fetchSportsScores(activeLeague,selectedDay,signal));
    const matches=scoreboard.snapshot?.data||EMPTY_MATCHES;
    const primary=viewMode==='hub'?headlines:viewMode==='matches'?scoreboard:viewMode==='teams'?directory:table;
    const loading=primary.loading,newsLoading=headlines.loading,contentFetchError=primary.error||'';
    const refreshContent=()=>{
        if(viewMode==='matches')scoreboard.refresh();
        else if(viewMode==='standings'&&!home)table.refresh();
        else if(viewMode==='teams'&&!home)directory.refresh();
        else if(viewMode==='hub'){headlines.refresh();if(!home){directory.refresh();if(relatedGames)scoreboard.refresh();}}
    };
    const openMatch=(match:Match,date:string|null)=>{
        setMatchDay(date);setSelectedMatch({...match,league:match.league||sportsLeagueToken(activeLeague)});
    };
    const selectDay=(value:string|null)=>{if(value&&!calendarDay(value))return;setDay(value);setSelectedMatch(null);setMatchDay(null);};
    useEffect(()=>{if(visible)onResearchContext?.(selectedSportsContext(activeLeague.id,selectedMatch,selectedTeam,selectedMatch?matchDay:selectedDay));},[visible,activeLeague.id,selectedMatch,selectedTeam,selectedDay,matchDay,onResearchContext]);
    useEffect(()=>{try{sessionStorage.setItem(PLACE_KEY,JSON.stringify({league:activeLeague.id,view:viewMode}));}catch{/* The selection remains local to this visit. */}},[activeLeague.id,viewMode]);
    useEffect(()=>{
      if(!visible||viewMode!=='hub'||!headlines.snapshot)return;
      const feed=headlines.snapshot.data;
      const articleTimes=headlines.snapshot.checks.flatMap(check=>check.checkedAt?[Date.parse(check.checkedAt)]:[]).filter(Number.isFinite);
      setSportsNews(normalizeSportsFeedArticles([...feed.news,...feed.headlines,...feed.videos]),articleTimes.length?Math.max(...articleTimes):undefined);
    },[visible,viewMode,headlines.snapshot,setSportsNews]);
    const [headlineAthlete, setHeadlineAthlete] = useState<{ athlete: SportsAthleteProfile; team: { id: string; name: string } | null } | null>(null);
    const forYouKeywords = useForYouStore((state) => state.sports.keywords);
    const forYouLeagueIds = useForYouStore((state) => state.sports.leagueIds);
    const setForYouKeywords = useForYouStore((state) => state.setSportsKeywords);
    const setForYouLeagueIds = useForYouStore((state) => state.setSportsLeagueIds);
    const [showAddLeague, setShowAddLeague] = useState(false);
    const [newLeagueEspn, setNewLeagueEspn] = useState('');
    const [intelStatus, setIntelStatus] = useState<IntelBackgroundJobStatusUpdate | null>(null);
    const [intelSessionId, setIntelSessionId] = useState<string | null>(null);
    const lastIntelStatus = useRef<IntelBackgroundJobStatusUpdate['status'] | null>(null);
    const switchLeague=(league:typeof DEFAULT_LEAGUES[0])=>{
        if(activeLeague.espn===league.espn)return;
        setDay(null);setSelectedMatch(null);setMatchDay(null);setSelectedTeam(null);setHeadlineAthlete(null);
        setActiveLeague(league);
    };

    const groupedStandings: Record<string, Standing[]> = React.useMemo(() => {
        if (!standings.some(s => s.group)) return { 'League Table': standings };
        const groups = standings.reduce((acc, s) => {
            const group = s.group || 'General';
            if (!acc[group]) acc[group] = [];
            acc[group].push(s);
            return acc;
        }, {} as Record<string, Standing[]>);
        const sortedKeys = Object.keys(groups).sort();
        const sortedGroups: Record<string, Standing[]> = {};
        sortedKeys.forEach(k => sortedGroups[k] = groups[k]);
        return sortedGroups;
    }, [standings]);

    const handleAddLeague = (espn: string, label: string) => {
        const endpoint = espn.trim().toLowerCase();
        if (!/^[a-z0-9.-]+\/[a-z0-9.-]+$/.test(endpoint)) return;
        const known = leagues.find((league) => league.espn === endpoint);
        const newLeague = known || { id: endpoint.replace(/[^a-z0-9]+/g, '-').toUpperCase(), label: label || endpoint, espn: endpoint };
        if (!known) {
            setLeagues([...leagues, newLeague]);
            try { localStorage.setItem(LEAGUES_KEY, JSON.stringify([...readAddedLeagues(), newLeague].slice(-MAX_LEAGUES))); } catch { /* kept for this visit */ }
        }
        setNewLeagueEspn('');
        setShowAddLeague(false);
        switchLeague(newLeague);
    };
    const removeLeague = (id: string) => {
        setLeagues(leagues.filter((league) => league.id !== id));
        try { localStorage.setItem(LEAGUES_KEY, JSON.stringify(readAddedLeagues().filter((league) => league.id !== id))); } catch { /* gone for this visit */ }
        if (activeLeague.id === id) switchLeague({ id: 'HOME', label: 'Global Home', espn: 'all' });
    };

    const articlePool = React.useMemo(() => {
        const seen = new Set<string>();
        return [...newsData.news, ...newsData.headlines, ...newsData.videos].filter((article) => {
            const key = `${article.title}|${article.url}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }, [newsData]);

    const filteredNews = React.useMemo(() => [...articlePool].sort((a, b) => scoreSportsArticle(b) - scoreSportsArticle(a)), [articlePool]);

    const sportsForYouItems = React.useMemo(() => {
        const scored = articlePool
            .filter((article) => {
                const text = sportsTextBlob(article);
                const leagueText = `${article?.leagueId || ''} ${article?.category || ''}`.toUpperCase();
                const keywordMatch = forYouKeywords.some((keyword) => text.includes(keyword.toLowerCase()));
                const leagueMatch = forYouLeagueIds.some((leagueId) => leagueText.includes(leagueId.toUpperCase()) || text.includes(leagueId.toLowerCase()));
                return keywordMatch || leagueMatch;
            })
            .map((article) => ({
                article,
                score: scoreSportsArticle(article, forYouKeywords, forYouLeagueIds, activeLeague.id),
            }))
            .filter(({ score }) => score > 8)
            .sort((a, b) => b.score - a.score)
            .map(({ article }) => article);
        return scored;
    }, [activeLeague.id, articlePool, forYouKeywords, forYouLeagueIds]);

    const toggleForYouKeyword = (keyword: string) => {
        setForYouKeywords((current) => current.includes(keyword)
            ? current.filter((item) => item !== keyword)
            : [...current, keyword].slice(-6));
    };

    const toggleForYouLeague = (leagueId: string) => {
        setForYouLeagueIds((current) => current.includes(leagueId)
            ? current.filter((item) => item !== leagueId)
            : [...current, leagueId].slice(-8));
    };
    const sendMainSportsToIntel = () => {
        lastIntelStatus.current = null;
        const headlineLines = (viewMode==='hub'?filteredNews:[]).slice(0, 12).map((article, index) => `${index + 1}. ${article.title} (${article.source}) - ${article.summary}`);
        const matchLines = (viewMode==='matches'||viewMode==='hub'&&relatedGames?matches:[]).slice(0, 12).map((match) => `${match.name}: ${match.home.name} ${match.home.score} - ${match.away.score} ${match.away.name}; ${match.status} ${match.statusDetail}; venue ${match.venue}`);
        const standingLines = (viewMode==='standings'?standings:[]).slice(0, 18).map((standing) => `${standing.rank}. ${standing.team.name} ${standing.record}${standing.points ? `, ${standing.points} pts` : ''}${standing.group ? ` (${standing.group})` : ''}`);
        const teamLines = (viewMode==='teams'||viewMode==='hub'?teams:[]).slice(0, 18).map((team) => `${team.name} ${team.recordSummary || 'record n/a'} ${team.standingSummary || ''}`);
        const league = activeLeague.id === 'HOME' ? 'sports, across all leagues' : activeLeague.label;
        const shown = { hub: 'headlines', matches: 'scores', standings: 'standings', teams: 'teams' }[viewMode];
        const prompt = [
            selectedDay?`Review the provider scoreboard for ${league} on the requested day ${selectedDay}.`:`Review the selected ${shown} in ${league}.`,
            `I am looking at ${shown}${selectedDay?` for provider date ${selectedDay}; kickoff times shown locally`:''}.`,
            primary.snapshot?sportsSnapshotSummary(primary.snapshot.checks):'No qualified provider result is loaded for this view.',
            contentFetchError?'This refresh was unavailable; any displayed results are earlier observations.':'',
            '',
            'Headlines:',
            compactLines(headlineLines),
            '',
            'Scores:',
            compactLines(matchLines),
            '',
            'Teams:',
            compactLines(teamLines),
            '',
            'Standings:',
            compactLines(standingLines),
            '',
            'Please explain the selected evidence, its uncertainty and the relevant follow-up. Keep any separately researched current evidence distinct from the supplied selection.',
        ].join('\n');

        const sessionId = startSportsIntelJob({
            title: `${activeLeague.label}: ${selectedDay||shown}`,
            prompt,
            onStatus: (update) => {
                setIntelStatus(update);
                if (lastIntelStatus.current !== update.status) {
                    triggerIntelBridgeHaptic(update);
                    lastIntelStatus.current = update.status;
                }
            },
        });
        setIntelSessionId(sessionId);
    };

    return (
        <div className="sports-command-shell liquid-app-scope flex h-full flex-col overflow-hidden px-0 py-4 font-sans text-(--ge-ink)">
            {selectedMatch && <SportsDetailModal key={selectedMatch.league+'/'+selectedMatch.id+'/'+matchDay} match={selectedMatch} day={matchDay||undefined} onClose={()=>{setSelectedMatch(null);setMatchDay(null);}} />}
            {selectedTeam && <TeamDetailModal key={[activeLeague.espn, selectedTeam.id].join(":")} league={activeLeague} team={selectedTeam} onClose={() => setSelectedTeam(null)} />}
            {headlineAthlete && <AthleteDetailModal key={[activeLeague.espn, headlineAthlete.team?.id, headlineAthlete.athlete.id].join(":")} league={activeLeague} athlete={headlineAthlete.athlete} team={headlineAthlete.team} onClose={() => setHeadlineAthlete(null)} />}

            <div className="sb-head">
                <h2>{activeLeague.label}</h2>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="sports-view-switcher" aria-label="Sports data views">
                        {([['matches', 'Scores', 'Scoreboard', Grid], ['standings', 'Table', 'Standings', List], ['teams', 'Teams', 'Teams and players', Users], ['hub', 'Headlines', 'Headlines', Newspaper]] as const).map(([view, label, name, Icon]) => (
                            <button key={view} type="button" onClick={() => setViewMode(view)} className={viewMode === view ? 'is-active' : ''} aria-label={name} aria-pressed={viewMode === view}><Icon className="h-4 w-4" aria-hidden="true" /><span>{label}</span></button>
                        ))}
                    </div>
                    {!home&&<button type="button" className="sports-command-button" onClick={()=>openAlerts({sportsRule:{seed:{name:`${activeLeague.label} results`,endpoint:activeLeague.espn,condition:'final'}}})}>Alert me</button>}
                    <button onClick={refreshContent} disabled={home&&(viewMode==='teams'||viewMode==='standings')} className={`sports-icon-button ${loading ? 'is-active' : ''}`} aria-label="Refresh sports data"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}/></button>
                    <button onClick={sendMainSportsToIntel} disabled={!primary.snapshot} className="sports-command-button"><Activity className="h-4 w-4" />Research this league</button>
                    {intelSessionId && <button onClick={() => openSportsIntelModal(openWindow, intelSessionId)} type="button" className="ge-btn ge-btn-small">Open Intel</button>}
                </div>
            </div>
            {primary.snapshot&&<p className="px-1 mt-1 text-[11px] text-(--ge-ink-3)" role="status">{sportsSnapshotSummary(primary.snapshot.checks)}{loading?' · Checking selected view':''}</p>}
            {contentFetchError&&!(viewMode==='matches'&&selectedDay)&&<p role="status" className="sb-error">{contentFetchError}{primary.snapshot?' Showing the last available result for this view.':''}{primary.retryAt&&primary.retryAt>Date.now()?` Provider asked to pause until ${new Date(primary.retryAt).toLocaleTimeString()}.`:''} <button type="button" className="ge-btn ge-btn-small" onClick={refreshContent}>Try again</button></p>}


            {intelStatus && (
                <div className="relative z-10 shrink-0 px-1 pt-4">
                    <IntelBridgeStatus update={intelStatus} compact onDismiss={() => setIntelStatus(null)} />
                </div>
            )}

            <div className="sports-command-main relative z-10 min-h-0 flex-1 pt-5">
                {/* LEFT: League Navigation */}
                <aside className="sports-league-rail flex h-full min-h-0 flex-col overflow-hidden p-3">
                    <div className="custom-scrollbar flex min-h-0 flex-1 gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto lg:pb-0">
                        {[{id: 'HOME', label: 'Global Home', espn: 'all'}, ...leagues].map(l => (
                            <button key={l.id} onClick={() => switchLeague(l)} aria-pressed={activeLeague.id === l.id} className={`sports-league-button min-w-[150px] lg:min-w-0 ${activeLeague.id === l.id ? 'is-active' : ''}`}>
                                {l.label}
                            </button>
                        ))}
                        {activeLeague.id !== 'HOME' && !DEFAULT_LEAGUES.some((league) => league.id === activeLeague.id) && <button type="button" className="sb-remove" onClick={() => removeLeague(activeLeague.id)}>Remove {activeLeague.label}</button>}
                    </div>
                    {showAddLeague ? (
                        <form className="sb-add" onSubmit={(event) => { event.preventDefault(); const chosen = MORE_LEAGUES.find((item) => item.espn === newLeagueEspn); handleAddLeague(newLeagueEspn, chosen?.label || ''); }}>
                            <select aria-label="Competition to add" value={newLeagueEspn} onChange={(event) => setNewLeagueEspn(event.target.value)}>
                                <option value="">Choose a competition</option>
                                {MORE_LEAGUES.filter((item) => !leagues.some((league) => league.espn === item.espn)).map((item) => <option key={item.espn} value={item.espn}>{item.label}</option>)}
                            </select>
                            <div><button type="submit" className="ge-btn ge-btn-small" disabled={!newLeagueEspn}>Add</button><button type="button" className="ge-btn ge-btn-small" onClick={() => setShowAddLeague(false)}>Cancel</button></div>
                        </form>
                    ) : (
                        <button type="button" onClick={() => setShowAddLeague(true)} className="sports-league-button mt-3 !justify-center gap-2 text-(--ge-ink-3)">
                            <Plus className="h-3.5 w-3.5" /> Add league
                        </button>
                    )}
                </aside>

                {/* MAIN CONTENT AREA */}
                <main className="sports-command-scroll min-h-0 overflow-y-auto pb-12 custom-scrollbar">
                    {(
                        <div className="space-y-8 animate-in fade-in">
                            {/* --- HUB VIEW --- */}
                            {viewMode === 'hub' && (
                                <SportsHeadlines
                                    league={activeLeague}
                                    articles={filteredNews}
                                    matches={matches}
                                    teams={teams}
                                    loading={newsLoading}
                                    unavailable={!!headlines.error&&!headlines.snapshot}
                                    onOpenArticle={(article) => openSportsArticleInReader(openWindow, article)}
                                    onOpenTeam={(team) => setSelectedTeam(team)}
                                    onOpenMatch={match=>openMatch(match,null)}
                                    onOpenAthlete={(athlete, team) => setHeadlineAthlete({ athlete: athlete as SportsAthleteProfile, team })}
                                    after={<SportsForYouRail
                                        items={sportsForYouItems}
                                        keywords={forYouKeywords}
                                        leagueIds={forYouLeagueIds}
                                        leagues={leagues}
                                        onToggleKeyword={toggleForYouKeyword}
                                        onToggleLeague={toggleForYouLeague}
                                        onOpenArticle={(article) => openSportsArticleInReader(openWindow, article)}
                                    />}
                                />
                            )}

                            {/* --- MATCHES VIEW --- */}
                            {viewMode === 'matches' && (<>
                                <SportsScoreboard
                                    matches={matches}
                                    kind={sportKind(activeLeague.espn)}
                                    leagueLabel={activeLeague.id === 'HOME' ? '' : activeLeague.label}
                                    loading={scoreboard.loading}
                                    unavailable={!!scoreboard.error&&!scoreboard.snapshot}
                                    onRetryDay={day&&scoreboard.error?scoreboard.refresh:undefined}
                                    day={day}
                                    onDay={home?undefined:selectDay}
                                    onOpen={match=>openMatch(match,selectedDay)}
                                /></>
                            )}

                            {/* --- TEAMS VIEW --- */}
                            {viewMode === 'teams' && (
                                <div className="space-y-6">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
                                        <h3 className="text-sm font-semibold text-(--ge-ink-2)">{teams.length} {activeLeague.label} teams</h3>
                                        <p className="text-xs text-(--ge-ink-3)">Opened teams and players are kept in Unified Memory.</p>
                                    </div>
                                    {teams.length > 0 ? (
                                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                                            {teams.map((team) => (
                                                <button key={team.id} type="button" onClick={() => setSelectedTeam(team)} aria-label={`Open ${team.name}`} className="sports-card group relative py-4 pl-4 pr-10 text-left transition-colors hover:border-[var(--ge-sidebar-hover-border)]">
                                                    <div className="flex items-center gap-4">
                                                        <TeamBadge src={team.logo} name={team.name} />
                                                        <div className="min-w-0 flex-1">
                                                            <h4 className="text-[15px] font-semibold leading-snug text-(--ge-ink)">{team.name}</h4>
                                                            {team.recordSummary && <div className="mt-0.5 text-xs text-(--ge-ink-2)">Record {team.recordSummary}</div>}
                                                            {team.standingSummary && <div className="text-xs text-(--ge-ink-3)">{team.standingSummary}</div>}
                                                        </div>
                                                    </div>
                                                    <ArrowRight className="absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ge-ink-3) transition-transform group-hover:translate-x-0.5 group-hover:text-[#9fc3e0]" aria-hidden="true" />
                                                </button>
                                            ))}
                                        </div>
                                    ) : (
                                        <EmptyTelemetry label={home?'Choose a league to see its teams':directory.loading?'Loading team directory…':directory.error?'Team directory unavailable for this league':'The provider lists no teams for this league'} />
                                    )}
                                </div>
                            )}

                            {/* --- STANDINGS VIEW --- */}
                            {viewMode === 'standings' && (
                                <SportsStandings groups={Object.entries(groupedStandings)} leagueLabel={activeLeague.label} racing={sportKind(activeLeague.espn) === 'racing'} home={home} loading={table.loading} unavailable={!!table.error&&!table.snapshot} />
                            )}
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}
