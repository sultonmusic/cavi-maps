# Cavi Maps: local geography

The application renders MapLibre GL vector tiles that the browser encodes from the same-origin JSON bundles (`lib/mvt.ts`); nothing is fetched from a tile server. It does not use OpenStreetMap's tile servers, Overpass at runtime, remote map styles, or a remote routing service.

Source: https://download.geofabrik.de/asia/tajikistan.html (2026-09-06 extract).
License: OpenStreetMap contributors, ODbL 1.0. See public/atlas-data/LICENSE.txt.

Rebuild data:
1. Put tajikistan.osm.pbf in the parent directory of the project.
2. Install scripts/requirements-atlas.txt with Python 3.13.
3. Run python scripts/build-atlas.py.
4. Run python scripts/add-country-border.py.
5. Run python scripts/split-graph.py.
6. Run python scripts/bundle-tiles.py.
7. Run node scripts/check-renderer.mjs and node scripts/check-routing.mjs --real.

Geometry tiers: 7 (country), 10 (regions), 13 (local geometry, overzoomed to 19). Only tiers 10 and 13 carry the asphalt style, so admin asphalt is hidden below zoom 10 to match. `check-mvt.mjs` decodes an encoded tile and `check-shaydon.mjs` verifies the shipped Shaydon dataset. `extract-shaydon-osm-buildings.py <pbf> public/shaydon-osm-buildings.json` ships Shaydon's OSM buildings with their ids, so floors set in the admin panel attach to them. Building footprints are kept unsimplified before quantization. Geometry is clipped to tile bounds with a small stroke buffer. Canvas applies the visual style locally. Geographic coverage is limited to the source extract.

Routing runs in a Web Worker (`public/route-worker.js`). The costs and rules are in `public/route-rules.js`, which the worker loads with `importScripts` from next to itself. The graph comes from `scripts/build-route-graph.py` (`python scripts/build-route-graph.py ../tajikistan.osm.pbf public`; run it alone, about 2 minutes and under 1 GB RAM). Each edge's flags carry:
- access: 1 one-way car, 2 no car, 4 no foot, 8 no bike, 16 one-way bike
- road class << 5: 0 unknown, 1 motorway, 2 trunk, 3 primary, 4 secondary, 5 tertiary, 6 unclassified, 7 residential, 8 living street, 9 service, 10 driveway/parking aisle, 11 footway/pedestrian, 12 cycleway, 13 path, 14 steps, 15 track/bridleway
- 512 unpaved, 1024 link, 2048 named or numbered, 4096 crossing

`road-graph.json` has `"modes": 2`. Older graphs (modes 1) still route, with every class treated as 0.

How routes are chosen:
- Walking and cycling weigh each metre by road class and surface. Driving uses typical speeds per class (link and unpaved roads slower). Turns at junctions cost extra, and left turns cost more for cars. U-turns are allowed only at dead ends.
- Start and end snap to the nearest point on a usable road, not the nearest vertex. Paths, steps, tracks and crossings are used only when no ordinary road is close. The planner draws green dotted connectors from А to the route start and from the route end to Б, and fits the preview to А, the route and Б.
- Alternatives are offered only for longer trips (walk 2 km, bike and car 3 km). They are kept only if they are at most 25-30% dearer and 35% longer, share at most 60% with routes already shown, run far enough away from them somewhere, contain no local loop, and do not add many turns. The first card is «Оптимальный»; the others show how many minutes longer they are. A reroute passes the GPS heading so the worker prefers the carriageway the traveller is on.
- Routes are sorted by cost. Time estimates have no traffic data, and turn restrictions are not interpreted.
- `node scripts/check-routing.mjs` tests all of this on synthetic graphs; add `--real` (with `node --max-old-space-size=2000`) for the national graph.

Step 5 of "Rebuild data" (split-graph.py) applies only to the legacy monolithic graph from build-atlas.py; build-route-graph.py already writes split files.

