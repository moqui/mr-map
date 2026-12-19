# Nearby place search

[Requirement rnear](../hemp/requirements.xml) · [Choose a stop](../hemp/story/ChooseStop.xml) · [Acceptance scenarios](../hemp/scenario/ChooseStop.xml)

A traveler wants coffee near their current position or a restaurant near a later stop.

1. Choose Coffee, Restaurants or Trails. Keep marked trailheads separate from path results. Accept common names for each category in the search box.
2. Let the traveler search by business name or another category in the same area.
3. Search the visible rectangle above the results sheet. Near me recenters the map.
4. Use [local data first](local-first.md). Show up to 24 matches with distances and numbered pins. Show all indexed hot springs in the viewport.
5. After a pan or zoom, let the traveler repeat the query at the new center.
6. Open the same place card from a pin or a list entry. Offer Directions within walking coverage. Allow Save and Share elsewhere.

## Acceptance

- Work in airplane mode using the active map’s Overture places. Never send the query or GPS position to a search provider.
- Include cafés and coffee shops. Include restaurant subcategories. Exclude streets, addresses and unrelated businesses.
- Apply the viewport bounds before the result cap. Include matches exactly on the boundary.
- With no GPS permission, support the map center. Keep permanent downloads inside Maps.
- Show the map limit when the viewport crosses a boundary. Do not fill empty results with places from another city.
- Verify that a saved map still works after an upgrade. Check the phone layout and a route from a result.

Hours come from OpenStreetMap where the region file has them ([place search](search.md)). Ratings and live availability have no free source. Walking distance comes from Directions.
