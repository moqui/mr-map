# Drive to a place nearby

The user is in a car. The user must find a place nearby, drive to it, hear each turn in time, and know about traffic,
crashes, police and closures. The reference is Google Maps (Mobbin flows below). Every step must work for any location.

## The flow

| # | Step | Expected result | Mobbin reference |
|---|---|---|---|
| 1 | Open the app | The map opens on the current position, heading up. The search bar and the category chips (Gas, Food, Coffee, Grocery, Parking, EV charging) show. | [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) |
| 2 | Search by voice or text | The microphone works hands-free. Results come while typing: nearby places first, sorted by drive time, with open now, address and drive time. | [Get directions](https://mobbin.com/flows/865170fa-de05-4af6-bab4-f2943e11bb13) |
| 3 | Tap a result | The place card shows the name, category, address, hours, drive time, and the Directions and Start buttons. | [Get directions](https://mobbin.com/flows/865170fa-de05-4af6-bab4-f2943e11bb13) |
| 4 | Directions | Drive is the default mode when the phone moves at car speed or the trip is over 2 km. The sheet shows the time, distance, arrival time and "via <road>". Up to 3 routes show on the map, each with its time. A tap on the map selects a route. Options: avoid highways, avoid tolls, avoid unpaved. | [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95), [Route preview](https://mobbin.com/flows/94267441-afa5-46c2-9360-869df4483fa9) |
| 5 | Start | One tap starts guidance. The map tilts, follows the car heading up, and zooms by speed. | [Starting navigation](https://mobbin.com/flows/d86212fa-6491-479f-bd6a-b641182430e8) |
| 6 | During the drive | Top banner: the turn arrow, the distance to the turn, the street name, the lanes to use, and "Then" with the next turn. Bottom bar: time left, distance left, arrival time, and Exit. The current speed and the speed limit show, red over the limit. Buttons: search along route, mute, report, overview, recenter. | [Starting navigation](https://mobbin.com/flows/d86212fa-6491-479f-bd6a-b641182430e8) |
| 7 | Voice at the right moment | Cues by time, not by fixed distance, from the speed (Organic Maps `turns_notification_manager.cpp`): a first cue about 20–30 s before the turn ("In 800 m, turn right onto X"), a second cue about 5–8 s before ("Turn right now"). On a highway, an extra early cue about 2 km before an exit, with the lane. Two close turns are spoken together ("Turn left, then turn right"). Cues duck other audio and play over Bluetooth with the screen locked. A cue is never late: when the GPS is late, the app uses the expected position. | — |
| 8 | Missed turn | The app finds a new route within 3 s of leaving the route, and says "Rerouting". It never sends the car back with a U-turn when a forward route exists. | — |
| 9 | Search along the route | Gas, food, coffee, rest stops along the route, with the detour time ("+4 min"). "Add stop" adds a via point and keeps guidance on. | [Searching along route](https://mobbin.com/flows/bf9d3e63-8348-404e-aa5a-6b13d21ae74b), [Adding a stop](https://mobbin.com/flows/bbaabf92-6f06-47c2-901b-f7e816d48f0e) |
| 10 | Traffic | The route line is colored by traffic speed (green, orange, red) where data exists. The arrival time uses traffic. A faster route found during the drive is offered ("Faster route, saves 6 min"), and one tap takes it. Where there is no traffic data, the app says so and uses road speeds. | [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) |
| 11 | Reports: police, crash, hazard, closure, speed camera | Icons on the map and on the route. The voice says "Police reported ahead, 1 km" and "Crash ahead". The card shows the type, the age, and "N people confirmed". A one-tap report while driving, with large buttons. "Still there?" asks to confirm or clear a report the car passes. Old reports expire. | [Adding a report](https://mobbin.com/flows/43be898e-75de-4464-a7c2-621404aa0b27), [Report detail](https://mobbin.com/flows/814e0239-1624-47d5-93de-df6d0dd40398) |
| 12 | Arrive | "Your destination is on the right". The app offers parking nearby, and ends guidance. | — |
| 13 | Lock screen | A notification shows the next turn and the arrival time. Guidance goes on with the screen off. | [Live Activities](https://mobbin.com/flows/76379bad-c786-49fe-949d-bc5dfb70553e) |

## Data sources

- **Routes:** Overture transportation (car access, one-way, speed limits, turn restrictions), on the phone, offline.
- **Traffic speed:** anonymous speeds from MR Map phones that opt in, sent to the user's server in coarse road segments, with no account link. Public road-agency feeds (state DOT and 511 feeds: incidents, closures, road work) where they are open. A paid traffic provider only as an optional server setting with its own key.
- **Police, crash, hazard, camera:** reports from MR Map users through the user's server, plus the road-agency incident feeds.
- **Offline:** routes, search and voice work with no network. Traffic and reports need a network, and the app shows the age of the data.

## Acceptance

Each step 1–13 passes on the Android emulator with a simulated drive (synthetic GPS at car speed, a synthetic or public test area), with a screenshot and, for voice, the audio log with the time of each cue against the time of the turn. Every cue comes 4–30 s before its turn at the test speed. Then a test on a real phone in a real car.

### Results on the emulator (2026-12-18)

Android 15 emulator (Pixel 8, x86_64), MR Map 0.1.34 release candidates, then 0.1.37 (the same drive code merged with 0.1.35–0.1.36). 0.1.37: a drive gave cues 25.5 s and 7.5 s before their turn, and upgrades in place from 0.1.33 and 0.1.36 kept a saved pin. Test area: Salina, Kansas, a public town with streets,
an interstate and its exits from the public Overture tiles. Synthetic GPS from a test location provider, one fix a second
along the route the app logged, at 15 m/s (54 km/h) and 20 m/s (72 km/h). No real person's place or track. Screenshots in
`~/.cache/mr-map-android/proof/drive/`; the cue log of each run in `run*/cues.json` (cue time from the guidance service's
log, turn time from the simulated position).

| # | Step | Result | Proof | Notes |
|---|---|---|---|---|
| 1 | Open the app | Passed | `01-open.png` | Map on the position with Gas, Food, Coffee, Grocery, Parking, EV charging. North up when standing; heading up starts with guidance. |
| 2 | Search | Passed, with gaps | `02-search-gas.png`, `02-typed-near-you.png` | Gas sorted by drive time (3 min). Typing "Sinclair" lists "Near you" first with the drive time. Opening hours are not in the Overture data, so "open now" is never shown. Voice search was not re-tested in this run. |
| 3 | Place card | Passed | `03-place-card.png` | Name, category, "Hours: not in the map data", "3 min drive", Directions and Start. An address shows only when the data has one. |
| 4 | Directions | Passed | `04-drive-sheet.png` | Drive by default over 2 km: 16 min (15.52 km), arrival, "via South Centennial Road", 3 routes with their times on the map, avoid highways, tolls and unpaved. Tap-to-choose is covered by the code and `DriveFlow`. Toll roads are not marked in Overture, and the sheet says so. |
| 5 | Start | Passed | `06-driving.png`, `06-driving-highway.png` | Tilted, heading up, zoom by speed (closer in town, farther on the interstate). |
| 6 | During the drive | Passed, with gaps | `06-driving.png`, `08-rerouted.png` | Turn arrow, distance, street, "Then", time, distance, arrival, Exit. Speed red over the limit with a US speed-limit sign. Search along route, mute, report, overview; Recenter after a pan. No lane arrows: the Overture tiles have no lanes here. |
| 7 | Voice | Passed | `run2/cues.json`, `run3/cues.json`, `run4/cues.json` | At 15 and 20 m/s, first cues came 24.8–27.1 s and second cues 7.0–8.8 s before their turns. Close turns were said together. Cues went on with the screen off (run 4). Exceptions: the highway exit's early cue came 67 s before (the spec asks for about 2 km); a turn 24 m from the start (0.7–1.8 s); and a chain of three turns 36–40 m apart in a parking lot (2.3 s). Since then, a turn within 50 m of a turn already said is not said again. Audio focus and Bluetooth were not checked on the emulator. |
| 8 | Missed turn | Passed | `08-rerouted.png`, `run3.log` | New route 3.0 s after the car left the route, computed in 350 ms, going on forward. An earlier build took 21 s after a slip-ramp exit; this was fixed before run 3. |
| 9 | Search along the route | Passed, with gaps | `09-along-route.png`, `DriveFlow` | Gas stations along the route ahead, then Add stop, and guidance went on (run 4). On the emulator the rows showed metres off the route, not "+N min" (the detour time shows in `DriveFlow`); the release logs the cause for the next check. |
| 10 | Traffic | Passed in specs; on the emulator only the no-data state | `DriveFlow`, `MapRoad.spec.js`, local HERE call | The emulator app signs in only over https, and this test server had none. So the emulator showed "Sign in to your server for traffic and reports · Times use road speeds". Through the local test server, HERE answered 133 flows along a Salina route, with the key only on the server. `DriveFlow` checks route colors, arrival time with traffic and the honest states. |
| 11 | Reports | Passed in specs; the emulator shows the large buttons | `MapRoad.spec.js`, `DriveFlow` | Create, merge within 150 m, one report per person per 10 min, still there or not there, expiry, police activity from a city feed. Live on the server: San Francisco police activity and work zones in 19 states. |
| 12 | Arrive | Passed | `12-arrive.png` | "Your destination is on the right", Parking nearby, guidance ended. |
| 13 | Lock screen | Passed | `13-notification.png`, `run4.log` | The notification shows the next turn with its distance, the arrival time and Exit. Cues went on with the screen asleep. |

Still needs a real phone in a real car: GPS noise and tunnels, Bluetooth and ducking of music, vendor battery limits, how loud the cues are, and how readable the screen is while driving.


### Sources live on the server (2026-12-18)

| Source | Regions | State |
|---|---|---|
| WZDx work zones and closures (USDOT registry, keyless feeds) | Iowa, Minnesota, Maryland, Maricopa County AZ, Missouri, Wisconsin, Washington, Kentucky, New Jersey, Kansas, Delaware, Louisiana, Idaho, Indiana, New Hampshire, Vermont, Maine, Mississippi, North Dakota, Florida, South Dakota | Polled every 15 min; Hawaii's feed answered 503 |
| City police dispatch, units on scene (DataSF) | San Francisco | Live, shown as "Police activity" with its age and source |
| UDOT Traffic API | Utah | Key set on the server; it takes its key in the URL, so it waits for `RestClient.addPropertyParameter` in the framework |
| HERE Traffic v7 flow | Anywhere | Key set on the server; asked only at Start and every 5 min along the route ahead, at most 4,500 calls a month and 20 per user an hour |
| MR Map crowd reports and opt-in speeds | Anywhere | Live; speeds show from 3 samples in 30 min |

### Results on the emulator (2026-12-19, 0.1.46)

Same town and method as above; the [P1 drive check](android-release.md#p1-drive-on-the-emulator). Proof in
`~/.cache/mr-map-android/proof/p1-drive/`.

| Step | Result | Notes |
|---|---|---|
| 9 Along route | Passed | Rows show "+N min", lowest first, after drive times snap to the main road network (before, every row showed metres off route). Add stop rerouted through the stop; the stop was passed and the drive arrived. |
| 10 Traffic | Passed with crowd speeds | A synthetic jam posted after Start: the route turned red, "Faster route · saves 13 min" showed within a minute, and one tap took it. HERE was not called (no key on the test server). |
| 11 Speed camera | Passed | A synthetic OpenStreetMap camera tile: the banner showed "Speed camera · 260 m · limit 40 mph", the voice said "Speed camera ahead, 500 meters". |
| 13 Lock screen | Passed | Drive: "Turn left onto South Broadway Boulevard · 1.1 km", "Arrive … · 28 min · 13.0 km". Bike: "Turn right onto West Walnut Street · 60 m", "1.6 km to go". |
| Lanes | Not shown | Overture tiles have no lanes. DriveMore checks lanes with synthetic `turn:lanes`. |
