import { memo } from 'react';
import { useAppLook } from '../../../../platform/theme/useAppLook';
import { MAP_THEMES, themeInLook, type MapTheme } from '../mapThemes';

/** The looks' colour filters (mapThemes.css names them) map the imagery through one matrix and one transfer table.
 * Only an app look change needs new tables. */
const channel = (colors: readonly string[], at: number) => colors.map(color => (parseInt(color.slice(1 + at * 2, 3 + at * 2), 16) / 255).toFixed(4)).join(' ');
const colourMatrix = ({ mix, blueMix = mix, gain, lift }: NonNullable<MapTheme['tones']>) => {
  const row = (channels: typeof mix) => [...channels.map(part => (part * gain).toFixed(4)), '0', String(lift)].join(' ');
  return `${row(mix)} ${row(mix)} ${row(blueMix)} 0 0 0 1 0`;
};
export default memo(function MapLookFilters() {
  const look = useAppLook();
  return <svg className="world-look-filters" width="0" height="0" aria-hidden="true" focusable="false">
    {MAP_THEMES.map(theme => themeInLook(theme, look)).map(({ id, tones }) => tones && <filter key={id} id={`map-look-${id}`} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
      <feColorMatrix type="matrix" values={colourMatrix(tones)}/>
      <feComponentTransfer><feFuncR type="table" tableValues={channel(tones.colors, 0)}/><feFuncG type="table" tableValues={channel(tones.colors, 1)}/><feFuncB type="table" tableValues={channel(tones.colors, 2)}/></feComponentTransfer>
    </filter>)}
  </svg>;
});
