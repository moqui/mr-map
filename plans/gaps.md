# Offline release review

The release test starts with a downloaded region. Disable cellular data and Wi-Fi. Force-close the app and restart the phone.
Keep the network off until the trip ends. A server login, blank basemap or missing route fails the test.

| HEMP story | Available in this checkout | Required before release |
| --- | --- | --- |
| DownloadRegion | Saved passes the map bounds to package setup. The device lists, filters, downloads, updates and removes prepared areas. | Publish named regions from one Overture release. Include street detail, addresses, places, trails, elevation and a routing graph. Check interrupted downloads, storage limits and atomic updates on Android. |
| MeetAtPlace | Explore, Saved and People reuse one map. Decimal coordinates stay local during search. A fixed point uses the system share action. | Verify address coverage on a real download. Preserve the selection across the connected and downloaded screens. |
| FindAndRoute | Search covers bundled and imported maps. GPS selects installed coverage. Walking routes and foreground voice cues use one area. | Verify guidance on roads and trails with a phone. Add cross-region routing, driving and cycling. |
| AskByVoice | Android bundles English dictation for offline place search. | Check recognition on hardware. Verify spoken turns with a locked screen and handle voice commands with confirmation for actions. |
| ShareWithCircle | Create an invite-only circle, invite, accept, decline, leave and select one audience. The server controls ongoing access. | Verify multiple accounts and background operation. Add pause, battery state and member-change notices. Keep the existing five-minute stale marker. |
| ReviewHistory and RecordOuting | A saved point can wait for sync. | Record tracks privately without service. Resume after restart. Replay, export and delete locally. Verify retention and account separation. |
| RaiseSos and WatchPlaces | SOS checked on emulators only ([SOS check](android-release.md#sos-on-two-emulators)); place alerts missing. | Evaluate arrival rules locally. Distinguish unsent, sent and acknowledged alerts. Never show a queued alert as delivered. Test loss of every transport. |
| ChooseStop, Reminders and Contribute | The product scope and analysis describe these tasks. | Add opening hours, filters, trail statistics, trip reminders and queued corrections. Mark time-sensitive information with its source time. |

## Android distribution

The [release check](android-release.md) requires a signed APK and an in-place update through Obtainium. Direct Android upgrades passed on an emulator. Verify the Obtainium workflow separately.

## Evidence

- StarterMap checks Via dei Fossi 51 to Caffè Gilli at 390 × 844. It also checks travel direction and coverage limits.
- MapPoint checks coordinate bounds, audience selection, phone sizing and the download area.
- MeetAtPlace checks a 390 × 844 view. It replaces system sharing with a capture function.
- CircleActions exercises a timed approximate share over HTTP. It verifies revocation on leave.
- ShellMapsOffline uses a simulated device, a small package and a simulated speech model. It cannot establish Android persistence or real address coverage.
- Circles needs a separate three-account service test. Expert acceptance remains open in the HEMP reviews.

## Data and connectivity

Download only packages whose coverage matches the trip. A country outline alone cannot support street navigation.
Show missing data before departure. Keep the last usable revision during replacement.
Use a network for initial downloads, fresh traffic and synchronization. A disconnected phone cannot obtain a friend's current position.
Show the age of the last report. Never imply that another person received a message without confirmation.

## Trail search and the place card

Compare the [Organic Maps search categories](https://github.com/organicmaps/organicmaps/blob/d62f5b00496b7739591c6029013254de50036437/data/categories.txt)
and [place actions](https://github.com/organicmaps/organicmaps/blob/d62f5b00496b7739591c6029013254de50036437/android/app/src/main/java/app/organicmaps/widget/placepage/PlacePageButtons.java).

| User task | Expected result | Check |
| --- | --- | --- |
| Find a named path without a place label | Search path geometry, allow spelling errors and combine segments. Keep separate entrances. | StarterTrails |
| Pick a destination | Highlight the path. Offer marked trailheads when available. Keep Directions and Save on the card. | StarterTrails and StarterMap |
| Plan from a different point | Choose Route from, then select a destination on the same map. | StarterMap |
| Find water | Search springs, streams, lakes and drinking water by category, with spelling errors. List the nearest point of each stream. Say on the card that flow is unknown. | StarterPlan. A real 3 km section compiled in Node kept springs, drinking water, rivers and seasonal streams. Check on a phone. |
| Follow a whole loop | Track progress along an ordered track and detect deviations. | StarterTrails covers connected named loops, coincident endpoints, direction limits and forks. Field checks and imported tracks remain open. |

A matching entrance name does not establish public access. A drawn path alone cannot authorize a walking route.
