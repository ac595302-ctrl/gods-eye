/** Curated public authority links, not a live feed or an exhaustive country catalogue. */
export const OFFICIAL_ALERT_DIRECTORY = [
  {country:'Australia', authority:'Bureau of Meteorology', scope:'Weather warnings', url:'https://www.bom.gov.au/australia/', aliases:'au weather'},
  {country:'Canada', authority:'Government of Canada', scope:'Weather and public alerts information', url:'https://www.canada.ca/en/services/environment/weather/severeweather/weather-alerts.html', aliases:'ca weather alert ready'},
  {country:'Israel', authority:'Home Front Command', scope:'Public alert history', url:'https://www.oref.org.il/heb/alerts-history', aliases:'il civil defence history'},
  {country:'United Kingdom', authority:'Met Office', scope:'Weather warnings', url:'https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings', aliases:'uk gb britain weather'},
  {country:'United States', authority:'National Weather Service', scope:'Weather warnings', url:'https://www.weather.gov/', aliases:'us usa america weather'},
] as const;
export function searchOfficialAlertDirectory(query:string) {
  const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return OFFICIAL_ALERT_DIRECTORY.filter(row => { const text=`${row.country} ${row.authority} ${row.scope} ${row.aliases}`.toLocaleLowerCase(); return terms.every(term=>text.includes(term)); });
}
