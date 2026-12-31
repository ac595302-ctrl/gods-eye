/** The house style of a drawing inside an answer (owner, 22 Dec 2026: "it must look like the app"). A drawing stands on the
 * page, not in a box: plain elements look right without any classes, colours are named variables that follow both looks,
 * and the ge-* classes give a few shapes that readers know from the app. Inert trusted CSS, not data or authority. */
export const RESEARCH_SCENE_THEME = `
:root{--ink:#f1f6fd;--ink-2:#bccadd;--ink-3:#8b9bb4;--line:#96befa24;--fill:#8fb4e614;--fill-2:#8fb4e62e;--accent:#74b7ff;--second:#e3b26b;--good:#74b7ff;--bad:#e89298;--third:#9a74ec;--fourth:#e9728d;--fifth:#a5673f;--scale-1:#1c3753;--scale-2:#2c5b86;--scale-3:#4685c0;--scale-4:#74b7ff;--scale-5:#cbe4ff;--sea:#0a1a2e;--land:#24405f;--field:#030814;
--ge-bg-0:#030814;--ge-bg-1:#030916;--ge-bg-2:#061121;--ge-panel:transparent;--ge-panel-strong:transparent;--ge-border:#96befa24;--ge-cyan:#74b7ff;--ge-cyan-soft:#a9d2ff;--ge-blue:#74b7ff;--ge-muted:#8b9bb4;--ge-text:#f1f6fd;--ge-copy:#bccadd;--ge-divider:#96befa24}
:where(#scene){color:var(--ink-2);font-size:15px;line-height:1.55}
:where(#scene) :where(h1,h2,h3,h4,p,figure,ul,ol,dl,dd){margin:0}
:where(#scene) :where(h1,h2){color:var(--ink);font-size:17px;font-weight:600;line-height:1.35;text-wrap:balance}
/* Situation report scenes have their own document root. Use the app's headline tracking tokens here
   so the retained card markup and its exact-code verification stay intact. */
#scene .sit-card.sit-picture .sit-summary h3 {
  --ge-display-tracking:-.04em;
  --ge-display-tracking-responsive:calc(var(--ge-display-tracking) + 24px - 1em);
  letter-spacing:clamp(var(--ge-display-tracking),var(--ge-display-tracking-responsive),0px);
}
:where(#scene) :where(h3,h4){color:var(--ink);font-size:15px;font-weight:600;line-height:1.4}
:where(#scene) :where(strong,b){color:var(--ink);font-weight:600}
:where(#scene) :where(small,figcaption,caption){color:var(--ink-3);font-size:13px;line-height:1.45}
:where(#scene) :where(ul,ol){padding-left:20px}
:where(#scene) :where(table){width:100%;border-collapse:collapse;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums}
:where(#scene) :where(th){padding:8px 16px 8px 0;border-bottom:1px solid var(--line);color:var(--ink-3);font-size:13px;font-weight:500;text-align:left;vertical-align:bottom}
:where(#scene) :where(td){padding:10px 16px 10px 0;border-bottom:1px solid var(--line);vertical-align:top}
:where(#scene) :where(tr:last-child>td){border-bottom:0}
:where(#scene) :where(button){min-height:32px;padding:5px 11px;border:0;border-radius:9px;background:var(--fill);color:var(--ink-2);font-size:13.5px;line-height:1.4;text-align:left}
:where(#scene) :where(button):hover{color:var(--ink)}
:where(#scene) :where(button[aria-pressed=true]){background:var(--fill-2);color:var(--ink)}
:where(#scene) :where(input:not([type=checkbox],[type=radio],[type=range]),select,textarea){min-width:0;max-width:100%;padding:7px 11px;border:0;border-radius:10px;background:var(--field);color:var(--ink);font-size:14px}
:where(#scene) :where(input[type=range]){accent-color:var(--accent);min-width:0}
:where(#scene) :where(input[type=checkbox],input[type=radio]){accent-color:var(--accent)}
:where(#scene) :where(summary){cursor:pointer;color:var(--ink-3);font-size:13px}
:where(#scene) :where(svg){display:block;width:100%;height:auto}
:where(#scene) :where(svg:not([font-size])){font-size:13px}:where(#scene) :where(svg text:not([fill],g[fill] text)){fill:var(--ink-2)}
:where(#scene) :where([role=button][aria-pressed=true]){stroke:var(--ink)}
:where(#scene) :where([data-tip]){transition:opacity 120ms ease-out}:where(#scene) :where([data-tip]):hover{opacity:.8}
#tip{position:fixed;z-index:9;left:0;top:0;max-width:min(280px,calc(100vw - 16px));padding:6px 10px;border-radius:9px;background:var(--tip,#1a2c44);color:var(--ink);font-size:13px;line-height:1.4;pointer-events:none;overflow-wrap:break-word;white-space:pre-line}#tip[hidden]{display:none}
#scene>:is(article,section,main,div):not(.ge-map,.ge-graph){max-width:none!important;margin-inline:0!important;padding:0!important;border:0!important;border-radius:0!important;background:none!important}

.ge-kicker,.ge-caption,.ge-note{color:var(--ink-3);font-size:13px;line-height:1.5}.ge-caption{margin-top:10px!important}.ge-subtitle{margin-top:4px!important;color:var(--ink-2);font-size:14px;max-width:75ch}
.ge-section{margin-top:26px}.ge-section>h2{margin-bottom:8px}.ge-split{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:28px;align-items:start}.ge-split>*{min-width:0}
.ge-bars{display:grid;grid-template-columns:minmax(0,30%) minmax(0,1fr) auto;gap:11px 14px}.ge-bars>*{display:grid;grid-column:1/-1;grid-template-columns:subgrid;align-items:center}.ge-bars span{min-width:0;color:var(--ink-2);font-size:13.5px;line-height:1.35}.ge-bars i{display:block;height:10px;min-width:2px;max-width:100%;border-radius:3px;background:var(--accent)}.ge-bars b{font-size:13.5px;text-align:right;font-variant-numeric:tabular-nums}
/* A drawing that is wider than its column scrolls sideways; then its right end fades and leaves room behind it. */
.ge-scroll{--over:clamp(0px,calc((var(--w)*.89px - 100%)*99),30px);display:flex;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;mask-image:linear-gradient(90deg,#000 calc(100% - var(--over)),transparent)}.ge-scroll>svg{flex:1 0 calc(var(--w)*.89px);min-width:calc(var(--w)*.89px);max-width:calc(var(--w)*1.4px)}.ge-scroll::after{content:"";flex:none;width:var(--over)}
:where(h1,h2,h3,h4)+:where(.ge-bars,.ge-scroll,.ge-timeline,.ge-table,.ge-split,table,ul,ol){margin-top:10px}
.ge-status{color:var(--ink-3);font-size:13px}.ge-controls{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 16px}.ge-controls label{display:flex;align-items:center;gap:8px;color:var(--ink-2);font-size:13.5px}
#scene .ge-source{min-height:0;padding:0;border:0;background:none;color:var(--ink-3);font-size:13px;line-height:1.5;text-align:left;text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:3px}#scene .ge-source:hover{color:var(--ink);text-decoration-color:currentColor}
.ge-stories{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:26px 24px}.ge-story{min-width:0}.ge-story>img{display:block;width:100%;aspect-ratio:3/2;margin-bottom:10px;border-radius:12px;object-fit:cover}.ge-story h3{margin:0 0 4px}.ge-story p{font-size:14px}.ge-story footer{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.ge-story-row{display:grid;grid-template-columns:minmax(120px,24%) minmax(0,1fr);gap:18px;align-items:start;padding:16px 0;border-bottom:1px solid var(--line)}.ge-story-row:last-child{border-bottom:0}.ge-story-row:not(:has(>img:not([hidden]),>figure:not([hidden]) img:not([hidden]))){grid-template-columns:1fr}.ge-story-row>*{min-width:0}.ge-story-row :is(img){width:100%;max-height:190px;border-radius:10px;object-fit:cover}.ge-story-row figcaption{margin-top:4px}.ge-story-row h3{margin-bottom:3px}.ge-story-row p{font-size:14px}.ge-story-row .ge-source{margin-top:6px}
#scene .ge-story-row button[data-scene-event]{min-height:0;padding:0;background:none;color:var(--ink);font-size:15px;font-weight:600}#scene .ge-story-row button[data-scene-event]:hover{text-decoration:underline;text-underline-offset:3px}
.ge-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:0 36px;margin:14px 0}.ge-metric{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 14px;padding:10px 0;border-bottom:1px solid var(--line)}.ge-metric strong{order:2;color:var(--ink);font-size:17px;font-weight:600;font-variant-numeric:tabular-nums}.ge-metric span{color:var(--ink-2);font-size:14px}.ge-metric small{order:3;flex-basis:100%}
.ge-timeline{display:grid;list-style:none;padding:0!important}.ge-timeline>li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:2px 18px;padding:12px 0;border-bottom:1px solid var(--line)}.ge-timeline>li:last-child{border-bottom:0}.ge-timeline>li>*{grid-column:2;min-width:0}.ge-timeline>li>time{grid-row:1/span 9;grid-column:1;color:var(--ink-3);font-size:13.5px;line-height:1.7;font-variant-numeric:tabular-nums}.ge-timeline p{font-size:14px}.ge-timeline button{justify-self:start}
.ge-evidence{margin:14px 0}.ge-evidence>p{font-size:14px}.ge-evidence .ge-source{margin-top:6px}.ge-checklist{display:grid;gap:10px;padding:8px 0}.ge-checklist label{display:flex;align-items:start;gap:10px;font-size:14px}.ge-checklist input{margin-top:4px}.ge-checklist label:has(input:checked){color:var(--ink-3)}
.ge-map{position:relative;overflow:hidden;border-radius:14px;background:var(--sea)}.ge-map-note{padding:8px 0;color:var(--ink-3);font-size:13px}.ge-graph{overflow:hidden}.ge-table{width:100%}.ge-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;margin-top:10px;color:var(--ink-3);font-size:13px}
.ge-root{max-width:none;margin:0}.ge-editorial{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(200px,1fr);gap:28px;align-items:start}.ge-feature :is(img){display:block;width:100%;aspect-ratio:16/9;border-radius:14px;object-fit:cover}.ge-feature>figure{margin:0}.ge-feature h2{margin:12px 0 4px;font-size:20px}.ge-feature p{font-size:15px}.ge-feature footer{display:flex;flex-wrap:wrap;gap:8px 14px;margin-top:10px}
.ge-headline-list{display:grid}.ge-headline-list>article{padding:14px 0;border-bottom:1px solid var(--line)}.ge-headline-list>article:first-child{padding-top:0}.ge-headline-list>article:last-child{border-bottom:0}.ge-headline-list h3{margin:0 0 3px}.ge-headline-list img{width:100%;aspect-ratio:16/9;margin-bottom:8px;border-radius:12px;object-fit:cover}.ge-headline-list p{font-size:14px}
.ge-market-label{color:var(--ink-3);font-size:13px}.ge-market-value{color:var(--ink);font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}.ge-heatmap{display:grid;gap:3px;border-radius:12px;overflow:hidden}.ge-heatmap>button{min-height:80px;border-radius:0;padding:12px}.ge-heatmap strong{display:block;font-size:17px}.ge-heatmap small{display:block}
@media(max-width:560px){.ge-bars{grid-template-columns:minmax(0,1fr) auto;gap:14px}.ge-bars>*{row-gap:5px}.ge-bars i{grid-row:2;grid-column:1/-1}.ge-bars b{grid-row:1;grid-column:2}}
@media(max-width:700px){.ge-split,.ge-editorial{grid-template-columns:1fr;gap:18px}.ge-story-row{grid-template-columns:minmax(92px,28%) minmax(0,1fr);gap:13px}.ge-timeline>li{grid-template-columns:78px minmax(0,1fr);gap:2px 12px}:where(#scene) :where(td,th){padding-right:10px}}
`;

