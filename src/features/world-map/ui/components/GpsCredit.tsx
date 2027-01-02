import { GPS_DATA, GPS_LICENSE, GPS_SOURCE } from '../../contracts/gpsInterference';

export function GpsCredit() {
  return <>Source <a href={GPS_SOURCE} target="_blank" rel="noreferrer"><u>GPSInterference.com</u></a>. Contains data from <a href={GPS_DATA} target="_blank" rel="noreferrer"><u>adsb.lol</u></a>. <a href={GPS_LICENSE} target="_blank" rel="noreferrer"><u>ODbL v1.0</u></a>.</>;
}
