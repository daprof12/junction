# The Abuja map

`abuja-map.json` holds the streets, water, parks and well-known places that Junction draws and works out routes on.

- **Source:** OpenStreetMap, downloaded on 22 December 2026. © OpenStreetMap contributors.
- **Licence:** [Open Database Licence (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

What the licence asks of us:

1. Every map shows "© OpenStreetMap contributors", linked to openstreetmap.org/copyright. The map does this itself; do not remove it.
2. If this file, or a changed copy of it, is given to anyone, it must stay under the same licence. Junction's own code, users and trips are not covered by it.

## Refreshing it

Roads change, so refresh it every few months, and again before launch.

1. Download the area from an Overpass server: roads with `out body geom`, water, parks and places with `out geom`, for 8.85 to 9.25 north and 7.2 to 7.62 east.
2. `node tools/build-map.mjs raw.json apps/server/map/abuja-map.json`
3. `npm test`, then restart the server.

## Limits

- There is no live traffic. Times come from the kind of road.
- Smaller streets and one-way rules are only as good as OpenStreetMap is for Abuja.
- Only Abuja is covered. Another city needs its own file.
