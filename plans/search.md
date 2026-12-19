# Place search like Google Maps

User ask (2026-12-18): sort by open now; metadata on each business; "Apple Store" must find the Apple Store, not every place with "Apple" in the name; "Starbucks" finds the nearest Starbucks and shows other close ones.

Works for any place and any brand. Test data is synthetic or public places only.

## 1. Understand the query

| Query kind | Example | What to do |
|---|---|---|
| Brand | Starbucks, Apple Store, Walmart | Match the Overture `brand.names` and brand Wikidata id first. "Apple Store" = brand Apple + category electronics/retail. Rank the nearest brand match first, then other branches by distance. |
| Category | coffee, gas, pharmacy | Map words to Overture categories (synonym table). Rank by distance and open now. |
| Name | a local shop name | Full-phrase match beats word match. Word match beats substring. Never match one word of a multi-word query alone when a full match exists. |
| Address | 123 Main St | Use the address index, not places. |

- Score = text match (phrase > all words > prefix) × brand/category boost × distance decay. Place confidence from Overture breaks ties.
- Search near the user first (current position, else map center). Grow the radius until enough results; do not stop at the viewport.
- Offline first: all of this runs on the downloaded region data.

## 2. Metadata on each business

| Field | Source | Notes |
|---|---|---|
| Name, brand, category | Overture places | Have it now; keep brand in the pack |
| Address | Overture places | |
| Phone, website, socials | Overture places | Tap to call / open |
| Opening hours | OpenStreetMap `opening_hours`, joined to Overture by distance + name | Overture has no hours. Parse OSM hours on the phone |
| Open now / closes at | Computed on the phone from hours + phone clock and the place time zone | "Open · closes 9 PM", "Closed · opens 7 AM" |
| Ratings, reviews, photos, busy times | None free and legal | Show nothing; do not fake |

## 3. Results list

- Chips: Open now, Distance, Relevance (default).
- Each row: name, category, distance, open/closed line, address.
- Place card: all fields above, Directions, Call, Website, Share, Save.
- "Search this area" after a pan.

## Acceptance (emulator, release APK, synthetic test region)

1. "Starbucks" returns brand branches only, nearest first, at least 3 when present.
2. "Apple Store" returns the Apple retail store first, not places with "Apple" in the name.
3. "coffee" returns cafés; Open now hides closed ones by the hours rule.
4. Open/closed text is correct across midnight and for 24/7 places.
5. Airplane mode gives the same results.
6. Search runs in under 300 ms on a full region.

## How it works

- [places.js](../android/offline/places.js) reads the query: a category word list, a brand with a kind word ("Apple Store" = brand Apple + store), or a name.
- The open map answers at once. Then other saved maps, the bundled store and venue lists and the place tiles on the phone, in squares of 1.5, 4, 10, 25 and 60 km around the origin.
- The search stops at 8 strong matches, at 3 once the square is 10 km, or at 1 at 25 km. Streaming reads missing place tiles only when **Stream map** is on.
- Business details come from the Overture place: brand and Wikidata ID, taxonomy, address, first phone, first website, up to 3 HTTPS socials and confidence.
- [pack.py](../android/regions/pack.py) keeps the same details. With `"hours": "osm.json"` in region.json (an Overpass JSON answer) it adds OpenStreetMap hours rows. The phone joins each row to the place within 80 m whose name or brand matches.
- The time zone of a place is the region file's `timeZone`, else its address country and region, else the phone's.
- The phone parses the common opening_hours subset: day ranges and lists, split times, times past midnight, 24/7, off and PH. Months, weeks, sunrise and open ends give no hours rather than wrong ones.

## Street addresses

- `localMap.addressKey` reads a house number and a street in any case: `s`/`n`/`e`/`w` and `rd`, `st`, `ave`, `dr`, `ln`, `blvd` become words ("123 s main rd" = 123 South Main Road). "7 eleven" stays a name.
- A submitted address searches at any zoom, around the position (else the map center): the open map, the saved maps, then address tiles nearest first in 1.5, 4 and 10 km squares (network reads when **Stream map** is on), then 25 and 60 km from tiles on the device only.
- The exact house number wins. Without it, the nearest number on that street, marked "Nearest match on this street". The map flies to the result and opens its card with Directions.
- No match: the place search, then the general search. No query says "needs a smaller area" or "Move or zoom the map".

## Limits

- Phone-built sections and catalog downloads read Overture only. Overture has no hours, so those places show "Hours: not in the map data", and **Open now** hides them.
- Worldwide hours on the phone need a hosted OpenStreetMap hours file and a native reader that may read it. The app's reader allows only the Overture and elevation hosts.
- The phone has no holiday calendar. A place with PH rules shows "Holiday hours may differ".

## Checks

- Specs: `PlaceSearch` (ranking, details, hours), `AddressSearch` (address forms and matching) and `StarterPlaces` (the results sheet, chips, card and the widening address search). Each runs in a few seconds.
- Emulator: `python3 test/acceptance/search_region.py OUT.json` writes a synthetic region in open sea (60,000 made-up places, Tahiti time). Import it in **Map settings → Import file**. A second file argument writes a 3 km section of made-up addresses 7 km east.
