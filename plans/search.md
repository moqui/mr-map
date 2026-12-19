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
- Every other map gets its hours from the signed-in MR Moqui server, as described in [Opening hours](#opening-hours).
- The time zone of a place is the region file's `timeZone`, else its address country and region, else the phone's.
- The phone parses the common opening_hours subset: day ranges and lists, split times, times past midnight, 24/7, off and PH. Months, weeks, sunrise and open ends give no hours rather than wrong ones.

## Street addresses

- `localMap.addressKey` reads a house number and a street in any case: `s`/`n`/`e`/`w` and `rd`, `st`, `ave`, `dr`, `ln`, `blvd` become words ("123 s main rd" = 123 South Main Road). "7 eleven" stays a name.
- A submitted address searches at any zoom, around the position (else the map center): the open map, the saved maps, then address tiles nearest first in 1.5, 4 and 10 km squares (network reads when **Stream map** is on), then 25 and 60 km from tiles on the device only.
- The exact house number wins. Without it, the nearest number on that street, marked "Nearest match on this street". The map flies to the result and opens its card with Directions.
- No match: the place search, then the general search. No query says "needs a smaller area" or "Move or zoom the map".

## Opening hours

Overture has no hours. OpenStreetMap `opening_hours` (ODbL) has them for many shops and cafés in most cities.

### The source: how and why

| Way | Cost | Reliable | Chosen |
|---|---|---|---|
| Phones ask public Overpass | None for us | No: every phone loads a shared volunteer service, and the usage policy forbids it at scale | No |
| Planet file on the server, filtered with osmium | About 80 GB download and disk each month | Yes | Later, for large use |
| Geofabrik extract per region, filtered with osmium | 0.1 to 10 GB per region, a job per region | Yes | Later, for large use |
| The server asks Overpass once per z12 tile and keeps the answer | One request per tile per 30 days, for all users | Yes, with a cache and a queue | **Yes** |

- The server keeps the hours by z12 web map tile (about 10 km square, 16 place tiles), in `MapHoursTile`. One tile serves every user.
- A phone sends only tile names. It never sends the query or a position.
- A tile the server does not have yet is Pending. The fill job (`fill_MapHoursTiles`, every minute) reads at most 8 tiles a run, one at a time. Overpass answers a dense city tile in 1 to 60 s with about 3,000 features.
- `mr_map_hours_overpass_url` points the job at another Overpass instance, for example the server's own. `mr_map_hours_source=off` stops all reads. An osmium import from a planet or Geofabrik file can fill the same table later. The phone does not change.
- Limits per signed-in user: 6,000 tiles read an hour (`mr_map_hours_user_hour_limit`) and 1,500 new tiles queued an hour (`mr_map_hours_user_new_limit`). The count is kept under a keyed hash of the user.

### On the phone

- The request goes through the shell's signed-in channel to `/apps/Map/placeHours`, like traffic and People. The native reader allow list does not change: it adds no host.
- After a download, at start and when the phone is online again, [hours.js](../android/offline/hours.js) asks for the tiles of each installed section and saved map. It keeps them with the section, so they go when the section is removed. A large catalog region asks only for tiles that have places.
- Pending tiles are asked again after 45 s, then after a longer wait each time, up to 15 min, while the app is open.
- Search joins the hours to the places it lists, within 80 m and by name or brand, as `pack.py` does. With **Stream map** on, it also asks the server for the tiles it does not have.
- A place without hours says "Hours: not in OpenStreetMap for this place". Signed out, it says to sign in.
- The credits name "Opening hours © OpenStreetMap contributors, ODbL 1.0".

## Limits

- Hours need a signed-in MR Moqui server with this component. Without one, downloads have no hours, and **Open now** hides those places.
- A new area has hours only after the server has read its tiles: often within a minute, longer when many tiles wait.
- Public Overpass often answers HTTP 502 when it is busy. The job then keeps the tile Pending and tries again the next minute. On 2026-12-19, 12 tiles took about 20 minutes. A server with many users should use its own Overpass instance.
- Many places in OpenStreetMap have no `opening_hours`. Those places show no hours.
- The phone has no holiday calendar. A place with PH rules shows "Holiday hours may differ".

## Checks

- Specs: `PlaceSearch` (ranking, details, hours), `AddressSearch` (address forms and matching), `StarterPlaces` (the results sheet, chips, card and the widening address search) and `PlaceHours` (hours kept with a map, the retry, the join, offline). Server spec: `MapHours` (tiles, the queue, the limits, the Overpass rows). Each runs in a few seconds.
- Emulator: `python3 test/acceptance/search_region.py OUT.json` writes a synthetic region in open sea (60,000 made-up places, Tahiti time). Import it in **Map settings → Import file**. A second file argument writes a 3 km section of made-up addresses 7 km east.
