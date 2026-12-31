import type { DatasetBinding } from './datasetContract';
import { placesConsumerId } from './datasetPlaces';

/**
 * One use of a live dataset (a binding: plan section 12, "Used in"), and where it is stopped. An alert rule's watch and a
 * places list stop where the dataset is listed: the rule stops watching, the dependent stops taking its points. A report
 * block, a World Map layer and a Neural Map graph stop where they are: removing only the listing left them reading the
 * dataset unlisted, so a new version that drops a column they show no longer waited (found 8 Dec 2026). Pure, so
 * Analytics and the Sheet say the same thing.
 */
export type DatasetUse = { feature: DatasetBinding['consumer']['feature']; /** The consumer's own ID. */ consumer: string };

const PLACES = placesConsumerId('');

/** The dataset that takes its places from this one, when the use is a places list's. */
export const placesDependent = (use: DatasetUse): string | null => (use.feature === 'world-map' && use.consumer.startsWith(PLACES) ? use.consumer.slice(PLACES.length) : null);

/** Whether the use is stopped where the dataset is listed (true), or where the use is (false). */
export const stopsWhereListed = (use: DatasetUse) => use.feature === 'alerts' || placesDependent(use) !== null;

/** How a use that is stopped where it is gets stopped, in the person's words; empty for one stopped where listed. */
export function stopWhereText(use: DatasetUse): string {
  if (stopsWhereListed(use)) return '';
  switch (use.feature) {
    case 'report-studio': return 'To stop it, remove its live data from the report.';
    case 'world-map': return 'To stop it, remove the layer on World Map.';
    case 'neural-map': return 'To stop it, remove its graph in Analytics, Neural Map.';
    default: return 'To stop it, remove it where it is.';
  }
}

/** The words before the confirmation of a stop where listed. */
export const stopConfirmText = (use: DatasetUse) => (use.feature === 'alerts' ? 'The rule stops watching it.' : 'That dataset’s rows lose their points.');
