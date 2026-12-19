# Android release and offline acceptance

Finish with an APK that a traveler can install and update through Obtainium.
The release evidence must include an actual update on a device.

## Build and verify

Use the component directory. Keep the signing key outside the checkout.
The ARM64 and x86-64 application ID is `org.moqui.map`.
Use the same ID and certificate for later releases. The app opens the local map without sign-in. People and account sign-in stay on that map.

1. Configure [Android release signing](../../../../../crates/moqui-mobile/README.md) in the build environment.
2. Set `MAP_CERT_SHA256` to the trusted release certificate fingerprint from the signing record.
3. Run `android/build 0.1.0` for the first candidate. Choose a higher version for each update.
4. Locate the release APK under `crates/moqui-mobile/gen/android/app/build/outputs/apk` in the framework checkout.
5. Verify the candidate before distributing it.

```sh
android/verify --certificate "$MAP_CERT_SHA256" --first-release "$candidate"
# For each subsequent release, use the APK from the previous distribution.
android/verify --certificate "$MAP_CERT_SHA256" --previous "$previous" "$candidate"
```

Use the approved GitHub repository URL in Obtainium. Verify that the phone can download the published APK. Keep the source URL stable.
Record the release tag, package ID, version name, version code, signer and APK hash.
Keep all credentials and personal location data out of the release.

## Bundled region

Start in an empty cache directory outside the checkout. Set `app` to the component directory.
Use Python with requests, pyarrow, pyproj and shapely. Keep each release in its own cache.

```sh
python "$app/android/regions/extract.py" base/water base/land_use transportation/segment addresses/address places/place buildings/building
python "$app/android/regions/pack.py" florence.json
cmp florence.json "$app/android/offline/florence.json"
```

Check the matching data notices in `android/offline/credits.txt` before changing the extract.
The starter includes Florence and three small US transport extracts. Keep Boston data out of the APK pending redistribution review.

## Prepare another area

Use a new empty cache directory for each region and release.
Copy an example from `android/regions/examples` to `region.json`.
Choose a name, data credits and a box in west, south, east, north order.
Use decimal degrees. Split regions at the antimeridian and keep each side below 25 km.
The client accepts a file up to 32 MiB. Dense cities may require much smaller areas.

```sh
cp "$app/android/regions/examples/utah.json" region.json
python "$app/android/regions/extract.py" transportation/segment addresses/address places/place base/water base/land_use
python "$app/android/regions/pack.py" utah-walk.json
```

