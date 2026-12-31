/** A country reference for a publication, channel or station. Kept apart from articlePlace and stationPlace
 * so it cannot count as event evidence, a transmitter coordinate or support for a situation. */
export type MediaSourceArea = {
  schema: 'gods-eye.media-source-area/v1';
  basis: 'publisher-country' | 'station-country' | 'channel-country';
  eventLocation: false;
  precision: 'country';
  countryCode: string;
  label: string;
  lat: number;
  lng: number;
};