/** Paints that a drawing names inside an svg: the soft area below a line, and the hatch of an estimate. */
export const RESEARCH_SCENE_PAINTS = `<svg id="paints" width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${[['ge-fade', '--accent'], ['ge-fade-2', '--second']].map(([id, colour]) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(${colour});stop-opacity:.42"></stop><stop offset="1" style="stop-color:var(${colour});stop-opacity:.02"></stop></linearGradient>`).join('')}<pattern id="ge-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--accent);fill-opacity:.12"></rect><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--accent);stroke-width:2.4;stroke-opacity:.75"></line></pattern></defs></svg>`;

/** The same drawing on white paper, for the picture that an exported file holds (25 Dec 2026). */
export const RESEARCH_SCENE_PAPER = `
:root{--ink:#12202f;--ink-2:#37475a;--ink-3:#64748a;--line:#12202f26;--fill:#2f6ba614;--fill-2:#2f6ba62e;--accent:#2a6db8;--second:#b9791c;--good:#2a6db8;--bad:#c0464f;--third:#6d47c7;--fourth:#c7466a;--fifth:#8a4f2b;--scale-1:#dbe8f5;--scale-2:#a9c8e6;--scale-3:#6fa2d3;--scale-4:#3a78bb;--scale-5:#174a80;--sea:#e6eef6;--land:#bccbd9;--field:#f1f5f9;
--ge-bg-0:#ffffff;--ge-bg-1:#ffffff;--ge-bg-2:#f1f5f9;--ge-border:#12202f26;--ge-cyan:#2a6db8;--ge-cyan-soft:#174a80;--ge-blue:#2a6db8;--ge-muted:#64748a;--ge-text:#12202f;--ge-copy:#37475a;--ge-divider:#12202f26}
html,body,#paper{background:#fff;color:#37475a;color-scheme:light}#paper{font:14px ui-sans-serif,system-ui,sans-serif}
#scene .ge-controls,#scene :is(input,select,textarea){display:none}#scene button{min-height:0;padding:0;background:none}
.ge-scroll{mask-image:none;overflow:visible}.ge-scroll>svg{flex:1 1 auto;min-width:0;max-width:none}.ge-scroll::after{display:none}
`;
