export const offlineTripStyle = `
:root { color-scheme: light; color: #18312b; background: #f3f5ee; font: 16px/1.5 system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; }
header { background: #fff; border-bottom: 1px solid #d3e0d7; }
header > div, main { width: min(100% - 2rem, 66rem); margin: auto; }
header > div { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 3.5rem; }
header b { color: #075b62; font-size: 1.125rem; }
header a { display: inline-flex; align-items: center; min-height: 2.75rem; }
main { padding-block: clamp(1.25rem, 4vw, 3rem); }
h1, h2, h3, p, figure { margin: 0; }
h1 { font-size: clamp(1.65rem, 4vw, 2.65rem); line-height: 1.12; letter-spacing: -.035em; }
h2 { font-size: 1.2rem; line-height: 1.3; }
h3 { font-size: 1rem; }
p, .muted { color: #49635b; }
a { color: #075b62; text-underline-offset: .18em; }
a:focus-visible, button:focus-visible { outline: 3px solid #075b62; outline-offset: 3px; }
.status { color: #075b62; font-weight: 650; margin-bottom: .4rem; }
.intro { max-width: 52ch; margin-top: .6rem; }
.workspace { display: grid; gap: 1rem; margin-top: 1.35rem; }
.map { border: 1px solid #cfddd4; border-radius: 1rem; overflow: hidden; min-width: 0; background: #fff; }
.map-viewport { position: relative; background: #edf0e2; }
.map svg { display: block; width: 100%; aspect-ratio: 4 / 3; }
.map-controls { position: absolute; right: .6rem; bottom: .6rem; display: flex; gap: .3rem; }
button { cursor: pointer; font: inherit; }
.map-controls button { min-width: 2.75rem; min-height: 2.75rem; border: 1px solid #b7cdc2; border-radius: .55rem; background: #fff; color: #075b62; font-size: 1.1rem; }
.map-controls button:disabled { opacity: .6; cursor: default; }
figcaption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .35rem .8rem; padding: .65rem .85rem; font-size: .78rem; }
.base-land { fill: #e0ead4; fill-rule: evenodd; }
.base-park { fill: #cfdfbd; fill-rule: evenodd; }
.base-water { fill: #aacfd5; fill-rule: evenodd; }
.base-waterway { fill: none; stroke: #aacfd5; stroke-width: 1; }
.base-road, .base-main-road { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.base-road { stroke: #fffaf0; stroke-width: 1.4; }
.base-main-road { stroke: #ead3a5; stroke-width: 2.8; }
.route-halo, .route-line { fill: none; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.route-halo { stroke: #fff; stroke-width: 7; }
.route-line { stroke: #075b62; stroke-width: 4; }
.map-marker circle { fill: #075b62; stroke: #fff; stroke-width: 2; }
.map-marker text { fill: #fff; font: bold 16px system-ui; text-anchor: middle; dominant-baseline: central; pointer-events: none; }
.map-marker:focus-visible circle { stroke: #ef9c46; stroke-width: 4; }
.panel { background: #fff; border: 1px solid #cfddd4; border-radius: 1rem; padding: 1rem; }
.panel + .panel { margin-top: .8rem; }
.panel p { margin-top: .35rem; }
.panel ol { padding-left: 1.35rem; margin: .55rem 0 0; }
.panel .route-days { padding-left: 0; list-style: none; }
.route-days time { display: block; color: #49635b; margin-top: .2rem; font-size: .875rem; }
.panel li { padding-block: .5rem; }
.panel li + li { border-top: 1px solid #e3ebe2; }
.panel li:target { outline: 2px solid #075b62; outline-offset: .15rem; border-radius: .25rem; }
.panel img { width: 100%; max-height: 12rem; object-fit: cover; border-radius: .5rem; margin-top: .5rem; }
.saved { margin-top: .9rem; font-size: .8rem; }
@media (min-width: 48rem) { .workspace { grid-template-columns: minmax(0, 1.9fr) minmax(14rem, 1fr); align-items: start; } }
[data-offline-trip]:not([data-navigation-active]) .navigation-only, [data-navigation-active] .offline-overview { display: none; }
[data-navigation-active] .workspace { grid-template-columns: minmax(0, 1fr); margin-top: 0; }
[data-navigation-active] .map > figure > figcaption { justify-content: flex-end; padding-block: .4rem; }
[data-navigation-active] .map svg { height: clamp(17rem, 49svh, 36rem); aspect-ratio: auto; }
[data-navigation-active] .map-controls { top: .65rem; bottom: auto; }
.navigation-button { min-height: 2.75rem; border: 1px solid #b7cdc2; border-radius: .65rem; padding: .5rem .85rem; background: #fff; color: #075b62; font-weight: 650; line-height: 1.25; }
.navigation-button:hover:not(:disabled) { background: #e8f1eb; }
.navigation-button:disabled { opacity: .63; cursor: default; }
.navigation-start { margin-top: .9rem; background: #075b62; color: #fff; }
.navigation-start:hover:not(:disabled) { background: #06464d; }
.navigation-heading { padding: .9rem 1rem; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .55rem .85rem; }
.navigation-heading h1 { font-size: clamp(1.2rem, 2.3vw, 1.75rem); line-height: 1.18; letter-spacing: -.025em; }
.navigation-heading p { margin-top: .3rem; line-height: 1.25; }
.navigation-heading-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .8rem; }
.navigation-heading-actions > span { padding: .23rem .65rem; border-radius: 2rem; background: #e5efe8; color: #235a48; font-size: .82rem; font-weight: 650; }
.navigation-map-overlay { position: absolute; inset: auto .65rem .65rem; display: flex; justify-content: space-between; align-items: end; gap: .45rem; pointer-events: none; }
.navigation-map-overlay > * { pointer-events: auto; }
.navigation-map-overlay button { max-width: 53%; }
.navigation-legend { display: flex; flex-wrap: wrap; gap: .2rem .65rem; padding: .45rem .55rem; background: #f9fbf5; color: #38564d; border: 1px solid #cfddd4; border-radius: .65rem; font-size: .78rem; }
.navigation-legend span { display: flex; align-items: center; gap: .35rem; white-space: nowrap; }
.navigation-legend span::before { content: ''; width: 1rem; border-top: 3px solid #176a53; }
.navigation-legend span + span::before { border-color: #3c6782; border-top-style: dashed; }
.navigation-completed, .navigation-remaining { fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-width: 4; vector-effect: non-scaling-stroke; }
.navigation-completed { stroke: #176a53; }
.navigation-remaining { stroke: #3c6782; stroke-dasharray: 6 6; }
.navigation-waypoints circle, .navigation-waypoints rect { fill: #fff; stroke: #3c6782; stroke-width: 2; vector-effect: non-scaling-stroke; }
.navigation-waypoints text { fill: #18312b; font: 650 20px system-ui, sans-serif; text-anchor: middle; paint-order: stroke; stroke: #f3f5ee; stroke-width: 4; stroke-linejoin: round; }
.navigation-location { display: none; }
.navigation-location[data-position-visible] { display: inline; }
.navigation-location-ring { fill: #176a53; opacity: .18; }
.navigation-location-marker { fill: #176a53; stroke: #fff; stroke-width: 2; }
.navigation-location-arrow { display: none; fill: #176a53; stroke: #fff; stroke-width: 1.8; stroke-linejoin: round; }
.navigation-location-arrow[data-direction-visible] { display: inline; }
.navigation-location-marker[data-direction-visible] { display: none; }
[data-position-old] .navigation-location-ring { fill: #f7fbf8; opacity: .9; stroke: #4a655c; stroke-width: 2; stroke-dasharray: 3 3; }
[data-position-old] .navigation-location-marker { fill: #4a655c; }
.navigation-details { padding: .75rem 1rem 1rem; border-top: 1px solid #e3ebe2; }
.navigation-metrics { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: .65rem; }
.navigation-metrics > div + div { border-inline-start: 1px solid #cfddd4; padding-inline-start: .65rem; }
.navigation-metrics p { font-size: .82rem; line-height: 1.25; }
.navigation-metrics strong { display: block; font-size: clamp(1.02rem, 1.8vw, 1.3rem); overflow-wrap: anywhere; }
.navigation-metrics .navigation-next-distance { color: #176a53; font-weight: 600; }
.navigation-status { margin-top: .7rem; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .45rem; padding: .55rem .65rem; background: #edf4ee; border-radius: .65rem; font-size: .9rem; }
.navigation-status[data-navigation-warning] { background: #f7ebdc; color: #764725; }
.navigation-status[data-navigation-warning] p { color: #764725; }
.navigation-status[hidden] { display: none; }
@media (max-width: 31rem) {
  [data-offline-trip] { width: calc(100% - 1rem); }
  [data-navigation-active] { padding-block: .6rem; }
  [data-navigation-active] .map svg { height: clamp(16rem, 43svh, 29rem); }
  .navigation-heading, .navigation-details { padding-inline: .75rem; }
  .navigation-legend { flex-direction: column; }
}
`;
