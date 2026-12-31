export const DEFAULT_LEAGUES = [
    { id: 'NFL', label: 'NFL', espn: 'football/nfl' },
    { id: 'NBA', label: 'NBA', espn: 'basketball/nba' },
    { id: 'MLB', label: 'MLB', espn: 'baseball/mlb' },
    { id: 'NHL', label: 'NHL', espn: 'hockey/nhl' },
    { id: 'PL', label: 'Premier League', espn: 'soccer/eng.1' },
    { id: 'LL', label: 'La Liga', espn: 'soccer/esp.1' },
    { id: 'UCL', label: 'Champions League', espn: 'soccer/uefa.champions' },
    { id: 'F1', label: 'Formula 1', espn: 'racing/f1' },
    { id: 'MLS', label: 'MLS', espn: 'soccer/usa.1' },
    { id: 'WNBA', label: 'WNBA', espn: 'basketball/wnba' },
    { id: 'CFB', label: 'College FB', espn: 'football/college-football' }
];

/** More competitions the provider lists, by name; the operator can add any of them to the rail. */
export const MORE_LEAGUES: Array<{ label: string; espn: string }> = [
    { label: 'Bundesliga', espn: 'soccer/ger.1' }, { label: 'Serie A', espn: 'soccer/ita.1' }, { label: 'Ligue 1', espn: 'soccer/fra.1' }, { label: 'Europa League', espn: 'soccer/uefa.europa' },
    { label: 'FA Cup', espn: 'soccer/eng.fa' }, { label: 'Championship (England)', espn: 'soccer/eng.2' }, { label: 'World Cup', espn: 'soccer/fifa.world' }, { label: 'Liga MX', espn: 'soccer/mex.1' },
    { label: 'Brasileirão', espn: 'soccer/bra.1' }, { label: 'Saudi Pro League', espn: 'soccer/ksa.1' }, { label: 'NWSL', espn: 'soccer/usa.nwsl' }, { label: 'College basketball (men)', espn: 'basketball/mens-college-basketball' },
    { label: 'College basketball (women)', espn: 'basketball/womens-college-basketball' }, { label: 'NASCAR Cup', espn: 'racing/nascar-premier' }, { label: 'IndyCar', espn: 'racing/irl' },
];
/** So many added leagues are kept. Twelve dropped the oldest one without a word (22 Dec 2026). */
export const MAX_LEAGUES = 60;
export const LEAGUES_KEY = 'gods-eye:sports-leagues:v1';
export function readAddedLeagues():Array<{id:string;label:string;espn:string}> {
  try {
    const value=JSON.parse(localStorage.getItem(LEAGUES_KEY)||'[]');
    return Array.isArray(value)?value.filter(item=>item&&typeof item.id==='string'&&typeof item.label==='string'&&/^[a-z0-9.-]+\/[a-z0-9.-]+$/.test(item.espn)).slice(0,MAX_LEAGUES):[];
  } catch { return []; }
}
export function sportsCompetitions() {
  const seen=new Set<string>();
  return [...DEFAULT_LEAGUES,...MORE_LEAGUES,...readAddedLeagues()].filter(league=>!seen.has(league.espn)&&!!seen.add(league.espn));
}
