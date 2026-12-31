import { useSyncExternalStore } from 'react';
import { lookColour } from '../../../platform/theme/appLook';
import { useAppLook } from '../../../platform/theme/useAppLook';
import type { ThemeName } from '../../../platform/theme/themeColour';

/** World Map looks (owner, 28 Nov 2026: the realistic view "can be too bright sometimes"; add a dark gray-blue look, a
 * neon one and an operations one. 29 Nov 2026: the hologram skin becomes its own look, Construct; Neon is redrawn as
 * neon noir; Construct is the default since 30 Nov 2026). A look changes paint only: the Google imagery under a filter and a tint, and the
 * colours our own overlays use. It never changes data, layers, camera or what a record says. The choice is a
 * per-viewer convenience kept in this browser; nothing else depends on it. */

export type MapThemeId = 'realistic' | 'night' | 'construct' | 'neon' | 'ops';
type ChannelMix = readonly [number, number, number];

export type MapTheme = {
  id: MapThemeId;
  label: string;
  /** One line for the picker. */
  note: string;
  /** Overlay colours: lines (borders, cables), the accent for selections and pulses, and the construct reveal. */
  palette: { line: string; accent: string; pulse: string; reveal: string; outage: string; landing: string; cable: string;
    /** Elevation contours: a saturated colour that stays readable over the terrain of this look (1 px lines). */
    contour: string;
    /** Depth contours over water (bathymetry). */
    depth: string;
    /** Plate boundaries and subduction zones: unlike this look's contour, cable and depth colours, so the layers stay
     * apart when they are on together (a fixed amber matched the Ops contours, 29 Nov 2026). */
    plate: string; subduction: string };
  /** The imagery's nine colour stops. The filter mixes sRGB channels, scales by gain and adds lift.
   * An optional blue mix preserves extra colour detail in the Blue app look. */
  tones?: { colors: readonly string[]; mix: ChannelMix; blueMix?: ChannelMix; gain: number; lift: number };
};

// Bright turquoise shallows could share a tone with shaded vegetation. Give red more weight
// and keep a wider shadow range for saturated ocean blues. The blue output retains a little
// more of the original colour in the same matrix, so coastal detail is not only brightness.
// Both rows sum to one, preserving neutral detail and white labels. This is a colour grade.
const terrainContrast = { mix: [0.95, 0.66, -0.61], blueMix: [0.83, 0.66, -0.49], gain: 0.88, lift: 0.12 } as const;

export const MAP_THEMES: readonly MapTheme[] = [
  { id: 'realistic', label: 'Realistic', note: 'Satellite imagery as captured',
    palette: { line: '#bfe3ff', accent: '#7cc8ff', pulse: '#e8f7ff', reveal: '#9fe3ff', outage: '#ff7a8a', landing: '#d9f1ff', cable: '#ffd27a', contour: '#ffa851', depth: '#7cc4ff', plate: '#e7b6ff', subduction: '#ff6680' } },
  { id: 'night', label: 'Night', note: 'Dimmed imagery and markers',
    palette: { line: '#6fb6ff', accent: '#58a6ff', pulse: '#d8ecff', reveal: '#7cc4ff', outage: '#ff6b7d', landing: '#bcdcff', cable: '#5fb4ff', contour: '#8fc8ff', depth: '#5f9dff', plate: '#cdb4ff', subduction: '#ff8fa3' },
    tones: { colors: ['#02060e', '#05101f', '#0a1a32', '#102a47', '#1a3f62', '#2d5d84', '#5485aa', '#97bddb', '#e2f0fb'], mix: [0.54, 0.43, 0.03], gain: 0.92, lift: -0.02 } },
  { id: 'construct', label: 'Construct', note: 'Hologram of the live map with latitude rings',
    palette: { line: '#5fe6ff', accent: '#b4f5ff', pulse: '#ffffff', reveal: '#7af0ff', outage: '#ff6f9a', landing: '#c8f8ff', cable: '#8ff4ff', contour: '#5fe6ff', depth: '#3fb6ff', plate: '#e6fcff', subduction: '#ff6f9a' },
    tones: { ...terrainContrast, colors: ['#061221', '#0c263e', '#214362', '#427499', '#638db2', '#81abc7', '#a4c5dc', '#c8dff1', '#ffffff'] } },
  // Neon noir: dark, restrained midtones; colour lives in the lights (magenta and cyan signs, an amber haze, one
  // signal yellow for what is selected).
  { id: 'neon', label: 'Neon', note: 'Neon noir: magenta and cyan light in amber haze',
    palette: { line: '#ff4fa3', accent: '#f4e04d', pulse: '#fff3d6', reveal: '#3eeaff', outage: '#ff2e63', landing: '#ffe38a', cable: '#ff9a3d', contour: '#3eeaff', depth: '#4b7dff', plate: '#b07cff', subduction: '#ff2e63' },
    tones: { colors: ['#07040f', '#0b0a24', '#131239', '#1c1d52', '#332e70', '#673d96', '#bd549f', '#ff9eb4', '#fff0de'], mix: [0.56, 0.42, 0.02], gain: 0.98, lift: -0.015 } },
  { id: 'ops', label: 'Ops', note: 'Steel grey with a coordinate grid',
    palette: { line: '#a9bccb', accent: '#e8c46a', pulse: '#f1f4f8', reveal: '#bcd6ea', outage: '#ff8a5c', landing: '#e8eef4', cable: '#e8b84f', contour: '#f0c96a', depth: '#7fb2c4', plate: '#b59cff', subduction: '#ff6a4d' },
    tones: { ...terrainContrast, colors: ['#0a111d', '#152234', '#2c4157', '#546d86', '#7e93a8', '#9eaebf', '#bac9d7', '#d6dfea', '#ffffff'] } },
];

