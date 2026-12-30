# Parity loop: Google Maps, then Paralino, then Organic Maps

User ask (2026-12-28): "make this more like google maps until it's literally like google maps. test it in a loop. then do the same for paralino and organic maps!"

"Like" means: the same jobs, the same place on the screen, the same gestures, the same number of taps, the same speed and the same result.
MR Map keeps its own name, icon and drawings. It uses no logo, icon file, map style file, text or data from Google. Organic Maps is Apache-2.0: its code may be reused with its notice. Check the Paralino license before any code is copied.

## Phases

| Phase | Reference | Source of truth |
|---|---|---|
| 1 | Google Maps: map, search, place card, directions, drive, walk, saved, offline | Mobbin screens and flows |
| 2 | Paralino: sharing, circles, history, place alerts, privacy, SOS | Its source code and Mobbin (Life360, Find My) |
| 3 | Organic Maps: hiking, downloads, bookmarks, offline search and routing | Its source code |

Start a phase only when the phase before it has stopped.

## Scorecard

One table per phase in `plans/parity/<phase>.md`. One row per job a person does ("find gas on the way", "save a place to a list").

| Column | Pass rule |
|---|---|
| Works | The job finishes on the release APK, from a cold start, with real map data of a public place |
| Same path | The same elements and gestures as the reference, in the same screen area |
| Taps | Not more than the reference |
| Speed | Map moves with no visible stutter; results under 1 s from the phone; a route under 5 s in town and 15 s for 80 km |
| Looks right | Side by side at the same screen size: spacing, type size, sheet heights, nothing covered or cut off, dark mode too |
| Result right | Route within 5 % of the reference router; place, hours and address correct |

A row passes only when all columns pass. A row that needs data nobody gives free (reviews, photos, busy times, Street View) is **Not possible**, with the reason. Never fake it, and never count it as a pass.

## One round

1. **Use it.** Do every job on the emulator with the release APK, as a person does. Record the screen. Save a side-by-side image with the reference screen.
2. **Score it.** A separate reviewer with no build context scores each row from the recordings and side-by-sides. The builder never scores its own work.
3. **Fix** the failed rows, worst first: wrong or unsafe result, then broken job, then extra taps, then looks.
4. **Guard it.** Add a fast spec for each fix (under 15 s).
5. **Replay** the failed rows and the safety set: SOS, share start and stop, one drive with voice, one offline hike. A safety failure blocks the release.
6. **Release** the round, then write the round line in the log below.

## Stop rule

A phase stops when one of these is true:
- **Done:** two rounds in a row have every possible row passing, with two different reviewers.
- **Stuck:** two rounds in a row fix no new row. Report the rows and why.
- **Limit:** 6 rounds. Report what is left.

## Log

| Phase | Round | Release | Rows pass / possible | Not possible | Worst open row |
|---|---|---|---|---|---|
| 1 Google Maps | 1 | v0.1.50 (scored: v0.1.49) | 0 / 65 | none | S8: Park City is not found |
| 1 Google Maps | 2 | v0.1.51 (scored: v0.1.50) | 20 / 65 | none | G1: a lane panel shows at a junction where the lanes do not turn |
