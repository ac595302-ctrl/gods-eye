import { investigationItemKey, type InvestigationItem } from '../../../shared/investigationRecord';
import type { ThesisMeasure, ThesisViewInput } from '../../../shared/investigationThesis';
import { LNG_OUTAGE_SAMPLE_ID } from './thesisSampleIds';

/** A fixed replay built from public sources, so the thesis timeline can be shown without a key, a network or a model run.
 * The sources' facts are short paraphrases with their addresses; the government data is public domain. Each view is a
 * sample view written only from what was public at its date, and the app refuses a view that cites anything later. */
export interface ThesisSample { id: string; name: string; brief: string; items: InvestigationItem[]; measures: ThesisMeasure[]; views: ThesisViewInput[] }

const EIA_JUN_9 = 'https://www.eia.gov/naturalgas/weekly/archivenew_ngwu/2022/06_09/';
const OPERATOR_JUN_14 = 'https://www.prnewswire.com/news-releases/freeport-lng-provides-update-on-june-8-incident-at-its-liquefaction-site-301567658.html';
const EIA_JUN_16 = 'https://www.eia.gov/naturalgas/weekly/archivenew_ngwu/2022/06_16/';
const EIA_JUL_19 = 'https://www.eia.gov/todayinenergy/detail.php?id=53079';
const EIA_JUL_25 = 'https://www.eia.gov/todayinenergy/detail.php?id=53159';
const from = 'sample';
/** The same key the investigation gives the collected story. */
const key = (url: string) => investigationItemKey({ kind: 'story', title: url, url, from });
type Claim = NonNullable<ThesisViewInput['claims']>[number];
const claim = (value: Claim) => value;

/** Henry Hub daily spot, $/MMBtu, EIA table RNGWHHD (holidays have no value). */
const HENRY_HUB: Array<[string, number]> = [
  ['2022-05-31', 8.46], ['2022-06-01', 8.47], ['2022-06-02', 8.9], ['2022-06-03', 8.34], ['2022-06-06', 9.08], ['2022-06-07', 9.28], ['2022-06-08', 9.43],
  ['2022-06-09', 8.16], ['2022-06-10', 8.78], ['2022-06-13', 9], ['2022-06-14', 7.68], ['2022-06-15', 7.72], ['2022-06-16', 7.88], ['2022-06-17', 7.37],
  ['2022-06-21', 6.6], ['2022-06-22', 6.76], ['2022-06-23', 6.54], ['2022-06-24', 5.8], ['2022-06-27', 6.09], ['2022-06-28', 6.66], ['2022-06-29', 6.69],
  ['2022-06-30', 6.54], ['2022-07-01', 5.75], ['2022-07-05', 5.72], ['2022-07-06', 5.65], ['2022-07-07', 5.83], ['2022-07-08', 6.4], ['2022-07-11', 6.82],
  ['2022-07-12', 6.81], ['2022-07-13', 6.68], ['2022-07-14', 6.9], ['2022-07-15', 6.6], ['2022-07-18', 7.65], ['2022-07-19', 7.35], ['2022-07-20', 7.58],
  ['2022-07-21', 7.99], ['2022-07-22', 8.25], ['2022-07-25', 8.52], ['2022-07-26', 9.46], ['2022-07-27', 8.65], ['2022-07-28', 8.75], ['2022-07-29', 8.33],
];

