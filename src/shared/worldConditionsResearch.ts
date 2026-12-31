import type { MapResearchPoint } from './mapResearch';
import type { TrafficSnapshot, WeatherSeries } from './worldView';

/** Public provider facts only. Private Gmail pins have no route into this adapter. */
export function worldConditionsResearchPoints(weather: WeatherSeries | null, traffic: TrafficSnapshot[]): MapResearchPoint[] {
  return [
    ...(weather?.frames.map(frame => ({
      id:`weather:${weather.mode}:${weather.location.lat}:${weather.location.lng}:${frame.validAt}`,
      title:`${weather.mode==='reanalysis'?'Historical weather reconstruction':'Weather forecast'} · ${frame.validAt}`,
      ...weather.location,layerId:'weatherTimeline',source:weather.attribution,date:frame.validAt,approximate:true,
      summary:`${weather.model}. Model estimate, not a station observation. Temperature ${frame.temperatureC ?? 'unknown'}°C; rain ${frame.precipitationMm ?? 'unknown'} mm; wind ${frame.windKmh ?? 'unknown'} km/h; direction ${frame.windDirection ?? 'unknown'}°; pressure ${frame.pressureHpa ?? 'unknown'} hPa. Fetched ${weather.fetchedAt}; exact model run time ${weather.runAt ?? 'not supplied'}.`,
    })) || []),
    ...traffic.flatMap(snapshot => snapshot.features.filter(feature=>feature.path.length).map(feature=>({
      id:`tomtom:${feature.kind}:${feature.id}`.slice(0,256),title:feature.title.slice(0,400),...feature.path[0],
      layerId:feature.kind==='flow'?'tomtomFlow':'tomtomIncidents',source:snapshot.attribution,date:snapshot.fetchedAt,approximate:true,
      summary:`Live provider snapshot fetched ${snapshot.fetchedAt}. Representative point is the first coordinate of a ${feature.path.length}-point road/incident geometry, not its full footprint. ${snapshot.coverage} ${feature.kind==='flow'?`Speed ${feature.currentSpeedKmh ?? 'unknown'} / free-flow ${feature.freeFlowSpeedKmh ?? 'unknown'} km/h; provider confidence ${feature.confidence ?? 'unknown'}.`:`Delay ${feature.delaySeconds ?? 'unknown'} seconds.`} Road closed: ${feature.closed===true?'yes':feature.closed===false?'no':'not supplied'}. No historical traffic replay.`,
    }))),
  ];
}