Place pictograms: `lib/poi-icons.mjs` maps OSM tags (amenity, shop, tourism, healthcare, historic, leisure, religion) and admin business categories to a lucide icon name and a rank from 0 to 4. The rank decides which discs show at zoom 12-14 and which one wins a collision. `node scripts/build-poi-glyphs.mjs` turns those icons from the installed lucide-react into plain SVG path data in `lib/poi-glyphs.mjs`, keeping lucide's ISC notice and Feather's MIT notice. The module is committed and has no runtime dependency on lucide. `--check` fails when the file is stale. `lib/poi-draw.ts` draws each `poi:<icon>` image on a canvas at the screen's pixel density when MapLibre asks for it (styleimagemissing), so no sprite or glyph server is needed offline. `node --experimental-strip-types scripts/check-poi-icons.mjs` verifies the whole set.

`check-building-pick.mjs` tests the 3D tap. A tapped pixel is a line of sight from the camera, and `lib/building-ray.mjs` finds where that line first enters a building's walls or its pitched roof. The pure geometry is compared with a brute-force march along random rays. `lib/building-pick.ts` is run against a stand-in pinhole-camera map, including the Khujand case where a tap on a 40 m tower's roof used to land on the ground behind it. Country-house keys are 'cty:<gx>-<gy>:<record index>', so re-running build-country-houses.py or estimate-country-heights.mjs renumbers them. Nothing persists these keys today.

### Estimated heights for the country's houses (AHB2)
`node scripts/estimate-country-heights.mjs [public/atlas-houses]` rewrites every house file from AHB1 to AHB2 in place. It handles one file at a time (a temp file plus a rename, so memory stays low), and running it again changes nothing.

AHB2 adds one flags byte per house:
- bits 0-2: the facade style (1 house, 2 block, 3 office, 4 hall, 5 shop);
- bit 3: the height is an estimate.

