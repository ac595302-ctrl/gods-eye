import { boundArticlePlaceItem, type ArticlePlaceRequestItem } from './articlePlaceRequest';
import type { ArticlePlaceResult } from './articlePlace';

/** The universal geolocator for media (owner, 17 Dec 2026: "a universal geolocator in global feed as well so you could
 * geolocate the media (unified memory would take care of this data)").
 *
 * Videos and social posts are placed by the same deterministic resolver as News articles: no model, no network, only a
 * place the words themselves name. The channel or publisher is resolver context, never the place. Radio stations are
 * different: the directory lists where the station is, which is not where its news happens, so a station keeps that
 * listing labelled as such (`stationListedPlace`). Each answer is stored on the item's own Unified Memory record. */

type VideoLike = { key: string; title: string; description?: string; channel: { name: string }; hashtags?: string[] };
type PostLike = { id: string; text: string; publisher: string; link?: { title?: string; description?: string } };

export const videoPlaceItem = (item: VideoLike): ArticlePlaceRequestItem =>
  boundArticlePlaceItem({ key: item.key, title: item.title, summary: item.description || undefined, source: item.channel.name, tags: item.hashtags });

/** The post's own record: `x:<number>` is an X post, an address (at://…) a Bluesky post. */
export const socialPostPlaceKey = (post: Pick<PostLike, 'id'>) => post.id.startsWith('x:') ? `social:${post.id}` : `social:bluesky:${post.id}`;
export const socialPostPlaceItem = (post: PostLike): ArticlePlaceRequestItem => boundArticlePlaceItem({
  key: socialPostPlaceKey(post), title: post.text,
  summary: [post.link?.title, post.link?.description].filter(Boolean).join('. ') || undefined, source: post.publisher,
});

/** The answer a record keeps: every answer, unresolved too, so a reader knows the words were checked and named no place. */
export const placeForRecord = (places: Readonly<Record<string, ArticlePlaceResult>> | undefined, key: string) => places?.[key];

/** A radio station's directory location: where the station is listed, never where its reporting happens. */
export type StationListedPlace = { basis: 'directory_listed_station_location'; eventLocation: false; lat: number; lng: number; country?: string; countryCode?: string };
export function stationListedPlace(station: { place?: { lat: number; lng: number }; country?: string; countryCode?: string }): StationListedPlace | undefined {
  const place = station.place;
  if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng) || Math.abs(place.lat) > 90 || Math.abs(place.lng) > 180) return undefined;
  // 0,0 is the directory's "not given", not a station in the Gulf of Guinea.
  if (place.lat === 0 && place.lng === 0) return undefined;
  return { basis: 'directory_listed_station_location', eventLocation: false, lat: place.lat, lng: place.lng, ...(station.country ? { country: station.country } : {}), ...(station.countryCode ? { countryCode: station.countryCode } : {}) };
}
