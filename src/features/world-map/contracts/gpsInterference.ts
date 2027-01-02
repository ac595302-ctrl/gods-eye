export const GPS_PATH = '/api/world-map/layers/gps-interference';
export const GPS_URL = 'https://api.gpsinterference.com/v1/interference/latest.geojson';
export const GPS_SOURCE = 'https://gpsinterference.com/';
export const GPS_DATA = 'https://www.adsb.lol';
export const GPS_LICENSE = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const GPS_REFRESH_MS = 60 * 60_000;
export type GpsCell = {
  cell: string; date: string; colour: 'yellow' | 'red' | 'purple';
  good: number; bad: number; percent: number;
  /** Published outer ring as longitude/latitude pairs, implicitly closed. */
  ring: number[];
};
export type GpsDay = {
  date: string; updated: string; fetchedAt: number; masked_regions: string[];
  cells: GpsCell[]; green: number;
};
