# Local first, then stream

[Choose a stop](../hemp/story/ChooseStop.xml) · [Checks](../hemp/scenario/ChooseStop.xml) · [Offline guidance](voice.md)

Show usable local results immediately. Read installed data and the browsing cache before requesting missing data.
Keep search text, microphone audio, history and saved pins on the phone. Tile requests disclose the general map area.
Use the streaming switch for automatic map requests. Keep sharing under the traveler’s control.

| Task | Local source | Network fallback |
| --- | --- | --- |
| Browse | Installed map, overview and cached tiles | Load missing visible land and road tiles. Cache successful reads. |
| Search this area | Visible places, addresses and paths in installed sections and cached tiles | Fetch missing visible Overture tiles. Filter on the phone. |
| Find a destination | Search installed maps and saved locations first | Read missing tiles automatically. Keep the query on the device. |
| Walk | Use the installed walking graph and local voice | Offer a route area download when coverage ends. Never infer connectivity from display tiles. |
| Voice input | Embedded English recognizer | Keep typing available. Never upload sound. |
| People | Show last available information with its age | Refresh authorized connections when online. Never claim delivery without confirmation. |
| Offline trip | Reuse completed sections | Download the selected section explicitly. Keep installed sections separate from the browsing cache. |

## Business names and cities

A street drawing does not prove business coverage. The starter walking sections cover only part of each city.
Search a business name with a city suffix even when the store is outside the visible map.
Rank the exact name above service departments. Show the address from the venue record.
The [starter index](../android/regions/venues.py) covers a five-by-five tile grid around each US walking sample.
For other recognized cities, check place tiles within a 10 km square around the city center.
Read missing tiles only when streaming is on. Filter the records locally. City boundaries and source data can be incomplete.

## Wide-area search

Use the visible map rectangle for categories. Keep nearby matches and include more distant parts of the view.
Group overlapping pins. Tap a group to zoom and repeat the search. Keep individual results accessible in the list.
Use local business data, installed sections and cached tiles before streaming missing data.
For large views, check a grid and visible cities. Identify sampled results. Avoid claiming complete coverage.

The [thermal place importer](../android/regions/thermal_places.py) reads any GeoJSON point collection with unnamed thermal features.
Use the [source collection](https://drawonamap.com/library/hot-springs-united-states.e7ed2fbfd9bb.geojson) and a local cache directory.
It selects Overture places by category. It does not identify an entrance or grant access.

## Flexible search and walking directions

Match a partial name, reordered words, common synonyms and single-letter errors in place names.
Keep the typed or spoken text visible. Require a tap to choose the result. Preserve numeric address checks.
Use the same thermal index for global name search and viewport results. Include alternate names and ordinal numbers.

Keep Directions on every destination card. Look for one walking network that contains both endpoints.
When streaming is enabled, offer a street download for trips that fit inside a 24 km section.
Request confirmation before a large transfer. Keep the result on the device.

When the pin has no mapped connection, show the remaining distance and mark the path endpoint.
Require a separate choice to navigate to that point. Keep rerouting on that endpoint.
Never infer a walk across an unmapped gap. Do not offer driving from the walking graph.

## Acceptance

- Search the map rectangle between the search field and the results panel, including its corners.
- Pan or zoom and repeat. Discard responses from superseded queries and views.
- Search for a named gym, a cafe, an exact address and a trail crossing the rectangle.
- Deduplicate results before ranking. Show coverage limits and keep partial results on network errors.
- Reopen a cached view offline. Disable streaming and check that a search sends no network requests.
- Limit work for very wide views. Ask the traveler to zoom in when the visible data exceeds the limit.

## Regional downloads

Use the [catalog](../android/offline/catalog-notices.txt) to select a country or subdivision.
Saved sections retain base and road tiles through their highest available zoom, plus address and place tiles at zoom 14.
The app saves progress after each batch and shares overlapping tiles between downloads.
The bounding rectangles include some neighboring territory. Storage and transfer time depend on local density.
The map browser can read saved sections with streaming off. A missing search tile returns partial coverage.
Address searches check the city index and nearby venue records before checking the address layer.
This is a bounded search around a recognized city or map center. It cannot resolve every locality or language.

## Walking access

[Google's navigation point documentation](https://developers.google.com/maps/documentation/geocoding/geocoding-v4-migrate) distinguishes entrances and mode-specific approach points.
[OpenStreetMap parking aisles](https://wiki.openstreetmap.org/wiki/Tag%3Aservice%3Dparking_aisle) may have access restrictions.
Display tiles do not prove a walking connection. Only use a service road with explicit foot access in new walking downloads.
Check both endpoint gaps. Above 15 m, mark the route incomplete and disable turn guidance.
This threshold is a conservative product choice. A shorter gap does not prove that a crossing or entrance is safe.
Use the same check when rerouting. Never fabricate a connection across a parking area or a barrier.

## Separate search and downloads

- Search for places in the visible map. Show cities and regions on the map when selected.
- Tap outside a saved section to drop a pin. Keep download controls in Maps.
- Open Maps and choose a state. Offer the whole state before its individual sections.
- Keep custom walking sections in their own expandable group.
- Search for hot springs with the [GeoNames extract](https://download.geonames.org/export/dump/) and [NOAA archive](https://data.caltech.edu/records/421cf-rah98).
- Run `python android/regions/springs.py allCountries.zip NCEI-thermal-springs.xlsx` to refresh the index.
- Include every indexed spring in view. Supplement it with available place tiles. Locations can be approximate or historic.

## People and directions

Keep the one-time pin separate from live sharing. Use the signed-in map for live sharing.
Show the current status and sharing action on the account map. Ask for the audience and duration, then show a review.
Show precision, expiry and any guest link before confirmation. Keep trail storage off by default.
Request location permission for live sharing only after confirmation. Keep Stop visible during sharing.
Use the last shared position as a walking destination inside the app. Keep it out of destination history.
When a walking graph is missing, report that limit. Never send the person's coordinates to another app for directions.
