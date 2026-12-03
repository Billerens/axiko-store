# The Secret Life of the Phone: what’s new

## 0.2.2 — 2026-12-03

- The package is now distributed under the Axiko Store License 1.0: you may use and change it in Axiko and share your changes as mods through Axiko catalogs, but not copy it out of Axiko or pass it off as your own. Earlier versions stay under Apache-2.0.

## 0.2.1 — 2026-12-03

- Font sizes and spacing now come from Axiko’s theme tokens, so a theme or the Stylizer changes them here too. Older Axiko builds keep the previous sizes.

## 0.2.0 — 2026-12-03

- The report now works on any Android phone. The module samples the battery level and charging itself during the night window (every 30 minutes by default, a setting) and reads Android’s usage journal for screen switches, apps in front and foreground services; Shizuku data stays as a richer extra.
- New: the night’s main culprit, named from the strongest evidence available (Android’s power estimate, wake-ups, who worked while the battery fell fastest, the longest background service, time on screen, traffic), with a card for where the battery fell fastest.
- One-tap actions on the culprit and on repeat offenders: open the app’s battery page, and with Shizuku restrict its background work and give it back with “Give the background back”.
- The model’s story and the template tell the new facts, and every number is still checked against them.
- New settings: battery sampling interval, the size of a fast fall, minutes before an app is named, and the restrict button.
- Cards without data are no longer shown, and the access texts only state what is on or off.

## 0.1.3 — 2026-11-18

- The module API is now called `axiko`; this version needs a build of Axiko with that API.

## 0.1.2 — 2026-11-18

- Interface texts are translated into English.
- The store listing is in English and Russian.

## 0.1.1 — 2026-11-17

- Interface text now wraps instead of being squeezed or cut off.
- The description now calls the app Axiko.

## 0.1.0 — 2026-11-16

- First release.
