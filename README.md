# MR Map

MR Map combines place search, walking routes, saved pins and invite-only location sharing.
The ARM64 and x86-64 preview bundles central Florence and small walking maps in Provo, Orem and Columbia.
Open **Maps** and search for a region. Select **United States → Utah → Download all of Utah**, or choose North or South.
The [catalog](android/offline/catalog-notices.txt) contains 1,166 regions. These downloads include roads, places and addresses.
Android downloads continue while you use other apps. Pause and resume regional downloads from Maps. Walking directions require a local walking section.
Use **Maps** to review the installed areas. Large regions can use several GB. Switching areas ends the current route.
All four samples include house numbers. Search **Orem Public Library** or **58 N State St, Orem, UT 84057**.
New downloads keep postal fields when available. Older downloads need a new extract for full postal searches. Local search and routing use the selected section.
Use **Maps → City or coordinates** to search for a city or enter latitude and longitude.
Select **Near me** to use the current position. Check the center and select **Download** on Wi-Fi.
Use **Maps → Download walking section** to select the map center. Choose a square with sides of 3, 6, 12 or 24 km.
Pan to position the square. Tap **Download**. Return to **Maps** to open the saved section. Transfers can exceed 100 MB.
Wait for **Available offline**. Dense sections above the 32 MB map limit require a smaller square.
Pan or zoom outside a saved area to stream streets, water and parks. Recent tiles use a separate 64 MB cache.
Use **Maps → Map settings → Stream map** to disable network requests for browsing. **Clear browsing cache** keeps installed sections.
The phone reads public Overture files directly. The file requests reveal the general area to the data hosts.
Street names, addresses, places and walking routes depend on local coverage.
Use **Maps → Map settings → Import file** for additional [region files](plans/android-release.md).

## Trails and directions

Tap **Trails** or type a path name. Select the result to highlight the mapped path.
Choose **Trailheads** when available. Select an entrance, then **Directions** and **Start**.
Use **Route from** to plan from another point. The distance on the place card is straight-line distance.
Choose **Follow trail** for a connected named section or loop. Review the highlighted route.
Use **Reverse** when both directions are permitted. Tap **Start** near the green start marker.
Guidance waits until you are within 20 m. It warns if you leave the trail and keeps the planned path.
Tap **Water** or search **spring**, **stream** or **drinking water** for the nearest mapped water. Spelling errors are allowed.
The place card says what the map cannot know: flow, season and whether to treat the water.
Tap **Plan hike** to plan your own route. Tap the map to add points and drag a numbered point to move it.
The plan shows distance, time and, with elevation, climb and descent. It stays on the device after a restart. Tap **Use route** to follow it.
Walking sections include Copernicus GLO-30 elevation (about 30 m). Routes and trails then show climb, descent, hiking time and a profile.
The map draws contour lines every 10, 20 or 50 m. Catalog region downloads include the same elevation after the map tiles.
The download names the elevation size before it starts. Regions that touch share elevation tiles.
Walking sections that touch open together, so routes cross their edges. A trail that reaches the edge of your sections shows the missing area. For forks or gaps, choose a mapped point and use **Directions**.

## People

