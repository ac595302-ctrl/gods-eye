/** This host trace marks a read for this question only. Save the turn for the
 * person. Its words and citations must not become automatic model history. */
export const SITUATION_TURN = 'map_situation_read';
export const usedSituation = (turn: { traces?: readonly { tool: string }[] }) =>
  !!turn.traces?.some(trace => trace.tool === SITUATION_TURN);

/** Internal saved views use their producer id as the grant. Only its owning
 * application may substitute for it. Never infer a grant for a private source. */
export function mapProducerGrant(apps: unknown, sensitivity: string, recordSensitivity: string) {
  return sensitivity === 'internal' && recordSensitivity === 'internal'
    && Array.isArray(apps) && apps.length === 1 && apps[0] === 'world-map-views';
}

/** Only the specific saved-view + Alerts combination needs a separate
 * Report Studio grant. Other policy combinations remain with their owner. */
export function reportGrantState(apps: unknown) {
  if (!Array.isArray(apps) || !apps.includes('world-map-views') || !apps.includes('alerts')
    || apps.some(app => !['world-map-views', 'alerts', 'report-studio'].includes(app))
    || new Set(apps).size !== apps.length) return undefined;
  return apps.includes('report-studio');
}
