import assert from 'node:assert/strict';
import { mapTheme, themeInLook, type MapTheme } from '../src/features/world-map/ui/mapThemes';
import type { Rgb } from '../src/platform/theme/themeColour';

// Synthetic sRGB patches include both dark blue water and turquoise coastal shallows.
// The former should retain its detail and neither should disappear into shaded vegetation.
function grade(tones: NonNullable<MapTheme['tones']>, rgb: Rgb) {
  const { mix, blueMix = mix, colors, gain, lift } = tones;
  return [mix, mix, blueMix].map((channelMix, channel) => {
    const value = rgb.reduce((sum, sample, i) => sum + sample * channelMix[i], 0) / 255;
    const position = Math.max(0, Math.min(1, value * gain + lift)) * (colors.length - 1);
    const low = Math.floor(position), high = Math.ceil(position), offset = 1 + channel * 2;
    const read = (index: number) => parseInt(colors[index].slice(offset, offset + 2), 16);
    return read(low) + (read(high) - read(low)) * (position - low);
  });
}

for (const look of ['blue', 'dark'] as const) {
  assert.equal(themeInLook(mapTheme('realistic'), look).tones, undefined);
  for (const id of ['construct', 'ops'] as const) {
    const tones = themeInLook(mapTheme(id), look).tones!;
    const brightness = (rgb: Rgb) => {
      const [r, g, b] = grade(tones, rgb);
      if (look === 'dark') assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 2, 'Dark stays neutral');
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const sea = brightness([14, 35, 71]);
    const shelf = brightness([35, 65, 108]);
    const forest = brightness([43, 54, 31]);
    const ridge = brightness([74, 90, 50]);
    const turquoise = brightness([32, 143, 158]);
    const darkSea = brightness([7, 32, 96]);
    const brightSea = brightness([20, 42, 96]);
    assert.ok(sea > 14 && shelf - sea > 8, `${look} ${id} keeps water detail`);
    assert.ok(brightSea - darkSea > 5, `${look} ${id} retains variation in saturated blue water`);
    assert.ok(forest - shelf > 25, `${look} ${id} separates coast and water`);
    assert.ok(forest - turquoise > 20, `${look} ${id} separates brighter turquoise shallows and forest`);
    assert.ok(ridge - forest > 30, `${look} ${id} keeps relief on land`);
    assert.ok(brightness([255, 255, 255]) > 250, 'native white labels stay bright');
    const ramp = Array.from({ length: 17 }, (_, i) => brightness([i * 15, i * 15, i * 15]));
    assert.ok(ramp.every((value, i) => !i || value > ramp[i - 1]), 'shadow and highlight ordering survives');
  }
}