Open **People** on the map. Sign in to your server to see shared positions.
Choose **Share my location**, select a person or circle, then choose duration and precision.
**Find** matches part of a first name, last name, username or email address. One spelling mistake per word is allowed.
Your circle members and chat contacts come first. If nobody matches, invite the person with a guest link by email, text or copy.
Review who can see you and when sharing ends. Confirm in the app and in Android.
Sharing needs notifications on for MR Map: Android shows a notification while it sends your location.
Use **Stop** in People to end a share. **Pause** hides your position at once. **Resume** shares again with the same person or circle until the same end.
Choose **Until I stop** for a share with no end, where the server allows it. The timed choices stay.
With no signal, the phone keeps every position, up to 7 days or 100,000 positions, encrypted on the phone.
It sends them in order when the signal comes back. People shows "N positions waiting to send" meanwhile.
The person who sees your share sees your path, your battery level and the age of your last position.
After a phone restart, sharing resumes by itself when location is set to **Allow all the time**. A notification says so.
Without that setting, sharing waits. The next time you open the app, it asks to resume.
After the share starts, the app asks for **Allow all the time** and to leave MR Map out of battery optimization. Each question comes with its reason.
Positions come every 10 s while you move and every 5 min while the phone is still. The motion sensor speeds them up when you move again.
Open **People → Circles** to create a circle, invite a person, accept or decline an invitation, and leave a circle.
Joining a circle keeps your location private. A member who leaves no longer sees the circle's positions.
Selecting a shared position keeps directions on the same map. Shared positions stay out of destination history.
**History** (on a person, or on your own share) shows the path of one day, with each stop of 5 min or more and its times. Pick the day at the top. Only the time the person shared with you shows.
**Ask for location now** sends the person a push. When their app is open and their phone shares with you, it sends a fresh position at once; else the answer comes with their next position. The ask shows waiting, answered or no answer.
**Places** belong to a circle. Add a place at the map center with a name and a radius. When a member who shares with the circle arrives at or leaves it, the other members get an alert. Two positions in a row must agree, so GPS jitter sends no alert.
A phone at 15 % battery sends one alert to the people who see it. The next alert comes only after the phone is charged over 30 %.
**Privacy zones** hide where you are: in a zone, the people who see you get one fixed point somewhere in the zone, with an accuracy that covers the zone. Your phone applies the zones before a position leaves it, and the server applies them again. SOS always sends your exact position.
While you drive, tap **Share ETA**. Choose a person or a circle, and a link if you want one. They see your position, your route and your arrival time. Sharing ends when you arrive or tap **Exit**.
Driving was checked on an emulator only (see [drive UX](plans/drive-ux.md)).

## SOS

