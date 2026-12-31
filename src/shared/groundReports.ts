/** A routing hint, never proof, identity or a location. Only the place resolver
 * can attach a reported area, never the publisher's home or a nearby camera. */
export type GroundReportKind = 'Maritime' | 'Military' | 'Public appearance' | 'Aircraft' | 'Emergency' | 'Ground report';
export function groundReportKind(text: string): GroundReportKind | null {
  const words = text.slice(0, 1400).normalize('NFKC');
  if (/\b(no evidence|false claim|no sightings?|never seen|never spotted|not actually seen|debunked|not (?:been )?(?:seen|spotted|confirmed)|old (?:footage|video)|archive footage|drill|simulation|video game|AI.generated|expected to|will arrive|rumou?rs?)\b/i.test(words)) return null;
  const observed = /\b(sighted|spotted|seen (?:off|over|in|near|at|entering|leaving)|eyewitness(?:es)?|witnesses (?:saw|report)|on the ground|(?:images?|video|footage) shows?|arrive[ds]? (?:at|in)|dock(?:ed|s) (?:in|at)|land(?:ed|s) (?:in|at)|avistad[oa]s?|testigos|lleg[oó] a|aperçu[e]?|arriv[eé]e? à)\b/iu.test(words);
  if (!observed) return null;
  if (/\b(warships?|navy|naval|armed forces|troops?|military|soldiers?|fighter jets?|tanks?|destroyers?|militar(?:es)?)\b/i.test(words)) return 'Military';
  if (/\b(ships?|vessels?|tankers?|freighters?|ferr(?:y|ies)|cargo ships?|barcos?|buques?)\b/i.test(words)) return 'Maritime';
  if (/\b(aircraft|planes?|helicopters?|airliners?|jets?|aviones?|helicópteros?)\b/i.test(words)) return 'Aircraft';
  if (/\b(president|prime minister|mayor|governor|senator|minister|president[ea]|ministro)\b/i.test(words)) return 'Public appearance';
  if (/\b(fire|smoke|flood(?:s|ing)?|explosion|evacuation|earthquake|crash|incendio)\b/i.test(words)) return 'Emergency';
  return /\b(eyewitness(?:es)?|witnesses (?:saw|report)|on the ground|testigos)\b/i.test(words) ? 'Ground report' : null;
}
export function freshGroundReport(text: string, at: string, now: number): GroundReportKind | null {
  const age = now - Date.parse(at);
  return age >= 0 && age <= 24 * 3600_000 ? groundReportKind(text) : null;
}

const SIGHTING = /\b(?:sight(?:ed|ing|ings)|seen|spotted|observed|witness(?:ed|es)?|footage|filmed|on scene|on the ground|currently|live location|right now)\b/i;
const MILITARY = /\b(?:troops?|military|soldiers?|convoy|fighter jets?|warships?|naval|missiles?|drones?|weapons?|armed forces)\b/i;
const MILITARY_MOVEMENT = /\b(?:position(?:ed|s)?|stationed|deployed|deploying|located|coordinates?|heading|en route|route|convoy|moving|entering|leaving|approaching|currently|right now|nearby|base location|airfield)\b/i;
const MILITARY_INCIDENT = /\b(?:attack\w*|strikes?|casualt\w*|killed|injured|explosion|ceasefire|surrendered|damag\w*|intercepted|war crimes|investigation)\b/i;
const PUBLIC_EVENT = /\b(?:summit|press conference|news conference|public address|(?:official|public) (?:visit|meeting|event)|conference|parliament|ceremony|inauguration|public rally|national address)\b/i;
const PERSONAL_POSITION = /\b(?:home address|private address|personal address|current location|live location|last seen|whereabouts|moving toward|heading to|traveling to|travelling to|staying at|at (?:his|her|their) (?:home|house|hotel)|flight tracker|tail number|registration number)\b/i;
const COORDINATES = /(?:\b\d{1,2}\.\d{3,}\s*[,/ ]\s*[-+]?\d{1,3}\.\d{3,}\b|\b\d{1,2}°\s*\d{1,2}['′])/;

/** Public incident reporting only. No live movements, whereabouts or precision coordinates in alert payloads. */
export function safePublicSocialReport(text: string) {
  const kind = groundReportKind(text);
  return !PERSONAL_POSITION.test(text) && !COORDINATES.test(text)
    && (kind !== 'Public appearance' || PUBLIC_EVENT.test(text))
    && (!(kind === 'Military' || SIGHTING.test(text) && MILITARY.test(text)) || (MILITARY_INCIDENT.test(text) && !MILITARY_MOVEMENT.test(text)))
    && !(/\b(?:private jet|personal aircraft|private yacht|flight tracker|tail number|mmsi|call sign|callsign|real.time tracking)\b/i.test(text));
}