const outage = claim({ id: 'outage', kind: 'fact', text: 'The Freeport LNG export plant on the Texas coast had an unplanned outage after a fire on June 8, 2022.', sources: [key(EIA_JUN_9)], sourcing: 'original' });
const feedGas = claim({ id: 'feed-gas', kind: 'fact', text: 'The plant had taken about 2.0 Bcf/d of feed gas in the weeks before the fire.', sources: [key(EIA_JUN_9)], sourcing: 'original' });
const spotChange = claim({ id: 'spot-change', kind: 'calculation', text: 'Henry Hub spot price since the last close before the fire.', calc: { measure: 'henry-hub', op: 'change', from: '2022-06-07' }, sources: [] });
const restartQuestion = (text: string) => claim({ id: 'restart', kind: 'question', text });
const cause = claim({ id: 'cause', kind: 'fact', text: 'Preliminary cause: overpressure and rupture of a segment of an LNG transfer line.', sources: [key(OPERATOR_JUN_14)], sourcing: 'original' });
const scope = claim({ id: 'damage-scope', kind: 'fact', text: 'The liquefaction trains, the storage tanks and the dock were not affected.', sources: [key(OPERATOR_JUN_14)], sourcing: 'original' });
const duration = claim({ id: 'duration', kind: 'fact', text: 'The operator targets partial operations in about 90 days and does not expect full operations until late 2022.', sources: [key(OPERATOR_JUN_14)], sourcing: 'original' });