Tap **SOS** on the map, or **People → SOS**. Add up to 10 emergency contacts from your phone's contacts or by typing a name, a phone number and an optional email.
A contact whose email matches an account on your server is linked. That contact also sees your SOS in MR Map, with your trail.
Tap **Allow texts** so the texts go by themselves. Without it, the message app opens with every number and you tap Send.
To send an SOS, tap **SOS** and hold the red button for 3 seconds. A countdown shows. Lift your finger or tap **Cancel** to stop. A short tap sends nothing.
While you share your location, the sharing notification has an **SOS** button. It opens the same hold screen, also on the lock screen.
On SOS the phone does these steps. A failure in one step never stops the next:
1. A text to every contact: "SOS from your name", a map link with latitude, longitude and accuracy, the time and the battery. The texts need no data and no server.
2. Your server gets the SOS: your exact position and trail go to each linked contact, with a push. Contacts without an account get the live link in the text. With no data, this step waits on the phone and goes when the data comes back.
3. Your position goes again by text every 5 minutes, if you chose that in **Emergency contacts**.
4. **Call** dials the local emergency number.
The SOS screen shows each contact's state: waiting to send, sent, delivered (only with the network's delivery report), and seen (opened in MR Map, or your live link opened).
**Practice** sends a text that starts with "TEST, not an emergency" to the contacts you pick.
**I am safe** sends "I am safe" to every contact and ends the share.
See the [SOS check](plans/android-release.md#sos-on-two-emulators).

## Safe hikes

**Text my position** (on **SOS**, on **My location** and on the walking guidance sheet) texts your coordinates, accuracy, time, battery and a map link.
Pick people from your SOS contacts or from the phone's contacts. The phone asks you to confirm, then the text goes by SMS with no data.
Without **Allow texts**, the message app opens and you tap Send. Airplane mode turns off the cell radio: turn it off to text. Wi-Fi and mobile data can stay off.
Before **Start**, MR Map checks the route against your downloads. When a part has no downloaded map, or a hike has no elevation, **Not downloaded here** names the parts.
Tap **Download missing parts** to get all of them in one tap, or **Start anyway**. Only complete downloads and the bundled samples count; the browsing cache does not.
**Compass** (the map rail) shows your heading, and the bearing and distance to the destination or to a point you pick on the map.
The position dot shows your heading as a cone. With no compass sensor the cone uses the GPS course while you move. A figure-8 hint shows when the sensor needs calibration.
The walking guidance sheet and its lock screen notification show the battery level, with a warning at 20 %.
See the [safe hike check](plans/android-release.md#safe-hike-on-the-emulator).
See the [coverage review](plans/gaps.md) and [HEMP scenarios](hemp/scenario/).

On launch, Android requests a fresh location while the app is in use. Allow precise location for walking.
The app selects a matching installed street map. Outside coverage, an offline regional overview shows your position and accuracy.
You can decline location and search manually. A location fix does not start sharing.

## Find a place

Type a brand, a business name or a kind of place and tap search. **Starbucks** lists the nearest Starbucks first, then the other branches near you.
**Apple Store** finds the Apple store, not every place with "apple" in its name. **pharmacy** or **bank** lists that kind of place.
The search starts at your position, or at the map center, and widens until it finds enough places. It uses only the data on the phone.
Sort with **Relevance**, **Open now** or **Distance**. Each row shows the category, the distance, open or closed and the address.
The place card shows the brand, the address, the hours, the phone and the website. Tap **Call**, **Website**, **Share** or **Save**.
Open and closed come from the phone clock, in the place's time zone. Hours come from OpenStreetMap, through your signed-in server.
Downloads keep the hours of their area, so **Open now** works offline. With **Stream map** on, search also gets the hours of streamed places.
Type a street address, such as **123 s main rd**, at any zoom. The search looks around you and flies to the house number, or to the nearest number on that street.
Address text in capitals from the map data shows in title case. There are no ratings, reviews or photos. See [place search](plans/search.md).

## Find nearby places

Tap **Coffee**, **Restaurants** or **Trails**. Search **trailheads** for marked entrances. A path result shows its closest mapped point. Type a business and city to search beyond the visible map. Tap **Search this area** for a viewport search.
Choose **Near me** or pan and zoom. Tap **Search this area** to search the visible map.
The [nearby search](plans/nearby.md) lists up to 24 places in the active offline map by straight-line distance.
Tap a numbered pin or row for directions. Missing tiles load when streaming is enabled. See [local-first search](plans/local-first.md).

## Directions

Choose a place and tap **Directions**. The sheet shows From and To with **Swap**, and **Drive**, **Walk** and **Bike** with their times.
It shows the time, the distance and the arrival time. Tap **Steps** for each turn with its distance. Tap **Add stop**, then tap the map or search.
Directions read the street tiles along the trip, first from the device, then from the network when **Stream map** is on.
Driving follows the mapped road rules: road class speeds, speed limits, one-way streets and turn restrictions. Cars never use footways or paths.
Tap **Start**. The top banner shows the next turn, its street and the turn after it. The bottom bar shows the time left, the distance, the arrival time, **Exit** and **Mute**.
When the pin is off the mapped ways, the route ends with a straight line to the pin. The sheet says that this part has no mapped path.

## Drive

Tap **Gas**, **Food**, **Coffee**, **Grocery**, **Parking** or **EV charging**, or type a name. Places near you come first, by drive time.
Choose a place. The card shows its category, the drive time, the hours when the map has them, and **Directions** and **Start**.
Over 2 km, or at car speed, **Directions** opens **Drive**: up to three routes with their times, "via" the main road, and **Avoid highways**, **Avoid tolls** and **Avoid unpaved**. Tap a route on the map to choose it.
Tap **Start**. The map turns heading up, tilts and zooms by speed. The banner shows the turn, its distance, the street, the lanes where the map has them, and the turn after it. The speed shows red over the posted limit.
Lanes come from OpenStreetMap `turn:lanes` where the map data has them. The lanes to use for the turn are lit, and the voice says "Use the right lane". Overture tiles have no lanes, so most roads show none.
Voice cues come by time: about 24 s and 7 s before each turn, both turns together when two come close, and an extra cue about 2 km before a highway exit. They play with the screen locked, lower music and use Bluetooth. A notification shows the next turn and the arrival time.
A missed turn gives a new route in your direction of travel. **Along route** finds gas, food, coffee and rest stops with the time they add; **Add stop** keeps guidance on. On arrival the app says on which side the destination is and offers parking nearby.
Signed in to a server with the component, the route shows traffic, the arrival time uses it, and a faster route is offered: each minute the app checks the road ahead with the traffic of now. A route that saves 2 min (and 10 %) shows as **Faster route · saves N min**, with the stops you added. One tap takes it.
Speed cameras come from OpenStreetMap through your server. A camera within about 1 km ahead shows in the banner with its limit, and the voice says "Speed camera ahead". **Report** adds police, a crash, a hazard, a closure or a speed camera with one tap. Reports and road-agency events show on the map and are said ahead. Camera and police warnings are off in the countries that ban them.
**Map settings → Share anonymous speeds** (off by default) sends the speed on each whole road segment, never the first or last of a trip, with no account. See [drive UX](plans/drive-ux.md) for the sources and the acceptance.

## Saved places in lists

Tap **Save** on a place. With more than one list, choose the list. Tap **Saved** to see your lists.
Tap **New list** to make a list. Open a list to rename it, delete it, show it on the map, or export it as GPX or KML (to Downloads).
The eye button hides a list's pins on the map, or shows them again. The move button moves a place to another list.
Lists stay on this device, for every map. Pins saved before lists are in **Saved**. GPX waypoints you import go to a new list named after the file.

## Map updates

A downloaded map from an older map data release is **Out of date**. It works until you update it. Maps shows **Update N maps**: one tap updates all of them.
The old map stays until its update is complete, also when you pause it. Then its old tiles go. An update downloads the whole section again (no diffs).

## Walk offline

1. Search for a destination or tap it on the map. Select **Directions**.
2. Allow location access or search for a starting point. Check the distances between the pins and the mapped path.
3. If the route stops short, check the marked path. Select **Use path endpoint** only to navigate to that point.
4. Tap **Steps** to hear a preview. Choose **Start** with GPS permission. On Android, guidance goes on with the screen locked: off-route warnings use voice and vibration.
   The lock screen notification shows the next turn and its distance, and the distance left. **Bike** works the same way on cycle paths and bike-legal roads.
5. Use **Saved → Destinations** to review or clear this map’s local history.
6. Tap **Record** to record a private track. Pause, resume and finish it there. A recording survives an app restart.
   After a phone restart it goes on by itself when location is set to **Allow all the time**. The app explains this before Android asks.
   Without that setting, a restart pauses the recording. The next time you open the app, a notice tells you to resume it.
   The recording drops fixes with poor accuracy (over 50 m) and jumps that need an impossible speed. The next good fixes start a new part.
7. In **Record**, open a track to show it, **Follow** it with off-track warnings, **Export GPX** to Downloads, or **Delete** it. **Import GPX** adds tracks, routes and waypoints.

Choose **3D preview** to watch an animated car follow the walking route. Pause, replay or switch to 2D.
This simulation uses flat ground. It does not give driving directions or change GPS.

The app saves routed destinations on this device without automatic expiry. Other users of this installation can see them.
Removing a map keeps its pins and history. Clearing app storage removes both.
Typing searches locally. **Search online** checks public map tiles. Only **Search server** sends the query to your signed-in server and its configured search provider.
Use **Maps → Offline voice → Test directions** to hear a sample turn. English guidance includes a local voice and fallback clips. Android downloads speech models automatically over an unmetered connection. Voice search works offline after setup. Tap the microphone, allow access and speak. Pause to search or tap again to cancel.
Review the [source comparison and field checks](plans/reference-comparison.md) before relying on a trip.

## Build from source

Use the framework revision from [the companion change](https://github.com/moqui/mr-moqui/pull/300).
Install the [mobile build prerequisites](https://github.com/moqui/mr-moqui/blob/71cc0bad3b36bf92fc0c9ae988eddaa40efa12b4/crates/moqui-mobile/README.md).
Run these commands from a clean directory. When reviewing a pull request, check out its head in the component directory before building.

```bash
git clone https://github.com/moqui/mr-moqui.git
cd mr-moqui
git fetch origin refs/pull/300/head
git checkout 71cc0bad3b36bf92fc0c9ae988eddaa40efa12b4
git clone https://github.com/moqui/mr-mantle.git runtime/components/addon/mr-mantle
git clone https://github.com/moqui/mr-map.git runtime/components/addon/mr-map
./moq build
target/release/moqui check --hemp
./moq test-client mr-map --spec StarterMap
./moq test-client mr-map --spec StarterAreas
./moq test-client mr-map --spec StarterNearby
./moq test-client mr-map --spec StarterStream
./moq test-client mr-map --spec StarterPostal
./moq test-client mr-map --spec StarterTrails
```

For server setup, load the component seed data and open `/qapps/Map/Explore` with Maps access.
Use [the component configuration](MoquiConf.xml) for a normal installation.
The optional [compatibility script](deploy/stage) stages a limited Explore screen for older servers without room audiences.

For Android, set `MOQUI_ANDROID_KEYSTORE`, `MOQUI_ANDROID_KEY_ALIAS` and `MOQUI_ANDROID_KEYSTORE_PASSWORD_FILE` outside the checkout.
Run `runtime/components/addon/mr-map/android/build 0.1.14` from the framework root.
Run `python3 android/regions/overview.py ~/.cache/map-overview` from the app repository to rebuild the Natural Earth overview with US Census place centers.
The [Field Atlas artwork](android/res/drawable/chart_map.xml) and [adaptive icon](android/res/mipmap-anydpi-v26/ic_launcher.xml) are editable Android resources.
See [offline voice](plans/voice.md) for downloaded speech models and fallback cues.
The [Parquet reader source](android/vendor/reader.js) and [rebuild script](android/vendor/rebuild) accompany the bundled library.
Run `android/vendor/rebuild` with npm to regenerate it. The Android build uses the checked-in bundle.
The phone [builds neighborhood maps](android/offline/download.js) locally. The [desktop compiler](android/regions/region.py) also supports custom regions.

Follow the [release and offline checks](plans/android-release.md).
The [map data notices](android/offline/credits.txt) apply separately from the [source license](LICENSE.md).

## Install with Obtainium

Enter `https://github.com/moqui/mr-map` as the app source URL.
Keep the GitHub defaults. Obtainium needs a published release with an APK.
If you see “Could not find a suitable release”, check the [release list](https://github.com/moqui/mr-map/releases).

## Prepare an Android release

Use Bash on Linux with GitHub CLI, Android SDK Build Tools (`apksigner` and `aapt`), and GNU coreutils.
Use a GitHub identity with release write access. Keep signing keys outside this repository.

1. Set `PACKAGE_ID` and `CERT_SHA256` from the trusted signing record. Use 64 hex digits without colons.
2. Set `VERSION` to the three-part Android version name and `APK` to the signed standalone APK path.
3. Run the local check. Confirm that the version code exceeds the previous release's code.
4. Create a draft and verify its downloaded files.

```bash
CHECK_ONLY=1 ./prepare-release "$VERSION" "$APK"
./prepare-release "$VERSION" "$APK"
```

The second command uploads the APK, data, notices and SHA-256 checksums to a new draft.
If verification fails, leave the draft unpublished and investigate the mismatch.
Review the package, verify the notices and data, and add release notes.
Publish the draft as a stable release. Check that Obtainium finds it and installs the update.

Run `test/models.sh` with a JDK to check download recovery, checksum rejection and offline reuse.
