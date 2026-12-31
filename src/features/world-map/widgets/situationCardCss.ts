/** The same scoped styles travel with the saved drawing to the networkless report frame.
 * Each host supplies the palette, including the scene's white-paper export. */
export const situationCardCss = `
.sit-card {
  --sit-ink:var(--ge-ink,var(--ink));
  --sit-copy:var(--ge-ink-2,var(--ink-2));
  --sit-note:var(--ge-ink-3,var(--ink-3));
  --sit-rule:var(--ge-hair,var(--line));
  --sit-mark:var(--ge-accent-text,var(--accent));
  container:situation-card / inline-size;
  color:var(--sit-copy);
  min-width:0;
  width:100%;
  overflow-wrap:anywhere;
  line-height:1.4;
  font-variant-numeric:tabular-nums;
}
.sit-card :is(h3,p,ul,figure) { margin:0; padding:0 }
.sit-card :is(strong,h3) { color:var(--sit-ink); font-weight:600 }
.sit-body {
  display:grid; grid-template-columns:minmax(0,1fr); align-items:center;
  grid-template-areas:"summary" "map" "checks" "foot"; gap:10px 20px;
}
.sit-body > * { min-width:0 }
.sit-summary { grid-area:summary; display:grid; gap:5px }
.sit-summary h3 { font-size:18px; line-height:1.25; text-wrap:balance }
.sit-card :is(.sit-name,.sit-answer,.sit-line,footer,.sit-when,figcaption) { font-size:12px; color:var(--sit-note) }
.sit-card .sit-name { color:var(--sit-copy); font-size:13px }
.sit-card :is(.sit-answer,.sit-line,.sit-counts,footer) { display:flex; flex-wrap:wrap; gap:4px 10px; align-items:center }
.sit-answer strong { font-size:16px; color:var(--sit-mark) }
.sit-counts { margin-top:4px; font-size:13px }
.sit-counts strong { font-size:16px; padding-right:2px }
.sit-locator { grid-area:map; justify-self:center; width:min(100%,264px) }
.sit-locator svg { width:100%; height:auto; display:block; background:var(--sea,var(--ge-inset)); border-radius:10px }
.sit-coast { fill:var(--land,color-mix(in srgb,var(--sit-note) 32%,transparent)); stroke:var(--sit-note); stroke-opacity:.5 }
.sit-coast path { vector-effect:non-scaling-stroke; stroke-width:.65 }
.sit-area { stroke:var(--sit-mark); stroke-width:1.8; fill:var(--sit-mark); fill-opacity:.24 }
.sit-location { fill:none; stroke:var(--sit-mark); stroke-width:2.7 }
.sit-locator figcaption,.sit-line > span:first-child { display:flex; gap:6px; align-items:center }
.sit-locator figcaption { justify-content:center; margin-top:5px }
.sit-key { width:12px; height:9px; border:1.5px solid var(--sit-mark); background:color-mix(in srgb,var(--sit-mark) 22%,transparent) }
.sit-key.sit-location-key { width:11px; height:11px; background:none; border-radius:50% }
.sit-card .sit-checks { grid-area:checks; list-style:none; padding:0 }
.sit-checks li { padding:10px 0; border-top:1px solid var(--sit-rule); display:grid; gap:3px }
.sit-checks li:last-child { padding-bottom:0 }
.sit-line, .sit-card footer { justify-content:space-between }
.sit-line > span:first-child { color:var(--sit-copy); font-weight:500 }
.sit-line svg { width:15px; height:15px; flex:none }
.sit-card button { min-height:30px; background:none; padding:0; border:0; color:inherit; font:inherit; text-align:left; overflow-wrap:anywhere }
.sit-card button:is(:hover,:focus-visible) { text-decoration:underline; text-underline-offset:3px }
.sit-checks :is(strong,button) { line-height:1.4; font-size:14px; font-weight:500; color:var(--sit-ink) }
.sit-card footer { grid-area:foot; border-top:1px solid var(--sit-rule); padding-top:8px }
.sit-card footer button { font-weight:600; color:var(--sit-copy) }
.sit-card:not(.sit-picture) .sit-body { grid-template-areas:"summary" "map" "checks" }
.sit-card:not(.sit-picture) .sit-body:not(:has(.sit-checks)) { grid-template-areas:"summary" "map" }
@container situation-card (max-width:325px) {
  .sit-compact .sit-checks { display:none }
  .sit-compact .sit-locator { max-width:210px }
  .sit-card.sit-compact .sit-body { grid-template-areas:"summary" "map" }
}
@container situation-card (min-width:326px) {
  .sit-card:not(.sit-picture) .sit-body,.sit-card:not(.sit-picture) .sit-body:not(:has(.sit-checks)) {
    grid-template-columns:minmax(0,1.3fr) minmax(0,1fr); grid-template-areas:"summary map" "checks checks";
  }
}
@container situation-card (min-width:690px) {
  .sit-card:not(.sit-picture) .sit-body:has(.sit-checks) {
    grid-template-columns:minmax(0,1fr) minmax(145px,.8fr) minmax(0,1.2fr); grid-template-areas:"summary map checks";
  }
  .sit-card:not(.sit-picture) .sit-checks li:first-child { padding-top:0; border:0 }
  .sit-summary h3 { font-size:21px }
}
@container situation-card (min-width:560px) {
  .sit-picture .sit-body {
    aspect-ratio:16/9; width:100%; padding:3cqw; box-sizing:border-box;
    grid-template-columns:minmax(0,1.16fr) minmax(0,1fr);
    grid-template-areas:"summary map" "checks checks" "foot foot";
    grid-template-rows:1fr auto auto; gap:1.75cqw 3cqw;
  }
  .sit-picture .sit-locator { width:100% }
  .sit-picture .sit-summary { gap:1cqw }
  .sit-picture h3 { font-size:clamp(20px,3.15cqw,32px) }
  .sit-picture :is(.sit-name,.sit-counts) { font-size:clamp(14px,1.8cqw,20px) }
  .sit-picture :is(.sit-answer,.sit-line,footer,figcaption) { font-size:clamp(12px,1.5cqw,16px) }
  .sit-picture :is(.sit-answer,.sit-counts) strong { font-size:clamp(18px,2.35cqw,26px) }
  .sit-picture :is(.sit-answer,.sit-counts) { column-gap:2cqw }
  .sit-picture .sit-checks li { gap:2px; padding-block:1cqw }
  .sit-picture .sit-checks button { font-size:clamp(14px,1.85cqw,20px) }
  .sit-picture footer { padding-top:1.25cqw }
}
@container situation-card (min-width:850px) {
  .sit-picture .sit-checks { display:grid; grid-template-columns:repeat(auto-fit,minmax(40%,1fr)); gap:2.5cqw }
  .sit-picture .sit-checks li { align-content:start; padding-bottom:0 }
  .sit-picture .sit-checks button { font-size:1.75cqw }
  .sit-picture .sit-summary h3 { font-size:2.85cqw }
  /* Short cards have room for a larger answer, time and title when the
     exported picture is read at a social feed's small size. */
  .sit-picture:is(.sit-short,.sit-regular) .sit-summary h3 { font-size:3.85cqw; line-height:1.15 }
  .sit-picture:is(.sit-short,.sit-regular) .sit-name { font-size:2.1cqw }
  .sit-picture:is(.sit-short,.sit-regular) .sit-answer strong { font-size:3.15cqw }
  .sit-picture:is(.sit-short,.sit-regular) .sit-answer { font-size:1.85cqw }
  .sit-picture:is(.sit-short,.sit-regular) .sit-counts { font-size:2cqw }
  .sit-picture:is(.sit-short,.sit-regular) .sit-line { font-size:1.75cqw }
  .sit-picture:is(.sit-short,.sit-regular) .sit-checks button { font-size:2.2cqw; line-height:1.25 }
  .sit-picture:is(.sit-short,.sit-regular) :is(figcaption,footer) { font-size:1.9cqw }
  .sit-picture.sit-regular .sit-summary h3 { font-size:3.3cqw }
  .sit-picture.sit-regular .sit-name { font-size:2cqw }
  .sit-picture.sit-regular .sit-answer strong { font-size:2.9cqw }
  .sit-picture.sit-regular .sit-answer { font-size:1.75cqw }
  .sit-picture.sit-regular .sit-checks button { font-size:2.05cqw }
  /* On a wide share picture, give long questions the whole line. Keep their
     counts and the map, leaving the full headlines in the report below. */
  .sit-picture.sit-long .sit-body {
    grid-template-areas:"name name" "headline headline" "answer map" "counts map" "foot foot";
    grid-template-rows:auto auto 1fr 1fr auto; row-gap:1.3cqw;
  }
  .sit-picture.sit-long .sit-summary { display:contents }
  .sit-long .sit-name { grid-area:name }
  .sit-long .sit-summary h3 { grid-area:headline; font-size:2.2cqw }
  .sit-long .sit-answer { grid-area:answer; align-self:end }
  .sit-long .sit-counts { grid-area:counts; align-self:start }
  .sit-long .sit-locator { width:min(100%,30cqw) }
  .sit-picture.sit-long .sit-checks { display:none }
}
`;
