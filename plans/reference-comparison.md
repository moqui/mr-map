# Offline maps and location sharing

## How to read this review

The comparison uses the Android source and shared libraries at these revisions.
It covers user tasks and data flow. It does not certify every screen or every device.

- [Organic Maps d62f5b0](https://github.com/organicmaps/organicmaps/tree/d62f5b00496b7739591c6029013254de50036437)
- [Paralino 29c636b](https://github.com/paralino/paralino/tree/29c636b4f937f3237686861c911cece2b4e49f84)

Paths below are relative to those repositories. MR Map uses its own code and Overture data.
The [map engine](../android/offline/engine.js), [guidance](../android/offline/navigation.js), [file storage](../android/offline/regions.js) and [interface](../android/offline/main.js) run in the Android shell.
The server supplies [circle services](../service/mr/map/CircleServices.xml) and framework Maps screens.
A local map file and an account download currently use different formats.

## Android walkthrough and interaction choices

| Task | Observed | Decision |
| --- | --- | --- |
| Find a spring | Google Maps offered localities and streets while typing. Selecting Saratoga Hot Springs opened a place card with Directions, Call, Share and Save. | Show indexed springs for a category query. Let a named spring open a pin even outside installed maps. Only offer supported actions. |
| Plan a route | Google Maps offered a start, destination, swap control and travel modes. | Keep the walking option explicit. Do not offer driving or transit without the required networks. |
| Save a region | Organic Maps asked for World and optionally the local map. Download Maps showed installed files, search and sizes. Utah search returned North and South among other names. | Bundle an overview, group sections by state and offer one action for the whole state. Keep custom walking sections separate. |
| See people | Paralino required joining first. Its [map sheet](https://github.com/paralino/paralino/blob/29c636b4f937f3237686861c911cece2b4e49f84/core-ui/core-ui-map/src/commonMain/kotlin/app/paralino/core/ui/map/MainMapSheet.kt) changes height and lists members and devices. | Keep the map usable without joining. Separate a one-time pin from live account sharing. Expand search results without losing the map. |

The Google Maps checks used the installed Android app. No private source code was available.
The Organic Maps North download started. Its completion and route results were not verified.
Paralino sharing and history were reviewed in source. No external account was created.

## Organic Maps

| Task | Reference source | MR Map behavior and remaining check |
| --- | --- | --- |
| Start with no account | data/World.mwm and WorldCoasts.mwm | Requests a fresh fix on startup. Centers a matching offline map or shows the Natural Earth overview. Read missing tiles when streaming is enabled. |
| Choose a region | data/countries.json, libs/storage/country_info_getter.cpp | Search worldwide regions and download whole groups. Add coverage polygons and advance size estimates. |
| Install and update | libs/storage/storage.cpp, downloader_queue_universal.cpp, libs/mwm_diff | The device keeps imports in IndexedDB. Replacing the same bounds uses one transaction. Add signed manifests, resumable download, space estimates, revision history and recovery after power loss. |
| Download while moving | Android OnmapDownloader and DownloaderService | Use the browsing cache. Reserve permanent downloads for Maps. Add background transfer and Wi-Fi controls. |
| Render a map | libs/drape, drape_frontend, indexer | Canvas draws clipped regional features and labels. Large regions need tiled indexes, level of detail, rotation and frame-time tests. |
| Day, night, accessibility | Android maplayer and resource themes | A light map has labeled controls. Add night colors, larger labels, contrast checks and TalkBack route controls. |
| Find addresses | libs/search/geocoder.cpp, postcode_points.cpp, reverse_geocoder.cpp | All three samples have address points. Add local postal, unit, interpolation and reverse lookup across all files. |
| Rank and filter results | libs/search/ranking_info.cpp, locality_scorer.cpp, features_filter.cpp | Search handles Unicode, coordinates, categories and house numbers. Test spelling tolerance, transliteration, synonyms and local context. |
| Inspect places | libs/map/place_page_info.cpp, libs/opening_hours, libs/descriptions | Labels, categories and coordinates. Add hours, contacts, access, amenities, descriptions and source dates. |
| Walk on streets and trails | libs/routing/pedestrian_directions.cpp, index_router.cpp, routing_common/pedestrian_model.cpp | The walking graph keeps every class a person may walk, with its subclass and surface. Weights follow the Organic Maps pedestrian speeds, so trails beat busy roads. Add foot access by time, wheelchair access and reliable entrance links. |
| Cycle or drive | libs/routing_common, libs/routing/maxspeeds.cpp, turns_generator.cpp | Walking only. Build separate cost and access rules, lane guidance and turn restrictions before enabling other modes. |
| Transit | libs/transit and libs/routing/transit_world_graph.cpp | No offline transit graph. Test transfers, stops and time validity. |
| Cross boundaries | libs/routing/cross_mwm_graph.cpp and cross_border_graph.cpp | Walking files that touch open as one map. Nodes join by Overture connector ID, else at the same point. A route or trail end outside the files names the missing area before departure. Check on a phone with two real sections. |
| Plan multiple stops | libs/map/routing_manager.cpp | Plan hike adds and drags via points on the walking graph. It shows distance, Tobler or Naismith time and climb, and restores after restart. Add route options and alternatives. |
| Follow and reroute | libs/routing/routing_session.cpp | Foreground GPS projects to a walking route. Three consecutive distant readings trigger a new route attempt. Test parallel streets, loops, tunnels, stale fixes and backtracking. |
| Speak maneuvers | libs/routing/turns_notification_manager.cpp, turns_tts_text.cpp, Android TtsPlayer | Bundled English clips play without a speech download. Add spoken street names, dynamic timing, localization, audio focus and Bluetooth testing. |
| Lock screen and vehicle | Android NavigationService and android/libs/car | A location foreground service (MapGuide) follows the route with the screen locked. It speaks turns, off route, back on route and the end of the route with the system voice, or with the bundled offline clips when the phone has none, and vibrates. It asks for ducking audio focus on the navigation stream, so cues play over Bluetooth. Add lock-screen controls and vehicle integration. Verify on a phone. |
| Terrain and outdoor planning | libs/terrain, libs/map/elevation_info.cpp and isolines_manager.cpp | Walking sections store a GLO-30 grid. Catalog regions keep the GLO-30 source tiles and decode the ones in view. Contours, climb, descent, Tobler time and a profile come from them. Add grade and difficulty. Verify with field tracks. |
| Record a trip | libs/map/gps_track_storage.cpp, Android TrackRecordingService | MapGuide records a private track in app storage with pause and resume. A killed app restarts the recording service. After a phone restart, a boot receiver resumes the recording with a notification when location is allowed all the time; otherwise it pauses it and the app says so at the next open. Tracks show on the map and can be deleted. |
| Save and exchange | libs/map/bookmark_manager.cpp, libs/kml/serdes_gpx.cpp and serdes_geojson.cpp | GPX 1.1 import and export of tracks (segments at pauses), planned routes and waypoints. A GPX track can be followed with off-track warnings. Add folders, colors, KML, KMZ and GeoJSON. |
| Edit and contribute | libs/editor/osm_editor.cpp | No offline edit queue. Separate local corrections from contributions and resolve conflicts on reconnect. |
| Distribution | Android app build and release listings | One signed ARM64 package with GitHub releases. Test other architectures, clean installs and in-place updates through Obtainium. |

## Paralino

| Task | Reference source | MR Map behavior and remaining check |
| --- | --- | --- |
| Separate personal and shared positions | LocationService.kt, SaveLocationUseCase.kt | Pins and route history stay local. Add a private device timeline, account separation and multi-device recovery. |
| Choose recipients | LocationSharingContract.kt, LocationSharingContractFilter.kt | Server circles and timed audiences exist. Test independent precision, field filters and expiry for each recipient. |
| Track in the background | LocationService.kt and LocationServiceLauncher.kt | The walking watch stops when hidden. Validate consent, persistent notification, battery profiles, reboot and immediate stop. |
| Work offline | PendingLocationHistoryDao.kt and LocationHistoryDao.kt | Offline routes and pins persist separately from sharing. Add an encrypted outbox, bounded retries, idempotent replay and retention. |
| Protect locations | CryptoCore.kt, GroupCryptoKeyRotation.kt, MemberCryptoKeyRotation.kt | No verified end-to-end encryption for shared coordinates. Require device enrollment, revocation, key rotation and independent review. |
| Hide sensitive areas | PrivacyZoneObfuscator.kt, PrivacyZoneSharedLocationDao.kt | Approximate server sharing does not implement local privacy zones. Apply zone rules before queuing any shared fix. |
| Notify on movement | direct tracking/geofence/GeofenceManager.kt, BatteryAlertEventEntity.kt | No verified arrival, departure or low-battery delivery. Test stale readings, missed transitions, deduplication and offline state. |
| Recover trip data | ExportPersonalLocationHistoryUseCase.kt and ImportPersonalLocationHistoryUseCase.kt | No personal history interchange. Test round-trip recovery and deletion on all devices. |
| Manage sharing without Google services | Android direct source set, MapLibre screens and core notification processors | Test push delivery, reconnect, group membership changes and device status without Google services. |

## Acceptance order

1. On a fresh phone, install once, choose a region and disable network access. Relaunch and find both endpoints.
2. Check both road and trail walks in [the offline tests](../test/client/pages/StarterMap.page.js). Walk them with an actual phone before treating field behavior as verified.
3. Check a wrong turn, poor signal, missed announcement, screen lock, app kill and restart. Record each failure separately.
4. Verify one region download includes addresses, paths, map detail, graph, notices and guidance. Check atomic replacement, storage pressure and rollback.
5. Check that the search text stays on the device. Verify cached results with streaming disabled.
6. Verify destinations survive a signed upgrade. Clear the history and check that no saved pin is deleted.
7. Test emergency and sharing workflows independently with consenting accounts. Show the last fix time. Never report delivery without confirmation.

The release remains a walking preview. Traffic, current incidents, live friends and remote alerts require connectivity.