Where no source states a height, it is guessed from the footprint's tightest rectangle:
- under 400 m²: no height (the map's 4 m);
- a slab 9.5-15.5 m wide and at least 36 m long that fills 85% or more of its rectangle: 16 m (a Soviet five-storey block);
- 2500 m² and up: 8 m (a hall);
- anything else: 7 m.

Every guess is flagged, so it is never shown as a surveyed height: houses:// features carry `stated` only for heights a source gave. index.json gets format AHB2, counts.estimated and counts.styles.

**After re-running scripts/build-country-houses.py, run scripts/fix-country-overlaps.mjs and then this script again**, then `node scripts/check-country-houses.mjs`, and bump the service-worker cache.

### Road number shields and project numbers
The page loads public/road-routes.json through lib/use-road-routes.ts and hands the roads to the map (atlas.setRoadRoutes), which draws their shields with lib/road-labels.ts after the other labels; a tapped shield opens the road's card. `node scripts/number-main-roads.mjs` (after build-road-routes.py) gives every trunk, primary and secondary road of at least 1 km without an OpenStreetMap number a Cavi Maps project number, CM-1, CM-2, … in public/road-project-refs.json: class first, then length. A road keeps its number across runs and a number is never reused. These are not official: the shield is white with a dashed teal edge (route class 'project'), the card says «проектный номер Cavi Maps — не официальный», an official number always wins, and a number the admin types replaces it. The unnamed strokes it numbers are copied into the file, so the public map does not load road-routes-extra.json for them.

### Admin asphalt baked into the site
`node scripts/bake-admin-roads.mjs` copies the published street edits (Firestore roadEdits, readable by any visitor) into public/admin-roads.json. The page draws them at once and the live feed takes over when it is in, so admin asphalt no longer waits for Firebase. Order before a build: bake-admin-roads.mjs, move-houses-off-roads.mjs (keeps houses off the admin's asphalt too), fit-asphalt-to-houses.mjs (adds `narrow` to each edit, and now also measures Shaydon's own footprints, which the country files leave out).

Far out (below zoom 13) the road layers show the tiles alone: the live layers (asphalt loaded near the view and the admin's streets) start at 13, so a quarter's street no longer stays drawn after zooming away. A tapped number shield lights up the road's ways on their own asphalt, lane by lane. The national border is a dashed violet line over a soft band.

### Houses standing on the asphalt
Streets keep their full width everywhere: narrowing them beside houses broke them into uneven pieces, so fit-asphalt-to-houses.mjs now only clears `narrow` (`--narrow` brings the old behaviour back). `node --max-old-space-size=4096 scripts/move-houses-off-roads.mjs [--dry]` moves every country and Shaydon house that stands on a street of public/atlas-roads or on the admin's asphalt straight back from it, unturned, until its nearest wall is the half carriageway (lib/lanes.mjs) plus a 0.3 m kerb from the centre line. At most 12 m; the neighbours it would then cover move with it by the same step (a group of up to 8), unless that puts one of them on a street. Run it twice (groups settle), after fix-country-overlaps.mjs. Shaydon houses keep their index.

### Selections
A tapped house lights up whole: 'selection-3d' extrudes the selection 15 cm outside the walls and 15 cm above the roof (page.tsx passes `atlas:drawn-height`). A tapped two-way street lights up only the carriageway on the tapped side (setSelection's `extra.at`); one picked from search, on its centre line, lights up both.

All house walls and roofs share one grey (HOUSE_TONES holds it eight times, so a country house still rises by its tone number against roof fighting).

### Houses standing on each other
build-country-houses.py drops a Microsoft footprint only when one middle lies inside the other outline, so footprints a few metres off their OpenStreetMap twin, or straddling a wall, stayed: about one house in six crossed another. `node --max-old-space-size=4096 scripts/fix-country-overlaps.mjs [folder] [--dry]` settles them with the exact shared area (lib/house-overlap.mjs):
- a stated height goes first, then the record written earlier (OpenStreetMap before Microsoft);
- a crossing under 2 % (0.5 m² at least) is a shared wall and stays;
- a house sharing half its area with a better one is a copy, and one sharing 40 % with several better ones together is a merged blob: both are dropped;
- otherwise the house is cut back along one wall line of the better house, if that loses at most a tenth of what stands outside it; failing that, a quarter shared drops it;
- a stated tower 3 m above the house it stands in stays whole; a house cut to under half goes.

Cut houses move to the file of their new middle; records after a dropped one move up, so `cty:` keys and the shed's record number in check-landmarks.mjs change (33101 became 32036). index.json counts.overlaps keeps the totals, and check-country-houses.mjs subtracts the dropped ones and checks central Dushanbe holds no copies.

Shaydon: `node scripts/fix-shaydon-duplicates.mjs` removes appended footprints (counted in `additions`) that share half an area with an earlier one; earlier houses keep their `ms:<index>`. add-shaydon-buildings.py now uses the shared area too, and check-shaydon.mjs fails on any two footprints sharing half the smaller one.

### Facade and detail check
`node scripts/check-facades.mjs` tests lib/facades.mjs, lib/mesh-kit.mjs and lib/greenery.mjs:
- decals per wall, floor and door; parapets and rooftop boxes (none over a courtyard house);
- wall tones, and the light matching MapLibre's extrusion shading;
- shop fronts and the vertex budget;
- street and park trees clear of houses, carriageways, junctions and water;
- the roof pattern and park trees fixed to the world across rebuilds.

It then builds one real neighbourhood, central Khujand, from public/atlas-houses. That must stay under 90k decal and 40k solid vertices, and under 150 ms of the process's own processor time (best of five), so a busy machine does not fail it.

### How building detail works
Up close (from z15.9, in full by z16.5), lib/detail-layer.ts (custom layer 'city-detail', drawn under the selection) dresses the extruded houses within about 450 m of the view centre:
- window grids per 3 m floor, from three floors up (PLAIN_FLOORS: one- and two-storey homes keep plain walls; a shop front still shows);
- shop fronts where a shop, café, pharmacy or bank stands;
- entrance doors with canopies;
- grey roofs behind white parapets, stair housings and AC boxes;
- soft contact shadows;
- decorative street and park trees (STREET_TREES in lib/greenery.mjs, now off: only mapped trees show), never in water.

Walls take one of eight light tones under a map-anchored light (BUILDING_LIGHT), so their shading no longer turns with the screen, and the extrusions are opaque from z15. Roofs turn grey as the map tilts (8-30°). The roof pattern and the park trees are fixed in Web Mercator, so they do not jump when the mesh is rebuilt. A country house's tone and its small height lift (at most 0.28 m, against roof flicker where footprints overlap) come from lib/facades.mjs outlineTone/liftedHeight, both in the houses:// tiles and in the detail mesh.

Shop fronts come from every place the map has shown so far (atlas.setPoints feeds detail.addPlaces). A category filter never takes one away, and only a newly seen shop near the middle triggers a rebuild. New houses, streets or mapped trees call detail.invalidate().

On phones with 2 GB of memory or less, the radius shrinks to 320 m. The Profile switch «Подробные здания» (lib/profile-store.ts readBuildingDetail, atlas.setBuildingDetail) turns the layer off; `atlas.buildingDetailStats()` reports the last rebuild. The GL and mesh helpers shared by every custom 3D layer live in lib/gl-kit.ts and lib/mesh-kit.mjs.

### Landmarks
`check-landmarks.mjs` checks the hand-modelled landmarks in lib/landmarks.mjs, drawn by lib/landmark-layer.ts (custom layer 'landmarks', before 'selection-fill'). For the National Stadium it checks that:
- the model sits on OSM way 1076243310 within 0.6 m
- it stays at or under 110,000 vertices, and day and night share one layout
- every vertex stays inside the paved apron and the layer's culling extent
- its verge trees stay at least 20 m, and the apron edge at least 6 m, from every street line in public/atlas-data
- exactly house #32036 of public/atlas-houses/2830-1571.bin is hidden, both directly and through the houses:// tile filter at zoom 13-16
- it answers taps and search («центральный стадион»)
- the facade switches to night at 19:30-05:30 Dushanbe time

In the app, the tap finds the stadium along the line of sight among the buildings (landmarks.solids() in the pick catalogue) and, below the houses' zoom, by its on-screen silhouette after house-number labels; either opens its place. page.tsx adds landmarkPlaces() to the places from places.json unless places.json already has the id.

If scripts/build-country-houses.py or fix-country-overlaps.mjs is re-run, look up the shed's new record index and update 32036. To add a landmark, append a LANDMARKS entry with its own build(night) generator, reusing meshWriter, roundedRing and box.

### Brand and app icons
- The platform name and byline (Cavi Maps, by Capline Group) live in `lib/brand.mjs`: `APP_NAME`, `APP_BYLINE`, `APP_TITLE`, `APP_ADMIN_TITLE`, `APP_SPOKEN` ('Кави Мапс', used by the voice), `APP_COLOR` and `APP_VERSION`. The mark is `components/cavi-mark.tsx`: `<CaviMark size={28}/>` draws the green tile, and `variant="glyph"` draws only the white C and dot in `currentColor`. The map label, the desktop eyebrow, the About sheet (with `Cavi Maps {APP_VERSION}`) and the admin logo/login use them.
- `python scripts/make-app-icons.py [out-dir] [--preview sheet.png]` redraws `public/favicon.svg`, `icon-192.png`, `icon-512.png` and `icon-maskable-512.png` from one 64-unit grid. It uses Pillow only, runs in under a second and needs under 100 MB.
- `node scripts/check-brand.mjs` fails on any user-visible old product name (the word before the rebrand, in Latin or Cyrillic) left in pages, code strings, the service worker and the docs. It also checks the page title, the web-app manifest and its PNG sizes, that `favicon.svg` matches CaviMark, and that the static HTML pages use only relative links. Kept on purpose: AtlasGL-style code names, `atlas:*` tags, `atlas-*` storage keys and folders, the SW cache prefix and the 'Atlas Local CA' certificate.
- `node scripts/build-offline-manifest.mjs [dist-folder]` (run by `npm run build`) also writes `dist/offline-sizes.json`, the size of every savable map, house, road, thing, walk and graph file, and adds `dataDate` (from `atlas-data/index.json`) and `builtAt` to `dist/offline-manifest.json`. `road-routes.json` is precached only when the build contains it.
