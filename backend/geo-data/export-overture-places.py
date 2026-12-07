import argparse
import json
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlparse
from urllib.request import urlopen

import duckdb


def get_json(url):
    origin = urlparse(url)
    if origin.scheme != 'https' or origin.netloc != 'stac.overturemaps.org':
        raise ValueError(f'Unexpected Overture catalog URL: {url}')
    with urlopen(url, timeout=30) as response:
        return json.load(response)


def overlaps(bounds, extent):
    west, south, east, north = bounds
    return west <= extent[2] and east >= extent[0] and south <= extent[3] and north >= extent[1]


def parquet_files(release, bounds):
    collection = get_json(f'https://stac.overturemaps.org/{release}/places/place/collection.json')
    for link in collection['links']:
        if link['rel'] == 'item':
            item = get_json(link['href'])
            if overlaps(bounds, item['bbox']):
                href = item['assets']['aws']['href']
                origin = urlparse(href)
                if origin.scheme != 'https' or origin.netloc != 'overturemaps-us-west-2.s3.us-west-2.amazonaws.com':
                    raise ValueError(f'Unexpected Overture data URL: {href}')
                yield href


def export_places(files, bounds):
    west, south, east, north = bounds
    with duckdb.connect() as database:
        extension = os.environ.get('TROPIO_DUCKDB_HTTPFS')
        if extension:
            database.load_extension(extension)
        else:
            database.install_extension('httpfs')
            database.load_extension('httpfs')
        result = database.execute('''
            SELECT names.primary AS name, bbox.xmin AS lon, bbox.ymin AS lat,
                   taxonomy.primary AS category, operating_status AS status,
                   list_distinct(list_transform(sources, source -> source.dataset)) AS sources
            FROM read_parquet(?)
            WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ?
              AND names.primary IS NOT NULL
            ORDER BY id
        ''', [files, west, east, south, north])
        columns = [column[0] for column in result.description]
        return [dict(zip(columns, row)) for row in result.fetchall()]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('output', type=Path)
    parser.add_argument('--bbox', type=float, nargs=4, required=True, metavar=('WEST', 'SOUTH', 'EAST', 'NORTH'))
    parser.add_argument('--release')
    args = parser.parse_args()
    west, south, east, north = args.bbox
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        parser.error('Invalid bounding box')
    release = args.release or get_json('https://stac.overturemaps.org/catalog.json')['latest']
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}\.\d+', release):
        parser.error('Invalid Overture release')
    files = list(parquet_files(release, args.bbox))
    places = export_places(files, args.bbox) if files else []
    if not places:
        parser.error('No Overture places in the selected area')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=args.output.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            json.dump({'release': release, 'places': places}, handle, ensure_ascii=False, separators=(',', ':'))
            handle.close()
            temporary.replace(args.output)
        finally:
            temporary.unlink(missing_ok=True)
    print(f'{release}: {len(places)} places in {args.output}')


if __name__ == '__main__':
    main()