export const LNG_OUTAGE_SAMPLE: ThesisSample = {
  id: LNG_OUTAGE_SAMPLE_ID,
  name: 'Sample: Freeport LNG outage, June 2022',
  brief: 'A fire shuts a large U.S. LNG export plant. How long is it out, who is exposed, and what does it do to U.S. natural gas prices?',
  items: [
    { kind: 'story', from, title: 'EIA Natural Gas Weekly Update, week ending June 8, 2022', url: EIA_JUN_9, publishedAt: '2022-06-09',
      note: 'U.S. Energy Information Administration. Freeport LNG had an unplanned outage on June 8 and, by the operator\'s statement, was expected to stay out of service for at least three weeks. The plant had taken about 2.0 Bcf/d of feed gas in recent weeks. The front-month futures contract fell 59 cents from Tuesday to Wednesday on news of the explosion.' },
    { kind: 'story', from, title: 'Operator update on the June 8 incident at its liquefaction site', url: OPERATOR_JUN_14, publishedAt: '2022-06-14T13:28:00Z',
      note: 'Freeport LNG press release, 09:28 ET. The incident released LNG; the vapor cloud ignited; no injuries. Preliminary cause: overpressure and rupture of a segment of an LNG transfer line. Partial operations are targeted in about 90 days, subject to safety and regulatory clearances; full operations are "not expected until late 2022". Liquefaction trains, storage tanks and dock were not affected.' },
    { kind: 'story', from, title: 'EIA Natural Gas Weekly Update, week ending June 15, 2022', url: EIA_JUN_16, publishedAt: '2022-06-16',
      note: 'U.S. Energy Information Administration. The shutdown reduces U.S. LNG export capacity by about 2 Bcf/d, or 17% of the U.S. total. Baseload capacity 1.98 Bcf/d (peak 2.14). No cargoes left the plant from June 9 to 15. EIA expects the outage to last three months or more.' },
    { kind: 'story', from, title: 'EIA: U.S. natural gas supply and demand balance shifts amid outage at Freeport LNG', url: EIA_JUL_19, publishedAt: '2022-07-19',
      note: 'U.S. Energy Information Administration, Today in Energy. The shutdown cut U.S. export capacity by about 2.0 Bcf/d. June LNG exports estimated at 10.1 Bcf/d, 1.5 Bcf/d below May. Second-half 2022 exports forecast at 10.5 Bcf/d, 1.8 Bcf/d below the June forecast. Henry Hub forecast: $5.97/MMBtu for the second half of 2022 and $4.76 for 2023. Storage expected back at the five-year average by spring 2023.' },
    { kind: 'story', from, title: 'EIA: The United States became the world\'s largest LNG exporter in the first half of 2022', url: EIA_JUL_25, publishedAt: '2022-07-25',
      note: 'U.S. Energy Information Administration, Today in Energy. June exports were lower mainly because of the Freeport LNG outage. The plant is expected to resume partial liquefaction in early October 2022.' },
  ],
  measures: [{
    id: 'henry-hub', label: 'Henry Hub spot', unit: '$/MMBtu', availableAfterDays: 1, points: HENRY_HUB,
    source: { title: 'Henry Hub Natural Gas Spot Price, daily', publisher: 'U.S. Energy Information Administration', url: 'https://www.eia.gov/dnav/ng/hist/rngwhhdD.htm', note: 'Daily table as read in December 2026. EIA\'s weekly updates print slightly different values for some days.' },
  }],
  views: [
    {
      asOf: '2022-06-09T23:59:00Z',
      view: 'A fire shut a plant that took about 2 Bcf/d of feed gas, and the operator says it is out for at least three weeks. A few weeks of lost exports leave that gas in the U.S. market: a short, modest bearish factor for Henry Hub and fewer cargoes for importers. The restart date is the key unknown.',
      claims: [
        outage, feedGas,
        { id: 'duration', kind: 'fact', text: 'The operator expected the plant to stay out of service for at least three weeks.', sources: [key(EIA_JUN_9)], sourcing: 'reported' },
        { id: 'futures', kind: 'fact', text: 'Front-month futures fell 59 cents from Tuesday to Wednesday on news of the explosion.', sources: [key(EIA_JUN_9)], sourcing: 'original' },
        spotChange,
        { id: 'spot-timing', kind: 'inference', text: 'Next-day spot gas trades early in the day, so the June 8 spot price probably does not show the reaction yet.' },
        { id: 'bearish', kind: 'inference', text: 'While the plant is down, about 2 Bcf/d stays in the U.S. market. That is bearish for Henry Hub for a few weeks.' },
        restartQuestion('When will the plant restart, and will regulators require changes first?'),
        { id: 'cause-question', kind: 'question', text: 'What caused the fire?' },
      ],
      exposures: [
        { subject: 'Henry Hub spot price', effect: 'lowers', materiality: 'medium', reason: 'About 2 Bcf/d of feed gas stays in the U.S. market while the plant is down.' },
        { subject: 'LNG cargo supply to importers', effect: 'lowers', materiality: 'medium', reason: 'The plant\'s cargoes stop for at least three weeks.' },
      ],
      changeMind: ['The operator moves the restart well beyond three weeks.', 'Regulators order a long review before a restart.'],
      next: ['Watch for the operator\'s next update and any regulator order.', 'Track Henry Hub against the last close before the fire.'],
    },
    {
      asOf: '2022-06-14T14:00:00Z',
      because: 'The operator moved the restart from at least three weeks to about 90 days for partial operations and late 2022 for full operations.',
      view: 'The outage is now months, not weeks: partial operations in about 90 days and full operations not before late 2022. About 2 Bcf/d stays in the U.S. market through the summer, which turns a short bearish factor for Henry Hub into a lasting one and means a longer loss of cargoes for importers. The spot prices known so far end on June 13 and do not show today\'s news.',
      claims: [
        outage, feedGas, duration, cause, scope,
        { id: 'futures', kind: 'fact', text: 'Front-month futures fell 59 cents from Tuesday to Wednesday on news of the explosion.', sources: [key(EIA_JUN_9)], sourcing: 'original' },
        spotChange,
        { id: 'spot-timing', kind: 'inference', text: 'The spot prices known so far end on June 13, so they do not show the reaction to today\'s update.' },
        { id: 'bearish', kind: 'inference', text: 'About 2 Bcf/d stays in the U.S. market for at least three months. That is a lasting bearish factor for Henry Hub through the summer.' },
        restartQuestion('Will regulators allow the partial restart on the operator\'s timeline?'),
        { id: 'capacity-question', kind: 'question', text: 'What share of total U.S. LNG export capacity is offline?' },
      ],
      exposures: [
        { subject: 'Henry Hub spot price', effect: 'lowers', materiality: 'high', reason: 'About 2 Bcf/d stays in the U.S. market for months, not weeks.' },
        { subject: 'LNG cargo supply to importers', effect: 'lowers', materiality: 'high', reason: 'No full operations until late 2022.' },
      ],
      changeMind: ['Regulators delay the partial restart well beyond 90 days.', 'Summer demand from power plants absorbs most of the extra supply.'],
      next: ['Read EIA\'s next weekly update for the capacity share and the price reaction.', 'Update the price calculation after the market closes.'],
    },
    {
      asOf: '2022-07-19T23:59:00Z',
      because: 'EIA put numbers on the effect: about 17% of U.S. export capacity offline, June exports 1.5 Bcf/d below May, and lower export and price forecasts.',
      view: 'EIA confirms the outage is material: the plant is about 17% of U.S. LNG export capacity, June exports fell 1.5 Bcf/d from May, and EIA cut its second-half export forecast by 1.8 Bcf/d. Henry Hub spot is well below its last close before the fire, and EIA expects $5.97/MMBtu for the second half of 2022. The view holds: a lasting bearish factor for U.S. gas while the plant is down. The restart date and summer demand now set the path.',
      claims: [
        outage, feedGas, duration, cause, scope,
        { id: 'capacity', kind: 'fact', text: 'The shutdown removes about 2 Bcf/d, or 17% of U.S. LNG export capacity.', sources: [key(EIA_JUN_16)], sourcing: 'original' },
        { id: 'june-exports', kind: 'fact', text: 'EIA estimates June LNG exports at 10.1 Bcf/d, 1.5 Bcf/d below May.', sources: [key(EIA_JUL_19)], sourcing: 'original' },
        { id: 'forecast', kind: 'fact', text: 'EIA forecasts second-half 2022 LNG exports at 10.5 Bcf/d, 1.8 Bcf/d below its June forecast, and Henry Hub at $5.97/MMBtu.', sources: [key(EIA_JUL_19)], sourcing: 'original' },
        { id: 'storage', kind: 'fact', text: 'EIA expects storage to return to the five-year average by spring 2023.', sources: [key(EIA_JUL_19)], sourcing: 'original' },
        { id: 'futures', kind: 'fact', text: 'Front-month futures fell 59 cents from Tuesday to Wednesday on news of the explosion.', sources: [key(EIA_JUN_9)], sourcing: 'original' },
        spotChange,
        { id: 'spot-low', kind: 'calculation', text: 'Lowest Henry Hub spot price since the fire.', calc: { measure: 'henry-hub', op: 'low', from: '2022-06-07' } },
        { id: 'bearish', kind: 'inference', text: 'The outage stays a lasting bearish factor for Henry Hub while the plant is down; EIA\'s forecast points the same way.' },
        { id: 'summer-demand', kind: 'inference', text: 'Summer demand from power plants can absorb part of the extra supply, so the price will not move in one direction.' },
        restartQuestion('Will regulators allow the partial restart on the operator\'s timeline?'),
        { id: 'storage-question', kind: 'question', text: 'Will weekly storage injections keep EIA\'s spring 2023 target on track?' },
      ],
      exposures: [
        { subject: 'Henry Hub spot price', effect: 'lowers', materiality: 'high', reason: 'About 17% of U.S. export capacity is offline, and EIA expects lower prices.' },
        { subject: 'LNG cargo supply to importers', effect: 'lowers', materiality: 'high', reason: 'EIA cut its second-half export forecast by 1.8 Bcf/d.' },
        { subject: 'U.S. natural gas storage', effect: 'raises', materiality: 'medium', reason: 'Gas that would have been exported goes into storage; EIA expects the five-year average by spring 2023.' },
      ],
      changeMind: ['The operator restarts earlier than about 90 days.', 'A heat wave lifts power-plant gas use enough to absorb the extra supply.'],
      next: ['Watch for the operator\'s restart updates.', 'Compare weekly storage injections with the five-year average.'],
    },
  ],
};
export const THESIS_SAMPLES: Record<string, ThesisSample> = { [LNG_OUTAGE_SAMPLE.id]: LNG_OUTAGE_SAMPLE };
