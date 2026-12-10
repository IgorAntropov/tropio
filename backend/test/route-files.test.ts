import {
  expect,
  it,
} from 'vitest';
import {
  routeFilePreview,
  routeFileSnapshot,
  serializeRouteFile,
} from '../src/geo/routes/route-files.js';

const namespace = 'http://www.topografix.com/GPX/1/1';
const first = [[84.95, 56.48], [84.952, 56.488], [84.957, 56.481]];
const second = [[84.96, 56.485], [84.961, 56.49]];

function gpx(body: string) {
  return `<gpx xmlns="${namespace}" version="1.1" creator="test">${body}</gpx>`;
}

function points(line: number[][], tag = 'trkpt') {
  return line.map(([lon, lat]) => `<${tag} lon="${lon}" lat="${lat}"/>`).join('');
}

function geometry(coordinates: number[][]) {
  return { type: 'LineString', coordinates };
}

it('round trips the ordered GPX segments and escapes each name', () => {
  const contents = gpx(`<trk><name>Берег &amp; лес &lt;восток&gt;</name><trkseg>${points(first)}</trkseg><trkseg>${points(second)}</trkseg></trk>`);
  const preview = routeFilePreview({ format: 'gpx', contents });
  expect(preview).toEqual({
    segments: [first, second].map(line => ({ name: 'Берег & лес <восток>', geometry: geometry(line) })),
    ignored: [],
  });
  const exported = serializeRouteFile('gpx', preview.segments);
  expect(exported).toContain('Берег &amp; лес &lt;восток&gt;');
  expect(routeFilePreview({ format: 'gpx', contents: exported })).toEqual(preview);
});

it('preserves GeoJSON line coordinates and warns about fields outside the transfer', () => {
  const contents = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'К реке', times: ['2026-12-10T00:00:00Z'] },
        geometry: { type: 'MultiLineString', coordinates: [[first[0], [...first[1]!, 156], first[2]], second] },
      },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: first[0] } },
    ],
  });
  const preview = routeFilePreview({ format: 'geojson', contents });
  expect(preview).toEqual({
    segments: [first, second].map(line => ({ name: 'К реке', geometry: geometry(line) })),
    ignored: ['elevation', 'time', 'other_features'],
  });
  const exported = serializeRouteFile('geojson', preview.segments);
  expect(routeFilePreview({ format: 'geojson', contents: exported })).toEqual({ ...preview, ignored: [] });
});

it('keeps a coincident boundary, an open gap, and a closed loop in the draft topology', () => {
  const lines = [first, [first[2]!, [85, 57]], [...second, second[0]!]];
  const preview = routeFilePreview({
    format: 'geojson',
    contents: JSON.stringify({ type: 'MultiLineString', coordinates: lines }),
  });
  const { points: routePoints, tracks } = routeFileSnapshot(preview, 'bicycle');
  expect(routePoints.map(({ position }) => [position.lon, position.lat]))
    .toEqual([first[0], first[2], [85, 57], second[0], second[1], second[0]]);
  expect(tracks.map(track => track.geometry.coordinates)).toEqual([lines[0], lines[1], second, [second[1], second[0]]]);
  expect(tracks[0]?.end_point_id).toBe(tracks[1]?.start_point_id);
  expect(tracks[1]?.end_point_id).not.toBe(tracks[2]?.start_point_id);
  expect(tracks.every(track => track.status === 'ready' && track.geometry_preserved && track.transport_mode === 'bicycle')).toBe(true);
});

it('reads GPX route points only when a track does not supply the geometry', () => {
  const route = `<rte><name>План</name>${points(first, 'rtept')}</rte>`;
  expect(routeFilePreview({ format: 'gpx', contents: gpx(route) })).toEqual({
    segments: [{ name: 'План', geometry: geometry(first) }],
    ignored: [],
  });
  const track = `<trk><trkseg><trkpt lon="85" lat="56"><ele>200</ele><time>2026-12-10T00:00:00Z</time></trkpt>${points(second)}</trkseg></trk>`;
  expect(routeFilePreview({ format: 'gpx', contents: gpx(route + track) })).toEqual({
    segments: [{ geometry: geometry([[85, 56], ...second]) }],
    ignored: ['elevation', 'time', 'other_features'],
  });
});

it('keeps only route points belonging to their corresponding GPX group', () => {
  const route = `<rte><name>План</name><trkseg>${points(second)}</trkseg>${points(first, 'rtept')}</rte>`;
  expect(routeFilePreview({ format: 'gpx', contents: gpx(route) }).segments).toEqual([
    { name: 'План', geometry: geometry(first) },
  ]);
});

it('keeps complete GPX lines alongside empty or single-point segments', () => {
  const skipped = `<trkseg/><trkseg>${points([second[0]!])}</trkseg>`;
  const complete = `<trkseg>${points(first)}</trkseg>`;
  const contents = gpx(`<trk><name>Берег</name>${skipped}${complete}</trk>`);

  expect(routeFilePreview({ format: 'gpx', contents })).toEqual({
    segments: [{ name: 'Берег', geometry: geometry(first) }],
    ignored: ['other_features'],
  });
  expect(() => routeFilePreview({ format: 'gpx', contents: gpx(`<trk>${skipped}</trk>`) }))
    .toThrow('INVALID_ROUTE_TOPOLOGY');
});

it('rejects unusable geometry and invalid or oversized input', () => {
  expect(() => routeFilePreview({ format: 'geojson', contents: JSON.stringify(geometry([[85, 56], [85, 56]])) }))
    .toThrow('INVALID_ROUTE_TOPOLOGY');
  expect(() => routeFilePreview({ format: 'geojson', contents: JSON.stringify(geometry([[181, 56], [85, 56]])) }))
    .toThrow('INVALID_REQUEST');
  expect(() => routeFilePreview({ format: 'gpx', contents: '<!DOCTYPE gpx>' + gpx('') })).toThrow('INVALID_REQUEST');
  expect(() => routeFilePreview({ format: 'gpx', contents: '<gpx version="1.1"/>' })).toThrow('INVALID_REQUEST');
  expect(() => routeFilePreview({ format: 'geojson', contents: 'я'.repeat(262145) })).toThrow('INVALID_REQUEST');
  const tooManyVertices = Array.from({ length: 10_001 }, () => [85, 56]);
  expect(() => routeFilePreview({ format: 'geojson', contents: JSON.stringify(geometry(tooManyVertices)) }))
    .toThrow('INVALID_REQUEST');
  const tooManySegments = Array.from({ length: 257 }, () => second);
  expect(() => routeFilePreview({ format: 'geojson', contents: JSON.stringify({ type: 'MultiLineString', coordinates: tooManySegments }) }))
    .toThrow('INVALID_REQUEST');
  const tooManyLoops = Array.from({ length: 129 }, () => [...second, second[0]]);
  expect(() => routeFilePreview({ format: 'geojson', contents: JSON.stringify({ type: 'MultiLineString', coordinates: tooManyLoops }) }))
    .toThrow('INVALID_REQUEST');
});
