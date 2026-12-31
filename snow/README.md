# Mill Bay / Malahat · Winter Road Maintenance Class Map (v02)

A **new public, password-free** web app for CVRD Electoral Area A. It is deliberately separate from the election canvassing application.

## How to publish

Create a new folder named **`winter`** in your GitHub Pages `voteshane` repository. Upload **all** files in this ZIP into that folder, preserving the `data` subfolder. The resulting address is expected to be:

`https://www.shaneryan.ca/winter/`

Alternatively, host the folder as its own static website; no build step or database is required. Open through a web server (such as GitHub Pages), not by double-clicking index.html from the file system.

## What it does

- Search a civic address and choose a result from CVRD's public **Address BC** map service.
- Show the address on the map and the nearest **Ministry of Transportation winter road-maintenance classification** (A–F), **when the nearest mapped road is sufficiently close**.
- Colour official classified **road segments** by class. Tap any coloured road for its precise class.
- Use a lightweight local index of 1,740 address strings extracted from the previous app only to help suggest addresses; other addresses can still be searched through the live CVRD layer.
- Include an Area A boundary for orientation.
- **No names, voter records, email addresses, telephone numbers, campaign password, Supabase keys, tracking or analytics.**

## Authoritative sources

- Ministry of Transportation (MOT) Highway Maintenance Class, Government of British Columbia, field `WINTER_CLASS_RATING` — [BC Data Catalogue](https://catalogue.data.gov.bc.ca/dataset/ministry-of-transportation-mot-highway-maintenance-class); [ArcGIS Feature layer](https://delivery.maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_imagery_and_base_maps/MapServer/7). Road geometry and class values are fetched live on page load.
- CVRD AddressBC public map service — [ArcGIS AddressBC layer](https://maps.cvrd.ca/mapservices/rest/services/AddressBC/MapServer/0).
- Class definitions: [BC Highway Maintenance Agreement](https://www2.gov.bc.ca/assets/gov/driving-and-transportation/transportation-infrastructure/highway-bridge-maintenance/highway-maintenance/maintenance-agreements/mot_maintenance_agmt_revised_2020-02-01.pdf).
- Map background © OpenStreetMap contributors. Base area boundary reused from the original Area A map.

## Important limitations

Winter maintenance classes belong to **road segments**, not to parcels. For an address, the app reports the class of the closest mapped ministry road, with an approximate distance. This can be misleading for houses on long driveways or near multiple roads, so the app indicates when the nearest road is too far away to confidently classify the address. Users can tap the actual road directly for its class.

The app does not show real-time plow locations or a guaranteed plowing schedule. Some roads may be private or outside MoT maintenance jurisdiction. Both official map services require internet access and may change their public APIs in the future.

## Privacy verification

The ZIP contains only `index.html`, `app.css`, `app.js`, `README.md`, `data/addresses.json` (address strings only), and `data/area_boundary.geojson` (boundary geometry only). No `voter_names.json` or voter-related API / database is included.

## Version 02 — map rendering repair
- The official Ministry winter-maintenance class lookup and address reference list are unchanged.
- Replaced the forced Canvas renderer with SVG so road lines and selected-address dots render more reliably on desktop and Android Chrome.
- Recalculates the Leaflet viewport size when the flex map container changes, after selecting addresses, and after layout/phone orientation changes.
- Address zoom is non-animated to avoid partially rendered map tiles.
- If the third-party OpenStreetMap background tile service fails, a **Try another map** control appears. Clicking it switches to an OpenStreetMap-derived OpenTopoMap background. The class lines and lookup can still work without the basemap; the background imagery depends on network/service availability.
- Highlights the selected road segment to distinguish it from nearby streets.
- Does not contain voter names or sensitive canvassing information. No password.


## Version 03 — Leaflet CSS integrity fix

Corrected the Leaflet 1.9.4 CSS subresource integrity digest to the official release value (the previous digest caused Chrome to block the stylesheet). JavaScript digest unchanged. Updated local asset cache query versions and on-screen build watermark to 03.


## Version 04 — unclassified roads and clearer header

- The header now reads **Mill Bay / Malahat** / **Winter road maintenance**, with a prominent “Data provided as is” note linking directly to the official BC Ministry of Transportation dataset.
- The legend includes **Unclassified / No data** with a white outlined swatch, matching roads that have no coloured winter-class overlay. This is not a Ministry Class G and does not mean the road receives no winter service.
- At mobile widths the seven legend entries wrap rather than hiding the unclassified category offscreen.
- Where no reliable nearby class can be attributed to a searched address, the results display **Unclassified / No data**. A nearby road class is labelled as **nearest classified road**, not an assertion about the road serving the address.
- All A–F road colours and map data sources remain unchanged. No voter information, tracking or password has been added.


## Version 05 — fast repeat visits and honest loading feedback

- After a successful live download, the A–F road-class GeoJSON is stored in the visitor's **IndexedDB** browser cache. Repeat visits to the same website/browser show the coloured lines from that cache without waiting on the Ministry server.
- If the saved classes are at least 24 hours old, the app displays them immediately while refreshing them in the background. If the service is unreachable it continues showing the saved data and explains that the live update failed. Cached classifications are not real-time plow data.
- A first-time visitor (or someone who cleared site data / uses a new browser) still needs to fetch the official service. A prominent, indeterminate loading indicator displays seconds elapsed and a *rough* 30-second first-load guide; no fabricated percent-complete or exact ETA is used.
- If the live request fails and there is no cache, the panel offers a **Try loading again** button. Cached data survives ordinary reloads, but not browser storage deletion or some private browsing modes.
- Address lookup, maintenance colours, and all-voter-data-free/public access are unchanged. The version marker is 05.