The US examples include public-domain US DOT National Address Database records through Overture.
Set `networkOnly` to true and `includeAddresses` to false for a street-only file.
For other countries, review each source and supply the relevant credits.
Disable the US-specific `includeAddresses` check only after reviewing the replacement dataset.
With `networkOnly` false, the compiler includes all available layers from the area cache.
Review the data sources and their terms before distributing a file.
The [linear referencing method](https://docs.overturemaps.org/guides/transportation/linear-referencing/) uses WGS84 distances.
Transfer the JSON file once. Use **Maps → Map settings → Import file**. Switch regions under **Maps**.
The device remembers the selected file and replaces an existing file with matching bounds.
A route cannot cross into another region.

The bundled English cues were generated using Piper with en_US-lessac-medium.
Run `python android/regions/voice.py MODEL.onnx android/offline/voice.json` with piper-tts to regenerate the audio.

## Device acceptance

1. Add the approved release source in Obtainium. Install the first signed APK through it.
2. Sign in. Verify that the app opens the map. Download the first region. Check the two bundled speech models before signing in.
3. Disable all networking. Restart the phone. Search the installed map and save a point.
4. Reconnect. Check that the point syncs once. Let Obtainium discover and install the next release.
5. Disable networking again. Reopen the app. Check account identity and the existing map without another download.
6. Verify the saved point, local speech search and [offline trip](gaps.md). Record any missing data as a failure.

## Overture checks

Use [the framework plan](../../../../../plans/archive/Maps-Overture.md) and its [open acceptance tests](../../../../../plans/Testing-Needed.md#maps).
Use one pinned Overture release per run. Record its date, licenses and import counts. Review licenses before redistribution.

| Order | Region and bounds in west, south, east, north order | Expected checks |
| --- | --- | --- |
| 1 | Central Florence, Italy · 11.245, 43.765, 11.265, 43.780 | Import places, buildings and addresses. Verify Via dei Fossi 51. Preserve ambiguity for Via Maggio 15. Label Via dei Fossi 999 as an estimate. |
| 2 | Back Bay, Boston · -71.090, 42.345, -71.075, 42.355 | Verify 52 Hemenway St, MA 02115 and 373 Commonwealth Ave Apt 503. Reject a false exact match for 1 Nowhere Street. |

The framework checks remove their test regions. Build persistent packages separately with licensed street tiles and Overture data.
Repeat the searches on the disconnected device. Check storage and memory on a larger package before release.

## Offline retail search

The bundled directory supplements Overture Places for supported store chains.
Search a brand, a brand with a city, or a branch name with its brand.
Without a city or branch, results cover up to 250 km from the map center.
Search this area limits results to the viewport. Distances are straight-line estimates.

To refresh the directory, download the [AllThePlaces output archive](https://www.alltheplaces.xyz/).
Run `python3 android/regions/retail.py /path/to/output.zip` from the repository root.
Record the archive run identifier in `android/offline/credits.txt`.
The importer keeps point locations for selected retail categories with a brand ID and at least two branches.
Check the branch count and run StarterStream before publishing.
Listings are a snapshot. Check the retailer for recent moves and closures.

## Background downloads

Start a regional download from Maps. The Android data sync service owns the transfer.
It uses the same local storage and tile installer as the map. Only the installed app can start the service.
Android can display progress and Pause in a notification. Return to Maps to inspect the transfer.
Choose the same region to resume it. Completed tile batches and shared tile ownership survive interruptions.
A custom walking section is saved in one operation. Restart an interrupted walking section from the beginning.

For the release check, start a region with several batches. Switch apps and check that more batches commit.
Return to Maps, pause and resume the region. Check the saved region after relaunch with networking off.
Force-stop, Android time limits, storage limits and network failures can interrupt a download.
The service logs each saved batch under the `MapTransfer` tag. Check that the log continues with the screen off.
Regions start the world base layer at zoom 6. Lower base tiles exceed 8 MB. The overview draws those zooms.

## Wilderness field check on the emulator

Use synthetic positions only. Never use a real person's location or track.

1. Download two adjacent 3 km walking sections from **Maps → City or coordinates**. Lock the screen during each download.
2. Enable airplane mode. Restart the app. Check that the map name says **+ 1 joined** and shows contours.
3. Plan a hike from a trail in one section to a trail in the other. Check distance, time, climb and the profile.
4. Start **Record**, then **Use route** and **Start**. Lock the screen.
5. Replay fixes along the route with `adb emu geo fix`, one per second, with a 70 m detour.
6. Check the `MapGuide` log: turn cues, "Off route", "Back on route" and "End of the route".
7. Kill the app process. Check that the service restarts and the recording continues.
8. Finish the track. Check its profile, **Export GPX** to Downloads and **Import GPX** of that file.

The emulator check does not cover a real GPS receiver, battery saver, vendor background limits, Bluetooth audio or a phone restart.

## Sharing on two emulators

Use two emulators, a test server and two synthetic accounts. Never use real places or names.
A release build takes plain http to no server. Give the test server a certificate from a test root:

1. Make a test root and a `localhost` certificate with an OCSP URL. Android's revocation check refuses one without it.
2. On each emulator, run `adb root`. Add the root to the system store: bind a tmpfs copy over `/apex/com.android.conscrypt/cacerts` in zygote and its children. Repeat after each reboot.
3. Run `adb reverse tcp:PORT tcp:PORT` and sign in to `https://localhost:PORT`.
4. Replay synthetic GPS with `adb emu geo fix`, one fix a second.

| Step | Check |
| --- | --- |
| 1 | Share **Until I stop**. Lock the screen. Move for 10 min. The friend gets a position every 10 s and the battery level. |
| 2 | Reboot the sharing phone. Sharing resumes with a notification. The friend gets new positions. |
| 3 | Stop the server and turn on airplane mode for 5 min while moving. **N positions waiting to send** shows. After, the friend has the whole path in order, with no duplicates. |
| 4 | Stop. The friend's list drops the share at once. |
| 5 | Create a circle, invite, accept, share, pause and leave. A paused share with a left circle goes. |

Airplane mode alone does not cut `adb reverse`: an open connection keeps sending. Stop the server for step 3.
The emulator has no significant motion sensor and no network location. Step 2 also checks that a still phone without them sends again when it moves.

## P1 sharing on two emulators

Use the release APK, the test server and the two emulators of the sharing check, two synthetic accounts and synthetic
positions only. One account shares with the other and with a circle they are both in.

| Step | Check |
| --- | --- |
| 1 | **History** on the friend shows today's path and a stop with its times. Another day shows only what was shared then. |
| 2 | The friend adds a place in the circle. The sharer walks in and out. The friend gets "arrived at" and "left" once each. Jitter at the edge sends none. |
| 3 | The sharer's battery goes from 40 % to 15 % (`adb emu power capacity`). The friend gets one low-battery alert. |
| 4 | The sharer adds a privacy zone and walks into it. The friend sees one point in the zone, never the true position. |
| 5 | The friend taps **Ask for location now**. The sharer's open app sends a fresh fix. The friend sees "Answered". |
| 6 | The sharer starts a drive and taps **Share ETA**. The friend gets the push and sees the route and the arrival time. Arrival ends the share. |

## P1 drive on the emulator

Use the release APK, the HTTPS test server of the sharing check and one emulator. Use a public town and synthetic
data only: a synthetic OpenStreetMap camera tile (one camera on a public street) and a synthetic jam posted as
anonymous speeds by a test account. Replay GPS at 15 m/s (bike: 5 m/s) along the route the guidance service logs.

| Step | Check |
| --- | --- |
| 1 | Lanes: only where the map data has `turn:lanes`. Overture tiles have none, so this step is the DriveMore spec only. |
| 2 | A camera on the route: the banner shows "Speed camera · N m · limit …" from about 500 m, and the voice says "Speed camera ahead". |
| 3 | A jam posted after Start: within a minute "Faster route · saves N min" shows. **Take it** gives the new route, and guidance goes on. |
| 4 | **Along route → Gas**: rows show "+N min", lowest first. **Add stop** reroutes through the stop. The stop is passed, and the drive arrives. |
| 5 | The notification shows the next turn with its distance, and the arrival time. |
| 6 | **Saved → New list**, a name in the sheet, then save a place to that list. Export it as KML: the file is in Downloads. |
| 7 | A bike ride on town streets: Bike times, Start, and the notification shows the next turn with its distance and the distance left. |
| 8 | Map updates: the installed app's catalog release is the current one, so no map is out of date. This step is the MapUpdate spec only. |

## SOS on two emulators

Use the test server and the two emulators of the sharing check, two synthetic accounts and emulator numbers only.
Never text a real number. The sender's contacts: the friend's emulator (with an account) and one more emulator number (text only).
Check the texts in the friend's message app and in the sender's sent texts (`content://sms/sent`).

| Step | Check |
| --- | --- |
| 1 | Hold SOS for 3 s with the network on. Both contacts get the text with the map link, the time and the battery. The friend sees the SOS share and the trail. The sender's screen shows sent, and seen when the friend opens it. |
| 2 | Turn off Wi-Fi and mobile data (`adb shell svc wifi disable`, `svc data disable`) and stop the server, then hold SOS. The texts still go over the cell network. The screen says the server is not reached yet. Start the server and turn data on: the SOS goes from the queue. |
| 3 | Practice to one picked contact. Only that contact gets the "TEST, not an emergency" text. |
| 4 | I am safe. Every contact gets "I am safe". The friend's list drops the share. |
| 5 | A short tap on the hold button sends nothing. |

Airplane mode also turns off the cell radio, so no text can go: say so, and use the emergency call.
Delivery reports depend on the network: the emulator's modem may give none, and then the screen stays at "sent".

## Safe hike on the emulator

Use the release APK, synthetic positions on a public trail and emulator numbers only. Never text a real number.
Fixes go through the test location provider (`cmd location providers set-test-provider-location gps`), one a second.
On these emulators a text to `+15551234567` comes back to the same phone's inbox.

| Step | Check |
| --- | --- |
| 1 | Turn on airplane mode. **Text my position** says the cell radio is off. A text that fails says "Not sent: the cell radio is off". |
| 2 | Turn airplane mode off, and Wi-Fi and mobile data off. **Text my position** to the emulator number. The text arrives with the coordinates, accuracy, time, battery and the map link. |
| 3 | Plan a route outside the downloads with data on. **Start** shows **Not downloaded here** with the missing parts. **Download missing parts** gets them. **Start** then goes straight to guidance. |
| 4 | Set the emulator's magnetometer and accelerometer (`adb emu sensor set`). **Compass** shows the heading, the bearing and the distance. A low accuracy shows the figure-8 hint. |
| 5 | Turn data off. Start a walk on a bundled trail. Lock the screen. Replay a 2-hour hike: two rests, one 90 m detour, the battery from 80 % to 15 %. The `MapGuide` log has "Off route" and the way back. The notification shows the metres to go and the battery. The app process is the same at the end. |

The emulator check does not cover a real GPS receiver, a real magnetometer near metal, a real cell network or vendor battery limits.

