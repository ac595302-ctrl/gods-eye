import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { mapProjector, type MapViewCamera } from '../../runtime/mapProjection';
import { postLocations, postSlot, type MapInsets } from '../situationOverlay';
import type { GeoMediaItem } from './useGeoFeedMedia';
import { useSeenRecords } from '../../../global-feed/ui/useSeenRecords';
import { MapPin, ArrowUpRight, MessagesSquare, X } from 'lucide-react';
import PublisherMark from '../../../global-feed/ui/PublisherMark';
import './worldMapBar.css';

/** The zoomed-out globe's named places, drawn as HTML above the map (owner, 29 Nov 2026: cards were too dark to read in the
 * Construct look; 18 Dec 2026: declutter, with more pictures). A place is a chip: its story's own photo, its name and how
 * many stories name it. One place at a time is open as a card with the headline: the one with the most reporting, or the one
 * the pointer or the keyboard is on. As 3D map markers they were painted inside the map, so every look's filter dimmed them;
 * here they keep their own colours, crisp text and a real button. Positions follow the map's camera (mapProjector, the WebGL
 * overlays' camera) and are written straight to each chip's transform on the next frame after a camera change: no React
 * render per frame, and no layout read (the layer's size comes from its observer). */
export type NewsCardEntry = { id: string; lat: number; lng: number; title: string; meta: string; /** The publisher, for its own mark. */ source?: string; onSelect(): void };
export type NewsPlaceEntry = { id: string; lat: number; lng: number; place: string; title: string; stories: number; coverage?: 'local' | 'related'; approximate?: boolean; image?: string | null; source: string; onSelect(): void };
type MapElement = HTMLElement & MapViewCamera;
const NO_PANELS = { left: 0, right: 0, bottom: 0 };
const CAMERA_EVENTS = ['gmp-centerchange', 'gmp-headingchange', 'gmp-tiltchange', 'gmp-rangechange', 'gmp-rollchange', 'gmp-steadychange'];

function PlacePicture({ entry }: { entry: NewsPlaceEntry }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (entry.image && entry.image !== failed) return <span className="world-place-picture"><img src={entry.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(entry.image!)}/></span>;
  // No photo of its own: the publisher's mark, or no picture at all. Never a stand-in photo.
  return <span className="world-place-picture is-mark"><PublisherMark article={{ source: entry.source }} missing="none"/></span>;
}

