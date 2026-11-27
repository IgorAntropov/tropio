# Подложка офлайн-пакета Томска

Генератор читает байтовые диапазоны официального снимка `20261122_124456_pt` OpenFreeMap. Координаты покрытия в WGS 84 — `[84.90, 56.427, 84.99, 56.51]`. Выход содержит области землепользования, воду и транспортную сеть из 35 тайлов z14. Геометрия обрезана по границам тайлов и области. В пакете используется собственный стиль, которому достаточно этих векторных данных. [Архив OpenFreeMap](https://btrfs.openfreemap.com/areas/planet/20261122_124456_pt/tiles.pmtiles)

```sh
npm --prefix tools/offline-map ci --ignore-scripts
npm --prefix tools/offline-map run tomsk
```

Результат сохраняется в `frontend/server/assets/offline-map/tomsk.geojson.gz`. Скрипт сверяет ETag и диапазоны HTTP 206, ограничивает суммарное чтение восьмью МиБ и выводит контрольную сумму распакованной подложки. При замене снимка нужно обновить версию источника, сверить границы и повторить браузерную проверку офлайн-пакета. [Индекс снимков](https://btrfs.openfreemap.com/dirs.txt)

Геоданные получены из OpenStreetMap, схема тайлов — OpenMapTiles, источник снимка — OpenFreeMap. Лицензия геоданных — ODbL 1.0. [Атрибуция OpenStreetMap](https://www.openstreetmap.org/copyright) · [Лицензия ODbL](https://opendatacommons.org/licenses/odbl/1-0/) · [OpenMapTiles](https://openmaptiles.org/) · [OpenFreeMap](https://openfreemap.org/)
