import type { RadioStation } from '../../shared/radio';

const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
/** "GB" reads "United Kingdom" rather than the directory's long official name; a missing code keeps the given name. */
function countryName(station: RadioStation) {
  if (station.countryCode.length === 2) { try { const name = regionNames?.of(station.countryCode); if (name && name !== station.countryCode) return name; } catch { /* keep the directory's name */ } }
  return station.country;
}
/** "akan,english" reads "Akan, English"; short joining words ("español in catalán") stay lower case. */
const languageName = (value: string) => value.split(/\s*,\s*/).filter(Boolean).map((part) => part.split(' ').map((word, index) => index > 0 && word.length <= 3 && /^(in|de|del|of|and|y|e)$/i.test(word) ? word.toLowerCase() : word.replace(/^\p{L}/u, (letter) => letter.toUpperCase())).join(' ')).join(', ');

/** The directory often names one language in several ways ("spanish, español internacional, castellano. español"): each
 * is said once, and two are enough to know what is spoken. */
function spoken(station: RadioStation) {
  const names = new Map<string, string>();
  for (const given of languageName(station.language.replace(/\.\s+/g, ',')).split(', ')) {
    const name = /^(español|castellano)/i.test(given) ? 'Spanish' : given, first = name.split(/[\s(/-]/)[0].toLowerCase();
    if (first && !names.has(first)) names.set(first, name);
  }
  return [...names.values()].slice(0, 2).join(', ');
}

/** Where a station is and what it speaks: "Spain · Catalan, Spanish". */
export const radioPlace = (station: RadioStation) => [countryName(station), spoken(station)].filter(Boolean).join(' · ');
/** The same with the station's first three subjects, for the large player. */
export const radioStationFacts = (station: RadioStation) => [radioPlace(station), station.tags.slice(0, 3).join(', ')].filter(Boolean).join(' · ');