// v2 (29 Nov 2026): Ops became the default, so every viewer starts there once; a later choice is kept as before.
const KEY = 'world-map-theme-v2';
export const DEFAULT_MAP_THEME: MapThemeId = 'construct';
const ids = new Set(MAP_THEMES.map(theme => theme.id));
let current: MapThemeId = (() => {
  try { const saved = window.localStorage.getItem(KEY); return saved && ids.has(saved as MapThemeId) ? saved as MapThemeId : DEFAULT_MAP_THEME; }
  catch { return DEFAULT_MAP_THEME; }
})();
const listeners = new Set<() => void>();

export function mapTheme(id: MapThemeId = current): MapTheme { return MAP_THEMES.find(theme => theme.id === id) || MAP_THEMES.find(theme => theme.id === DEFAULT_MAP_THEME)!; }
export function currentMapTheme() { return current; }
export function setMapTheme(id: MapThemeId) {
  if (!ids.has(id) || id === current) return;
  current = id;
  try { window.localStorage.setItem(KEY, id); } catch { /* the look still applies for this session */ }
  listeners.forEach(listener => listener());
}
export function subscribeMapTheme(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useMapTheme(): MapTheme {
  const id = useSyncExternalStore(subscribeMapTheme, currentMapTheme, () => DEFAULT_MAP_THEME);
  return themeInLook(mapTheme(id), useAppLook());
}

const looked = new Map<string, MapTheme>();
/** A map look in the app's look (owner, 18 Dec 2026: "Don't use blue in dark mode, use white"; no green cast in Blue).
 * Dark draws the same map, its lines and its imagery without the blue; Blue keeps each look as written, except
 * Construct, whose cyan goes to the app's azure. Neon is its own colours in both. Warm signal colours never change. */
export function themeInLook(theme: MapTheme, look: ThemeName): MapTheme {
  if (theme.id === 'neon' || (look === 'blue' && theme.id !== 'construct')) return theme;
  const key = `${theme.id}:${look}`, held = looked.get(key);
  if (held) return held;
  const palette = Object.fromEntries(Object.entries(theme.palette).map(([name, colour]) => [name, lookColour(colour, 'ink', look)])) as MapTheme['palette'];
  const tones = theme.tones && { ...theme.tones, blueMix: look === 'dark' ? undefined : theme.tones.blueMix,
    colors: theme.tones.colors.map(colour => lookColour(colour, 'surface', look)) };
  const next = { ...theme, palette, tones }; looked.set(key, next);
  return next;
}

/** Ask Map's expanded view (owner, 28 Nov 2026): the same live map, transformed into a hologram construct surface for
 * asking questions. Another view of the one map (no second renderer): paint, docking and a construct re-form. */
let hologram = false, hologramEpoch = 0;
const hologramListeners = new Set<() => void>();
export function setMapHologram(on: boolean) {
  if (on === hologram) return;
  hologram = on; hologramEpoch++;
  hologramListeners.forEach(listener => listener());
}
const subscribeHologram = (listener: () => void) => { hologramListeners.add(listener); return () => { hologramListeners.delete(listener); }; };
export function useMapHologram() { return useSyncExternalStore(subscribeHologram, () => hologram, () => false); }
export function useMapHologramEpoch() { return useSyncExternalStore(subscribeHologram, () => hologramEpoch, () => 0); }
/** The overlay palette of the construct surface: one family of light, so layers read as constructs of the same surface. */
export const surfacePalette = (look: ThemeName): MapTheme['palette'] => themeInLook(mapTheme('construct'), look).palette;
/** The look draws the construct surface (latitude rings, one-colour overlays): the Construct look, or Ask Map's view. */
export const isConstructSurface = (theme: MapThemeId, hologramOn: boolean) => hologramOn || theme === 'construct';
/** The generalised land mask and city lights only appear at orbital distances, in metres.
 * Start preparing the mask shortly before it becomes visible during a zoom out. */
export const SURFACE_FADE = { prepare: 2_000_000, none: 2_400_000, full: 6_500_000 } as const;

/** Places an Ask Map answer cites, formed on the globe as a construct burst (owner, 29 Nov 2026: Ask Map's full view is
 * an animation of the same map; answers form where they point). Paint only: the answer's own records stay the source. */
export type AskMapFocus = { id: string; points: ReadonlyArray<{ key: string; lat: number; lng: number }> } | null;
let askFocus: AskMapFocus = null;
const askFocusListeners = new Set<() => void>();
export function setAskMapFocus(next: AskMapFocus) {
  if (askFocus === next || (askFocus?.id === next?.id && askFocus?.points.length === next?.points.length)) return;
  askFocus = next; askFocusListeners.forEach(listener => listener());
}
const subscribeAskFocus = (listener: () => void) => { askFocusListeners.add(listener); return () => { askFocusListeners.delete(listener); }; };
export function useAskMapFocus() { return useSyncExternalStore(subscribeAskFocus, () => askFocus, () => null); }
