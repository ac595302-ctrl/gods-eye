/** Licence terms for World Map datasets, so every dataset-revision record in Unified Memory carries what may be done
 * with it. The terms are copied from each licence's own text; `out/world-model/DATASETS.md` lists which dataset uses
 * which. A licence that is not listed here is kept as written and treated as the most restrictive case. */

export interface DatasetLicenceTerms {
  id: string;
  name: string;
  url: string;
  /** The publisher's name must travel with the data or anything made from it. */
  attribution: boolean;
  /** A database derived from it must be offered under the same licence (ODbL). Produced works, such as a map image,
   * need only attribution. */
  shareAlike: boolean;
  /** Commercial use is not allowed. */
  nonCommercial: boolean;
  /** True when this is not a licence the app knows: handle as restrictive until someone reads it. */
  unknown?: boolean;
}

const terms = (value: DatasetLicenceTerms) => Object.freeze(value);
export const DATASET_LICENCES: Record<string, DatasetLicenceTerms> = {
  'CC0-1.0': terms({ id: 'CC0-1.0', name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attribution: false, shareAlike: false, nonCommercial: false }),
  'public-domain': terms({ id: 'public-domain', name: 'Public domain', url: '', attribution: false, shareAlike: false, nonCommercial: false }),
  'CC-BY-4.0': terms({ id: 'CC-BY-4.0', name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', attribution: true, shareAlike: false, nonCommercial: false }),
  'CC-BY-SA-4.0': terms({ id: 'CC-BY-SA-4.0', name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/', attribution: true, shareAlike: true, nonCommercial: false }),
  'CC-BY-NC-4.0': terms({ id: 'CC-BY-NC-4.0', name: 'CC BY-NC 4.0', url: 'https://creativecommons.org/licenses/by-nc/4.0/', attribution: true, shareAlike: false, nonCommercial: true }),
  'ODbL-1.0': terms({ id: 'ODbL-1.0', name: 'ODbL 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/', attribution: true, shareAlike: true, nonCommercial: false }),
  'ODC-By-1.0': terms({ id: 'ODC-By-1.0', name: 'ODC Attribution 1.0', url: 'https://opendatacommons.org/licenses/by/1-0/', attribution: true, shareAlike: false, nonCommercial: false }),
  // The cable map's About page (read 28 Nov 2026): references to and captures of the map are CC BY-SA 4.0; commercial
  // use of the data needs the publisher's licence. Kept as both conditions, so an export carries them.
  'telegeography-map-terms': terms({ id: 'telegeography-map-terms', name: 'Submarine Cable Map terms (CC BY-SA 4.0 for references; commercial data use licensed separately)',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/', attribution: true, shareAlike: true, nonCommercial: true }),
};

/** Names as publishers write them, mapped to the registry. */
const ALIASES: Record<string, string> = {
  'cc0': 'CC0-1.0', 'cc0 1.0': 'CC0-1.0', 'public domain': 'public-domain', 'pd': 'public-domain',
  'cc by 4.0': 'CC-BY-4.0', 'cc-by-4.0': 'CC-BY-4.0', 'cc by-sa 4.0': 'CC-BY-SA-4.0', 'cc by-nc 4.0': 'CC-BY-NC-4.0',
  'odc-by': 'ODC-By-1.0', 'odc-by-1.0': 'ODC-By-1.0', 'open data commons attribution license': 'ODC-By-1.0',
  'odbl': 'ODbL-1.0', 'odbl 1.0': 'ODbL-1.0', 'odbl-1.0': 'ODbL-1.0', 'open database license': 'ODbL-1.0',
};

export function datasetLicenceTerms(written: string): DatasetLicenceTerms {
  const text = String(written || '').trim();
  const id = DATASET_LICENCES[text] ? text : ALIASES[text.toLowerCase()];
  if (id) return DATASET_LICENCES[id];
  return { id: text || 'not-stated', name: text || 'Not stated', url: '', attribution: true, shareAlike: true, nonCommercial: true, unknown: true };
}

/** Export rule for a dataset revision: share-alike and unknown licences are kept but marked, so an export can carry
 * the licence (owner decision 3 in DATASETS.md is still open; nothing here waives it). */
export function datasetExportNote(terms: DatasetLicenceTerms) {
  if (terms.unknown) return 'Licence not recognised. Check it before sharing this data outside the app.';
  if (terms.shareAlike) return `${terms.name}: a database made from this must be shared under the same licence, with attribution.`;
  if (terms.nonCommercial) return `${terms.name}: non-commercial use only, with attribution.`;
  return terms.attribution ? `${terms.name}: attribution required.` : `${terms.name}: no conditions.`;
}
