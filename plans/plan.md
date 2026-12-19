# MR Map: the one plan

## 1. Goal

1. **Share and SOS**, like Paralino and Find My: friends see where I am, now and over time. It must work in an emergency.
2. **Walk and hike offline**, like Organic Maps: find a place or trail, and get there with no signal.
3. **Drive**, like Google Maps: search, navigate, voice at the right moment, traffic and police.

If it fails, I get lost, hungry or afraid.

**Proof rule.** "Works" = a test passes (test name given) on the emulator or in the browser test.
No row says "works on a phone": no real-phone test has run yet.

Priority: **P0** = safety (I can get lost, or no one knows where I am). **P1** = daily use. **P2** = nice.

Short names in the tables:
- **PL** = Paralino (`../paralino`). **OM** = Organic Maps (`../organicmaps`). **GM** = Google Maps (Mobbin). PL and OM cells give a file name: find it with `find ../paralino -name <file>`.
- Paralino has no SOS. SOS rows use Life360 (Mobbin).
- **MR test** = `test/client/pages/<Name>.page.js`, or `test/<Name>.spec.js` for the server.
- **Native** = `../mr-moqui/crates/moqui-mobile/gen/android/app/src/main/java/org/moqui/mobile/`.

## 2. Features per job

### 2.1 Share and SOS