export default function NewsCardLayer({ map, places, posts, onHidePosts, blocked = NO_PANELS }: {
  map: MapElement | null | undefined; places: readonly NewsPlaceEntry[]; posts?: GeoMediaItem[]; onHidePosts?(): void; blocked?: MapInsets;
}) {
  const locations = useMemo(() => postLocations(posts || []), [posts]);
  const postNodes = useRef(new Map<string, HTMLDivElement>());
  const layer = useRef<HTMLDivElement | null>(null), size = useRef({ width: 0, height: 0 }), nodes = useRef(new Map<string, HTMLButtonElement>()), frame = useRef(0);
  useSeenRecords(layer, locations, { endpoint: '/api/social/bluesky/seen', attribute: 'data-post-id' });
  const [pointed, setPointed] = useState<string | null>(null);
  const open = places.some(entry => entry.id === pointed) ? pointed : places[0]?.id;
  const place = useRef<() => void>(() => {});
  place.current = () => {
    frame.current = 0;
    const host = layer.current;
    if (!host || !map || !size.current.width) return;
    const project = mapProjector({ center: map.center, range: map.range, tilt: map.tilt, heading: map.heading, fov: map.fov, cameraPosition: map.cameraPosition }, size.current.width, size.current.height);
    const occupied: { left: number; top: number; right: number; bottom: number }[] = [];
    for (const entry of places) {
      const node = nodes.current.get(entry.id);
      if (!node) continue;
      const at = project?.(entry.lat, entry.lng, 30);
      if (!at) { node.hidden = true; continue; }
      node.hidden = false;
      if (locations.length) {
        const expanded = !entry.coverage && entry.id === open;
        const half = expanded ? 151 : 116;
        occupied.push({ left: at.x - half, right: at.x + half, top: at.y - (expanded ? 142 : 74), bottom: at.y + 5 });
      }
      // The stem below the chip ends on the place (the dot's centre).
      node.style.transform = `translate3d(${Math.round(at.x)}px, ${Math.round(at.y) - 12}px, 0) translate(-50%, -100%)`;
    }
    let count = 0;
    for (const { post, place: point } of locations) {
      const node = postNodes.current.get(post.key);
      if (!node) continue;
      const at = count < 3 && project?.(point.lat, point.lng, 30);
      const slot = at && postSlot(at, size.current, blocked, occupied);
      node.hidden = !slot;
      if (!slot) continue;
      node.dataset.flip = String(slot.flip);
      node.style.transform = 'translate3d(' + slot.left + 'px,' + slot.top + 'px,0)';
      occupied.push(slot);
      count++;
    }
  };
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(() => place.current()); };
  useLayoutEffect(() => { place.current(); }, [places, map, locations, open, blocked]);
  useEffect(() => {
    if (!map) return;
    for (const name of CAMERA_EVENTS) map.addEventListener(name, schedule);
    return () => { for (const name of CAMERA_EVENTS) map.removeEventListener(name, schedule); if (frame.current) cancelAnimationFrame(frame.current); frame.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);
  const shown = places.length > 0 || locations.length > 0;
  useLayoutEffect(() => {
    const host = layer.current;
    if (!host) return;
    const read = () => { size.current = { width: host.clientWidth, height: host.clientHeight }; schedule(); };
    read();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(host);
    return () => observer?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  if (!shown) return null;
  return <div ref={layer} className="world-news-card-layer" onPointerLeave={() => setPointed(null)}>
    {places.map(entry => {
      const stories = `${entry.stories.toLocaleString()} ${entry.stories === 1 ? 'story' : 'stories'}`, isOpen = !entry.coverage && entry.id === open;
      const Icon = entry.coverage === 'related' ? ArrowUpRight : MapPin;
      return <button key={entry.id} type="button" hidden className="world-place-chip" data-coverage={entry.coverage} title={entry.coverage ? entry.title : undefined} data-open={isOpen || undefined} aria-label={`${entry.place}${entry.approximate ? ' (approximate place)' : ''}, ${stories}. ${entry.title}`}
        onClick={entry.onSelect} onPointerEnter={() => setPointed(entry.id)} onFocus={() => setPointed(entry.id)}
        ref={node => { if (node) nodes.current.set(entry.id, node); else nodes.current.delete(entry.id); }}>
        <PlacePicture entry={entry}/>
        {isOpen ? <span className="world-place-copy"><small>{entry.place} · {stories}</small><strong>{entry.title}</strong></span>
          : <span className="world-place-copy"><strong>{entry.place}</strong><small>{entry.coverage && <Icon size={12} aria-hidden="true"/>}{entry.coverage === 'related' ? 'Related · ' : ''}{stories}</small></span>}
      </button>;
    })}
    {locations.map(({ post, place: point, link }) => <div key={post.key} hidden data-post-id={post.seenId}
      className="world-post-chip" title={post.source + ' · Mentions ' + point.label + ' · ' + post.title}
      ref={node => { if (node) postNodes.current.set(post.key, node); else postNodes.current.delete(post.key); }}>
      <a href={link} target="_blank" rel="noopener noreferrer"
        aria-label={post.source + ' post mentioning ' + point.label + '. ' + post.title}>
        <MessagesSquare size={16} aria-hidden="true"/><span><strong>{point.label}</strong><small>{post.source}</small></span>
      </a>
      {onHidePosts && <button type="button" title="Hide social labels on map" aria-label="Hide social labels on map"
        onClick={onHidePosts}><X size={14} aria-hidden="true"/></button>}
    </div>)}
  </div>;
}
