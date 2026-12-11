# PlotMap 360

An interactive plot viewer for a residential plotting project, in the style of Spacer: a full-screen satellite map
with a dark interface, tap-a-plot details, status and zone colouring, search, 3D tilt, WhatsApp enquiries, and a Manage mode to edit the
layout, prices and statuses. It is a static website: no build step and **no API key is needed**.

## Run it

```
npx http-server . -p 8000 -c-1
```

`-c-1` turns off caching so edits show up when you refresh.

Open <http://127.0.0.1:8000/>. Use a local web server like this rather than opening `index.html` from disk. An
internet connection is needed for the satellite tiles and the map library.

## What the viewer does

| Control | What it does |
| --- | --- |
| Tap a plot | Highlights it and shows its edge lengths, measured area, size, facing, zone and price. |
| **Status** / **Zones** | Colour plots by availability, or by block. Both off shows a neutral layout. The legend shows counts. |
| **Search** | Find a plot by number, filter by status, price range and facing. Non-matching plots dim on the map. The list is also the keyboard and screen-reader route to every plot. |
| **3D** / compass | Tilts the map and raises the plots. The compass follows rotation; press it to face north. |
| Home / Share | Reset the view; copy or share a link that opens on a plot (`#plot=B-07`). |
| **WhatsApp** | Opens a chat with a message naming the project and the selected plot. |
| **Gallery**, **Brochure**, **Info** | Photos from `config.js`; a PDF link or a printable price and availability sheet; project facts and the disclaimer. |
| **GPS** / **Locate** | Show where you are relative to the site; open driving directions to the entrance in Google Maps. |
| Layers (sliders button) | Satellite or street basemap, plot numbers, roads, area units (sq ft, sq m, sq yd). |

Keyboard: `/` opens search, `Esc` closes the open panel or plot.

## What changed from the earlier preview

- **No Google key or billing needed.** Free satellite imagery by default; Google Maps remains available as an option.
- **Real measurements.** The old panel said every plot was 25 × 50 ft (1,250 sq ft), but the plots it drew were about
  40 × 64 ft (2,500 sq ft), because 64 plots do not fill a 7.15 acre parcel at that size. Area, size, edge lengths and
  facing are now measured from the drawn polygons.
- **Two layouts.** *Original grid* keeps your 16 × 4 = 64 plot concept. *True plot size* lays out plots of the size you
  enter inside the same boundary: 25 × 50 ft gives 162 plots in three blocks with 30 ft roads and cross roads, covering
  about 64% of the parcel. Change the size in Manage, Layout.
- **Editable.** Statuses, prices, zones and notes per plot; bulk status; draggable boundary corners; CSV and GeoJSON
  export; CSV import.
- **Coordinate checks.** Typing a latitude like `211.007809` is rejected with a clear message instead of drawing a
  wrong parcel. Your corner A is still read as `21.007809`.
- Mobile layout with a compact bottom sheet, 22 automated tests for the geometry, layout and data code.

## Manage mode (Layers, Open manage tools)

- **Layout**: Original grid or True plot size, with a live preview of plot count, average size and land coverage.
- **Corners**: edit the four coordinates or drag the handles on the map. A top-left, B top-right, C bottom-right,
  D bottom-left. Invalid or crossed corners are refused.
- **Data**: export plots as CSV, export the layout as GeoJSON, import a CSV of statuses and prices, set the status of
  all filtered plots, reset everything.
- Select a plot and its card gains an editor for status, price, zone and notes.

**Edits are stored in this browser only.** There is no server and no login, so this is a demonstration and
single-person editing tool. Export CSV or GeoJSON to keep or share your data.

## Set it up for a project: `config.js`

Project name and tagline, description and disclaimer, brand colour, the four corners, an optional entrance position,
the WhatsApp number (international format without `+`, for example `919876543210`), a brochure PDF link, gallery
images, the default price per sq ft, the layout defaults and the imagery source. Do not put secret keys in this file.

## Google Maps (optional)

Layers, Google Maps: paste your own Maps JavaScript API key (enable the API and billing, and restrict the key to your
website), then choose Use Google Maps. The key is kept only in this browser. If Google rejects the key the viewer
returns to the free satellite on its own. `google-map-preview.html` opens the viewer in Google mode.

The Google engine was adapted from your earlier page and tested only with an invalid key (plots, roads and the
fallback worked; Google imagery itself could not be checked). Treat it as untested until you have tried it with your key.

## Moving to the PlotView platform

Export **Layout (GeoJSON)**. It imports unchanged into PlotView: create a project, add a layout with coordinate
system `EPSG:4326`, then post the file to `/api/v1/layouts/{id}/import`. This was tested against the PlotView API: the
64 plot and 162 plot layouts both imported with no validation errors. PlotView then adds real accounts, roles, an audit
trail, status history, public pages and lead capture.

## Accuracy and limits

- The boundary follows the four coordinates you supplied. Plot positions, sizes, road widths and orientation are an
  illustrative layout, not survey-calibrated and not a sanctioned plan. Verify with a licensed surveyor and the
  planning authority.
- Default statuses and prices are demonstration data (₹500 per sq ft).
- Measurements use WGS84 formulas; they agree with PlotView's own area calculation to about 0.3%.
- Imagery is Esri World Imagery, free for development; confirm its terms before commercial use. Street maps are
  OpenStreetMap, which asks for light use. Imagery detail ends near zoom 18; zooming further enlarges those tiles.

## Tests

```
node --test tests/geo.test.js
```

Needs Node 20 or newer. Covers area and bearing maths, corner validation, both layouts (no overlaps, all plots inside
the parcel), pricing rules, CSV import and export (including spreadsheet formula protection) and the GeoJSON export.

## Files

`index.html`, `css/app.css`, `config.js`, `js/geo.js`, `js/layout.js`, `js/core.js` (pure logic, tested),
`js/map-maplibre.js` and `js/map-google.js` (map engines), `js/app.js` (interface). `backup/` holds your original
files, unchanged.
