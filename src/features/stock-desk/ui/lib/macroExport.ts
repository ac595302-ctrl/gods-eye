import { provenanceCsv, type ExportLicence, type ProvenanceCsv } from '../../shared/provenanceCsv';
import { curveProvenance, licenceLabel } from './provenance';
import type { FxReference, YieldCurve } from './officialMacro';

/** The licence words the provenance chip shows; personal-use data is never redistributed (adaptation plan §3.2). */
const exportLicence = (licence: string): ExportLicence => ({ label: licenceLabel(licence), exportable: licence !== 'personal-use' });

/** Treasury yields as shown: one row per curve date and maturity, with the five provenance fields (§4 #18). */
export function yieldCurveCsv(curve: YieldCurve): ProvenanceCsv {
  const provenance = curveProvenance(curve);
  return provenanceCsv(['curve', 'observation_date', 'maturity', 'maturity_years', 'yield_percent'],
    curve.curves.flatMap((entry) => entry.points.map((point) => ({
      values: [entry.label, entry.date, point.tenor, point.years, point.value],
      source: provenance.source, licence: exportLicence(provenance.licence), delay: provenance.delay, eventTime: entry.date, knownTime: provenance.knownTime || '',
    }))));
}

/** ECB reference rates as units of each currency per US dollar, for the latest and the previous published day. */
export function fxReferenceCsv(fx: FxReference): ProvenanceCsv {
  const days: Array<[string, Record<string, number>]> = [[fx.date, fx.perUsd], ...(fx.previousDate && fx.previousPerUsd ? [[fx.previousDate, fx.previousPerUsd] as [string, Record<string, number>]] : [])];
  return provenanceCsv(['reference_date', 'currency', 'units_per_usd'],
    days.flatMap(([date, perUsd]) => fx.currencies.filter((code) => code !== 'USD' && Number.isFinite(perUsd[code])).map((code) => ({
      values: [date, code, perUsd[code]],
      source: fx.source, licence: exportLicence(fx.licence), delay: 'Published once each business day, about 16:00 CET', eventTime: date, knownTime: fx.retrievedAt,
    }))));
}