| Feature | Who has it (source) | MR Map today (proof) | P |
|---|---|---|---|
| Share live location with one person | PL: `LocationSharingManager.kt` · GM: [Sharing trip progress](https://mobbin.com/flows/5f107612-f7c4-4640-b485-1ec3aab495dc) | **Works**: StarterPeople "shares only after review and native consent" | P0 |
| Keep sending with the screen locked | PL: `LocationService.kt` (type location, background, ignore battery saver) | **Works** on the emulator: [share check](android-release.md#sharing-on-two-emulators) step 1, 10 min locked. No phone test | P0 |
| Start again after a phone restart | PL: `LocationService.kt` (BOOT_COMPLETED) | **Works** on the emulator: [share check](android-release.md#sharing-on-two-emulators) step 2. No phone test | P0 |
| Share until I stop it | PL: `SharingDurationPreset.kt` (paid: 30 d, 1 y, no end) | **Works** where the server sets `location@allow-ongoing`: StarterPeople, `LocationOngoing.spec.js`, [share check](android-release.md#sharing-on-two-emulators) | P0 |
| Queue fixes with no signal, send later | PL: `SavePendingLocationUseCase.kt` | **Works** on the emulator: `LocationBatch.spec.js`, [share check](android-release.md#sharing-on-two-emulators) step 3 | P0 |
| Friend sees the age of my last fix | PL: `LocationSharingManager.kt` | **Works**: "Last position · age" in `people.js`; StarterPeople | P0 |
| Friend sees my battery level | PL: `MemberDeviceStatusProcessor.kt` · [Life360 people list](https://mobbin.com/flows/bae08173-c753-4fbb-a50a-dd6f99ae0b9d) | **Works**: `LocationBatch.spec.js`, StarterPeople, [share check](android-release.md#sharing-on-two-emulators) step 1 | P0 |
| SOS: one button, hold, countdown, cancel | PL: none · [Life360 Setting up SOS](https://mobbin.com/flows/bae08173-c753-4fbb-a50a-dd6f99ae0b9d) | **Works** on the emulator: StarterSos, [SOS check](android-release.md#sos-on-two-emulators) steps 1, 5 (3 s hold, countdown, Cancel; a short tap sends nothing; also from the lock screen notification). No phone test | P0 |
| Emergency contacts (also people with no account) | PL: none · [Life360 Adding emergency contacts](https://mobbin.com/flows/cb4a5e5d-591d-411b-aaac-d5b25e163f95) | **Works**: `Sos.spec.js`, StarterSos, [SOS check](android-release.md#sos-on-two-emulators) (up to 10, from the phone or typed, account linked by email) | P0 |
| SOS by SMS with a map link, no data needed | — (Life360 texts from its server) | **Works** on the emulator: [SOS check](android-release.md#sos-on-two-emulators) step 2 (no data, no server: texts go and arrive over the cell modem; the server gets it later from the queue). No phone test | P0 |
| SOS states: not sent, sent, seen | — | **Works**: StarterSos, [SOS check](android-release.md#sos-on-two-emulators) step 1 (sent; delivered only with the network's report; seen in MR Map or by the live link) | P0 |
| SOS practice mode | [Life360 Setting up SOS](https://mobbin.com/flows/bae08173-c753-4fbb-a50a-dd6f99ae0b9d) | **Works**: StarterSos, [SOS check](android-release.md#sos-on-two-emulators) step 3 | P1 |
| Circles (groups): create, invite, accept, leave | PL: `PendingGroupJoinWelcomeUseCase.kt` | **Works** in tests: `Circles.spec.js`, StarterPeople, `CircleActions.spec.js`, [share check](android-release.md#sharing-on-two-emulators) step 5. Live server needs PR moqui/mr-moqui#297 | P0 |
| Find a person, invite by guest link | PL: `MemberInviteViewModel.kt` · [Instagram Sharing location](https://mobbin.com/flows/fbac4c83-2a54-43b0-94f3-a38d15240576) | **Works**: `PeopleSearch.spec.js`, StarterPeople | P1 |
| Pause and resume a share | PL: `LocationSharingManager.kt` | **Works**: StarterPeople "Pause hides a share and Resume asks again" | P1 |
| Approximate location (about 1 km) | PL: `ApproximateLocationObfuscator.kt` | **Works**: "Approximate · about 1 km" in `people.js`; StarterPeople | P1 |
| Location history (timeline of a share) | PL: `GetLocationHistoryUseCase.kt` · GM: [Timeline](https://mobbin.com/flows/779aac73-d150-4c01-b923-aed5aea0b8f2) | **Works**: `ShareHistory.spec.js` (day path, 5-min stops, never outside the share window), ShareMore "History shows a day's path…", [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 1 | P1 |
| Place alerts: arrive and leave | PL: `PlacesActivityProcessor.kt` | **Works**: `SharePlaces.spec.js` (circle places, two fixes in a row, no alert from edge jitter), ShareMore "Places…", [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 2 | P1 |
| Low-battery alert to friends | PL: `BatteryAlertUploadEngine.kt` | **Works**: `SharePlaces.spec.js` "Low battery…" (one alert at 15 %, again only after 30 %), [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 3 | P1 |
| Privacy zones (hide near home) | PL: `PrivacyZoneObfuscator.kt` | **Works**: `PrivacyZones.spec.js` (server), `LocationRulesTest` (phone filter hook), ShareMore "Privacy zones…", [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 4 | P1 |
| Ask a friend for their location now | PL: `LocationRequestUseCase.kt` | **Works**: `AskLocation.spec.js`, ShareMore "Ask for location…", [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 5. With the app closed, the answer comes with the next position (no push service in this build) | P1 |
| Share ETA on a drive | GM: [Sharing trip progress](https://mobbin.com/flows/5f107612-f7c4-4640-b485-1ec3aab495dc) | **Works**: `TripShare.spec.js`, ShareMore "Share ETA from a drive…", [P1 share check](android-release.md#p1-sharing-on-two-emulators) step 6 | P1 |
| End-to-end encryption | PL: `CryptoFrameworkLibsodium.kt` (libsodium) | **Missing**: the server reads positions | P2 |
| Several devices per person | PL: `DeactivatePersonalDeviceUseCase.kt` | **Partly**: "My device / Shared device" choice in `people.js` | P2 |
| Check-in ("I am here") | [Life360 SOS screen](https://mobbin.com/flows/bae08173-c753-4fbb-a50a-dd6f99ae0b9d) | **Partly**: send a fixed point (`MeetAtPlace.spec.js`) | P2 |

### 2.2 Walk and hike

| Feature | Who has it (source) | MR Map today (proof) | P |
|---|---|---|---|
| Walking route offline | OM: `libs/routing/router.hpp` | **Works**: StarterMap "walk to a café on the real Florence street graph" | P0 |
| Route across map section edges | OM: `libs/routing/router.hpp` | **Works**: StarterAreas "route across the edge" | P0 |
| Voice and vibration, screen locked | OM: `TtsPlayer.java` | **Works** in emulator: StarterGuide "survives a hidden map". No phone test | P0 |
| Off-route warning, GPS-lost warning | OM: `libs/routing/router.hpp` | **Works**: StarterMap "distinguish loss of GPS from a missed turn" | P0 |
| Find trails, trailheads, follow a loop | OM: `libs/search/processor.cpp` | **Works**: StarterTrails (5 tests) | P0 |
| Find water (springs, streams) | OM: `libs/search/processor.cpp` | **Works**: StarterPlan "Water chip lists springs and streams" | P0 |
| Record a track, survive a restart | OM: `TrackRecordingService.java` | **Works**: StarterPlan "Record a private track", StarterRestart | P0 |
| Follow a recorded track back | OM: `TrackRecordingService.java` | **Works**: StarterPlan "follow it with off-track warnings" | P0 |
| My coordinates, readable, to text out | OM: `SharingUtils.java` (share my location) | **Works**: SafeHike "Text my position…" (SMS with coordinates, accuracy, time, battery, map link; the phone confirms), [safe hike check](android-release.md#safe-hike-on-the-emulator) steps 1–2. No phone test | P0 |
| Compass / heading on the map | OM: `SensorHelper.java` | **Works**: SafeHike "Compass…", StarterCorridor "…the compass aims at the end", [safe hike check](android-release.md#safe-hike-on-the-emulator) step 4. No phone test | P1 |
| Elevation profile, climb, descent | OM: `ElevationProfileChart.java` | **Works**: StarterPlan, StarterElevation | P1 |
| Contour lines | OM: `libs/map/isolines_manager.cpp` | **Works**: StarterElevation "shows contours and heights" | P1 |
| Plan a hike with via points | OM: `ruler_router.cpp` | **Works**: StarterPlan "Plan a hike with via points" | P1 |
| GPX import and export | OM: `libs/kml/serdes_gpx.cpp` | **Works**: StarterPlan "GPX keeps track segments …" | P1 |
| KML / KMZ import | OM: `serdes_gpx.cpp`, `bookmark_helpers.cpp` | **Missing** | P2 |
| Bookmarks in named lists | OM: `BookmarkCategoriesFragment.kt` · GM: [You](https://mobbin.com/flows/87956590-b25c-4980-92dc-d5e172c96552) | **Works**: Bookmarks (3 tests: save to a list, new list, move, rename, hide and show, show on map, export GPX and KML, delete, old pins join Saved), [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 6 | P1 |
| Bike route | OM: `libs/routing/router.hpp` | **Works**: DriveMore "Bike: … the cycle path, not the motorway …" (bike speeds, Start guides as a bike), [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 7 | P1 |
| Hiking route layer (marked trails) | OM: `maplayer/Mode.java` (hiking, cycling layers) | **Partly**: trails highlight on search. No marked-route overlay | P2 |
| Edit the map (OSM) | OM: `EditorFragment.java` | **Missing** | P2 |

### 2.3 Drive

| Feature | Who has it (source) | MR Map today (proof) | P |
|---|---|---|---|
| Up to 3 routes, avoid highways / tolls / unpaved | GM: [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) · OM: `routing_options.hpp` | **Works**: DriveFlow, DriveGuide "Up to three routes" | P0 |
| Car rules: one-way, turn bans, no footways | OM: `libs/routing/router.hpp` | **Works**: StarterCorridor "Car rules" | P0 |
| Start: banner, then-turn, speed, arrival | GM: [Starting navigation](https://mobbin.com/flows/d86212fa-6491-479f-bd6a-b641182430e8) | **Works**: DriveFlow "Start: the turn, the speed and the arrival show" | P0 |
| Voice at the right time (24 s and 7 s) | OM: `libs/routing/turns_notification_manager.cpp` | **Works**: DriveGuide "Each cue comes 4 to 30 s before its turn" | P0 |
| Two close turns together, early exit cue | OM: same file | **Works**: DriveGuide "Two turns 150 m apart …" | P0 |
| Reroute forward within 3 s | OM: `libs/routing/router.hpp` | **Works**: DriveFlow "a missed turn reroutes forward within 3 s" | P0 |
| Voice with the screen locked, over Bluetooth | OM: `TtsPlayer.java` | **Partly**: `MapGuide.kt` uses `USAGE_ASSISTANCE_NAVIGATION` and audio focus. No phone test | P0 |
| Real drive in a real car | — | **Not done** | P0 |
| Speed limit, red over the limit | OM: `SpeedLimitView.kt` · GM: [Starting navigation](https://mobbin.com/flows/d86212fa-6491-479f-bd6a-b641182430e8) | **Works**: DriveFlow (speed shows) | P1 |
| Lanes | OM: `LanesView.java` | **Works** where the map has lanes (OpenStreetMap `turn:lanes`, chosen per turn as in OM `lanes_recommendation.cpp`): DriveMore "Lanes …". Overture tiles have no lanes, so most roads show none and the emulator drive showed none ([P1 drive check](android-release.md#p1-drive-on-the-emulator) step 1) | P1 |
| Arrival side, then parking nearby | GM: [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) | **Works**: DriveFlow "Arrival" | P1 |
| Traffic colors and traffic ETA | OM: off by default (`traffic_manager.cpp`) · GM: [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) | **Works** in tests: MapRoad.spec.js "Traffic from HERE through the server" (a stand-in HERE v7 answer), DriveFlow "Traffic and reports …", DriveMore "Faster route …"; on the emulator with crowd speeds ([P1 drive check](android-release.md#p1-drive-on-the-emulator) step 3: red jam, later arrival). The live HERE check is yours (section 4) | P1 |
| Faster route offer during the drive | GM: [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) | **Works**: DriveMore "Faster route during the drive …" (a jam after Start, kept stops, one tap), [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 3 | P1 |
| Police, crash, hazard reports; "Still there?" | GM: [Adding a report](https://mobbin.com/flows/43be898e-75de-4464-a7c2-621404aa0b27), [Report detail](https://mobbin.com/flows/814e0239-1624-47d5-93de-df6d0dd40398) | **Works**: `MapRoad.spec.js` (server), DriveFlow "one-tap reporting" | P1 |
| Agency feeds: UDOT, WZDx, city dispatch | — | **Works**: `MapRoad.spec.js` "Feeds: …". UDOT key set | P1 |
| Speed cameras | OM: `speed_camera_manager.cpp` | **Works**: MapRoad.spec.js "Speed cameras from OpenStreetMap …" (server tiles from Overpass), DriveMore "… a speed camera ahead shows and is said", [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 2. Off in the countries that ban them | P1 |
| Search along route, add stop | GM: [Searching along route](https://mobbin.com/flows/bf9d3e63-8348-404e-aa5a-6b13d21ae74b), [Adding a stop](https://mobbin.com/flows/bbaabf92-6f06-47c2-901b-f7e816d48f0e) | **Works**: DriveFlow "Search along the route …", DriveMore "Search along the route: rows rank by the time each stop adds …" (the stop reroutes; a passed stop is not routed to again), [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 4 | P1 |
| Next turn in the notification | GM: [Live Activities](https://mobbin.com/flows/76379bad-c786-49fe-949d-bc5dfb70553e) | **Works** on the emulator: [P1 drive check](android-release.md#p1-drive-on-the-emulator) step 5 (drive) and step 7 (bike ride: the turn and its distance on the lock screen). No phone test | P1 |
| Android Auto | OM: `car/screens/NavigationScreen.java` | **Missing** | P2 |

### 2.4 Search

| Feature | Who has it (source) | MR Map today (proof) | P |
|---|---|---|---|
| Places and addresses offline, with typos | OM: `libs/search/processor.cpp` | **Works**: StarterStream "partial names … spelling errors", StarterPostal | P0 |
| Category chips (Gas, Food, Coffee …) | OM: `SearchCategoriesFragment.java` · GM: [You / Explore](https://mobbin.com/flows/87956590-b25c-4980-92dc-d5e172c96552) | **Works**: DriveFlow chips, StarterNearby | P0 |
| Latitude and longitude search | OM: `libs/search/processor.cpp` | **Works**: StarterSearch | P0 |
| Every search ends with results or a reason | — | **Works**: StarterSearch "stops with a reason" | P0 |
| Search this area | GM: [Drive](https://mobbin.com/flows/7311aba7-b5eb-4614-9fda-a3e820206a95) | **Works**: StarterNearby | P1 |
| Nearby by drive time | GM: [Get directions](https://mobbin.com/flows/865170fa-de05-4af6-bab4-f2943e11bb13) | **Works**: DriveGuide "drive times to many places" | P1 |
| Voice search offline | GM: [Get directions](https://mobbin.com/flows/865170fa-de05-4af6-bab4-f2943e11bb13) | **Works**: StarterVoice "embedded recognizer" | P1 |
| Place card: hours, phone, website | OM: `PlacePageOpeningHoursFragment.java` · GM: [Sharing a place](https://mobbin.com/flows/90901e7a-e253-4f27-87d2-030152754fd4) | **Missing**: "Hours are not in the map data" (README) | P1 |
| Share a place link | GM: [Sharing a place](https://mobbin.com/flows/90901e7a-e253-4f27-87d2-030152754fd4) | **Works**: `MeetAtPlace.spec.js` | P2 |
| Recent searches, kept on the phone | OM: `libs/search/processor.cpp` | **Works**: StarterMap "stays in history until cleared" | P2 |

### 2.5 Downloads and offline

| Feature | Who has it (source) | MR Map today (proof) | P |
|---|---|---|---|
| Region catalog (1,166 regions) | OM: `DownloaderFragment.java` · GM: [Downloading a map](https://mobbin.com/flows/4e3a1b54-4606-4ffb-b02d-faea984fb655) | **Works**: StarterStream "Browse worldwide offline regions" | P0 |
| Download near me | GM: [Downloading an offline map](https://mobbin.com/flows/b4a17018-73a1-4d86-90d6-1e1b8fc17913) | **Works**: StarterAreas "Find the nearby download" | P0 |
| Background download, pause, resume | OM: `DownloaderFragment.java` | **Works**: StarterStream, StarterElevation "resumes it" | P0 |
| Size before download | OM: `DownloaderFragment.java` · GM: [Downloading a map](https://mobbin.com/flows/4e3a1b54-4606-4ffb-b02d-faea984fb655) | **Works**: StarterElevation "names its elevation size" | P1 |
| Elevation with the region | OM: `libs/map/isolines_manager.cpp` | **Works**: StarterElevation | P1 |
| Offline voice | OM: `TtsPlayer.java` | **Works**: StarterMap "Decode the offline voice bank" | P0 |
| "Not downloaded here" warning before a trip | GM: [Downloading an offline map](https://mobbin.com/flows/b4a17018-73a1-4d86-90d6-1e1b8fc17913) | **Works**: SafeHike "The trip check…", StarterCorridor "Start warns…", [safe hike check](android-release.md#safe-hike-on-the-emulator) step 3 | P0 |
| Map updates and "out of date" notice | OM: `libs/storage/storage.cpp` (diffs) · GM: [Downloading a map](https://mobbin.com/flows/4e3a1b54-4606-4ffb-b02d-faea984fb655) (expires unless updated) | **Works**: MapUpdate (3 tests: an older map stays complete and readable, one tap updates all, a paused update keeps the old map, old tiles go after). An update gets the whole section again: no diffs as in OM. No emulator check: the installed catalog release is current | P1 |
| Wi-Fi only setting | GM: [Downloading an offline map](https://mobbin.com/flows/b4a17018-73a1-4d86-90d6-1e1b8fc17913) | **Missing** | P2 |
| Browse cache, stream off | — | **Works**: StarterStream "Keep downloaded tiles after clearing browsing cache" | P2 |

## 3. Build steps

One agent at a time, in this order. Each release ends with an APK you can update to.
"Phone check" = you, with the checklist in the release notes.

| # | Release | Features | Emulator check | Phone check | Size |
|---|---|---|---|---|---|
| 0 | **Drive (now)** | Finish [drive-ux.md](drive-ux.md): along-route results, faster route, notification turn | DriveFlow + DriveGuide pass; new tests for along route, faster route | A 20-min real drive: every cue in time, a missed turn, the screen locked, Bluetooth | M |
| 1 | **Share stays on** | Locked screen; restart after a phone restart; queue fixes with no signal; "until I stop"; battery level; circles live | New test: kill the app, reboot the emulator, airplane mode 10 min. The friend sees all queued fixes | 2 phones, 1 day: friend sees you all day, after a restart, after a dead zone. Battery use under 5 %/day from sharing | M |
| 2 | **SOS** | Emergency contacts (no account needed); hold button with 5 s countdown and cancel; SMS with a map link first, server push second; not sent / sent / seen; practice mode | Tests: SMS intent with coordinates; push to the server; states shown; airplane mode gives SMS-only and says so | Practice SOS to a real contact. Then one real SOS to a test contact, with data off | L |
| 3 | **Hike safe** | Send my position by SMS (offline); "not downloaded here" check before Start; walking compass; bike test | Tests: SMS text has coordinates and a link; trip check names the missing area | A real 2-h hike in airplane mode: route, off-route warning, record, follow back | M |
| 4 | **History and alerts** | Share timeline; place alerts arrive and leave; low-battery alert; privacy zones | Tests: synthetic GPS into a place and out; alert sent once; zone hides points | 2 phones, 1 week: alerts come, zone hides home area | L |
| 5 | **Daily use** | Place card hours, phone, website (Overture); bookmark lists; map update notice; lanes test; ETA share on a drive (0.1.46: lists, lanes, cameras, faster route, along route, bike, notification, map updates) | Tests per feature | One week of daily use | M |
| 6 | **Extras** | Android Auto; KML/KMZ; Wi-Fi only; E2E encryption; OSM edits | Tests per feature | Android Auto in a car | L |

P0 order: 0 → 1 → 2 → 3. Nothing in 4–6 starts before 1–3 pass on a real phone.

## 4. Only you can do this

| What | Why | Blocks |
|---|---|---|
| Merge PR moqui/mr-moqui#297 | The bot cannot merge | Circles on the live server (release 1) |
| Phone checks: drive, hike, 2-phone share, SOS | Only a real phone proves it | Each release |
| Live HERE traffic check on the server | Specs use a stand-in HERE answer; only the live server has the key | Traffic row |
| Name 1–3 test emergency contacts | SOS must reach a real person | Release 2 |
| A second phone, or a friend's | 2-phone tests | Releases 1, 2, 4 |

Decided:
- Traffic: **HERE Traffic v7**, free for 1 user. HERE and UDOT keys are set on the server.
- Police: UDOT, WZDx, 511, city dispatch feeds, and MR Map user reports. Detail: `~/.cache/mr-map-research/traffic-options.md`.

Detail: [drive-ux.md](drive-ux.md) · [gaps.md](gaps.md) · [reference-comparison.md](reference-comparison.md) · [android-release.md](android-release.md)
