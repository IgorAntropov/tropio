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
`;

export const offlineMapControls = `
const map = document.querySelector('[data-offline-map]');
const controls = document.querySelector('[data-map-controls]');
const initial = map.viewBox.baseVal;
const width = initial.width;
const height = initial.height;
let zoom = 1;
const buttons = [...controls.querySelectorAll('button')];
function render() {
  const viewedWidth = width / zoom;
  const viewedHeight = height / zoom;
  map.setAttribute('viewBox', [(width - viewedWidth) / 2, (height - viewedHeight) / 2, viewedWidth, viewedHeight].join(' '));
  buttons[0].disabled = zoom <= 1;
  buttons[1].disabled = zoom >= 3;
  buttons[2].disabled = zoom === 1;
}
controls.addEventListener('click', (event) => {
  const action = event.target.closest('button')?.value;
  if (action === 'out') zoom = Math.max(1, zoom / 1.5);
  if (action === 'in') zoom = Math.min(3, zoom * 1.5);
  if (action === 'reset') zoom = 1;
  render();
});
render();
`;
