# Offline search and routing checks

Follow [Download a Region](../hemp/scenario/DownloadRegion.xml) and [Choose a Stop](../hemp/scenario/ChooseStop.xml).

| Need | Implementation | Acceptance check |
| --- | --- | --- |
| Local coverage | Select a map by GPS bounds. Offer a download outside coverage. Include central Orem separately from Provo. | Start in Orem offline. Find the library by name. Decline GPS and search by city. |
| Postal accuracy | Retain each address field during compilation. Match supplied details and display the postal locality. | Match both street orders and abbreviations. Reject incorrect direction, number, apartment, city, state and ZIP. |
| Source coverage | Use Overture addresses, places and transportation. Keep source notices and access restrictions. | Check real points against public addresses. Never infer a building entrance from a nearby road. |
| Trail discovery | Search path geometry in the selected radius. Separate trailheads from points along paths. | Check Provo and Columbia. Exclude businesses with “Trails” in their names. |
| Complete hikes | Group connected paths by route identity. Require evidence for start, finish, distance, elevation and difficulty. | Compare with signed trailheads and official route geometry. Leave missing facts unknown. |
| Cross-map navigation | Preserve original connector IDs in adjacent extracts. Join only identical connectors with compatible access rules. | Check a boundary crossing in both directions and reject routes across disconnected roads. |

## Stream and save map sections

1. Keep pan and zoom independent of the current walking graph. Keep the GPS fix in geographic coordinates.
2. After a pan or zoom, fetch the visible transportation and base tiles from the [Overture archives](https://docs.overturemaps.org/examples/overture-tiles/).
3. Read cached tiles before requesting network data. Keep at most 64 MB of tile payloads. Evict the oldest first.
4. Keep planned downloads in separate storage. Allow 3, 6, 12 and 24 km squares.
5. Build walking edges, places and postal indexes from the source records. Validate the section before replacing an installed map.
6. Check the same viewport in airplane mode. Confirm the chosen download still opens after clearing the browsing cache.

The viewport cache holds display data. It can miss tiles and zoom levels. Use a section download before a trip.
Map hosts receive requests for the area on screen. Disable streaming to use only stored browsing data.

## Walking route endpoints

The nearest path to a building can be disconnected. Check whether the two nearest paths share a connected component.
If needed, use one alternative endpoint within 35 m of its pin. Keep a pin on its exact path.
Follow permitted edge directions. Show the remaining gap. Do not connect the path to the pin with an invented walking segment.
Test both directions from Orem City Park to the library and its street address.

The last two rows need more data and routing work. Do not label a path as a verified hike.
Existing downloads without postal fields need a fresh download for postal checks. Keep saved places during updates.

## Route preview

Play an offline animation along the walking geometry. Use distance along the path to position the car.
Turn the camera toward the next segment. Offer a top-down view, pause, replay and close.
Label the simulation and keep it separate from GPS guidance. Use flat ground until elevation data is available.
