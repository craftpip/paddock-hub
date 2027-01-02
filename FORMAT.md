# Paddock Hub: the formats, version 1

Shared by Paddock, its website (`docs/` in Paddock's repo) and the hub program. A change is made here first.

## paddock.json, in the author's repo or folder
```json
{ "paddock": 1, "type": "theme", "id": "harbour", "name": "Harbour", "version": "1.0.0", "about": "One line.", "file": "harbour.json", "licence": "MIT",
  "icon": "icon.png", "screenshots": ["shot.png"], "tags": ["calm"], "needs": "0.5.0", "why": { "run": "One sentence for each permission" } }
```
- Needed: `paddock` (1), `type` (`theme`, `effect`, `bubble`, `plugin`), `id` (small letters, digits, dashes, 2 to 40, never changes), `name` (40 letters), `version` (`1.2.3`), `about` (160 letters), `file`, `licence` (an SPDX name).
- Optional: `icon` (PNG or WebP, 256 KB), `screenshots` (up to 6, 1 MB each), `tags` (up to 5), `needs`, `why` (needed for a plugin that asks for anything).
- Paths are relative, without `..`, a leading `/` or links out of the folder. `file` is 1 MB at most.
- Unknown names are refused. A plugin's permissions are read from its own header (`may`, `internet`, `scripts`), never from here; its `id` and `version` must be the same as here.

## Theme
```json
{ "theme": 1, "kind": "dark", "page": { "bg": "#101c26", "side": "", "bar": "", "raise": "", "line": "", "text": "", "soft": "", "muted": "", "accent": "", "good": "", "warn": "", "bad": "" },
  "term": { "black": "", "red": "", "green": "", "yellow": "", "blue": "", "magenta": "", "cyan": "", "white": "", "brightBlack": "", "brightRed": "", "brightGreen": "", "brightYellow": "", "brightBlue": "", "brightMagenta": "", "brightCyan": "", "brightWhite": "" } }
```
All 28 colours, each `#rrggbb`, and nothing else. Same order and meaning as `ui/themes.js`.

## Effect
```json
{ "effect": 1, "layers": [ { "colour": "accent", "alpha": 0.08, "pattern": "lines", "size": 4, "width": 1, "angle": 0 } ] }
```
A still pattern over the terminal: no code, no CSS. `pattern`: `fill`, `lines`, `grid`, `dots`. 6 layers at most. `colour`: a page colour's name or `#rrggbb`. `alpha` 0 to 0.5. `size` 2 to 200, `width` 0.5 to 20, `angle` 0 to 180. The user's Strength applies on top.

## Bubble
A file with shapes and how they move, never code, so that the page, the Android app and the desktop app draw the same thing.
```json
{ "bubble": 1, "back": "raise", "layers": [
  { "shape": "circle", "at": [0, 0], "r": 0.4, "fill": "accent", "alpha": 0.9, "seen": { "side": 1, "above": 1, "below": 0.5 }, "in": ["hears", "speaks"],
    "move": { "scale": [ { "by": "level", "times": 0.3 } ], "y": [ { "by": "time", "wave": 4, "times": 0.05 } ] } } ] }
```
- Space: the bubble is a circle with radius 1 around 0,0; x to the right, y down. All is clipped to it.
- `shape`: `circle` (`at`, `r`), `path` (`points`, closed unless `open`, `smooth` true for round corners), `water` (`at` [0, height of the surface], `waves` up to 3 of `{ "high", "long", "speed" }`; filled down to the bottom, and it keeps level when the bubble is tilted).
- `fill` and/or `line` (with `width`): a page colour's name or `#rrggbb`. Flat colours only: no gradients, shadows or blur.
- `move`: `x`, `y`, `turn` (degrees), `scale`, `alpha`. Each is a list of up to 4 terms that are added to the shape's own value. A term is `times * input`, or with `wave` (seconds for one round) and `phase` (0 to 1) `times * sin(2π * (input / wave + phase))`. `scale` begins at 1.
- Inputs (`by`): `level` how loud, 0 to 1; `time` seconds; `travel` seconds that run faster when it is loud; `tilt` -1 to 1 sideways; `lean` -1 (seen from below) to 1 (from above), 0 from the side.
- `seen`: how visible it is from each side, 0 to 1, blended by `lean`. Left out: 1.
- `in`: only in these states: `waits` (not ready yet), `hears`, `works`, `speaks`. Left out: in all.
- Muted and "not ready" are always shown by Paddock itself, over any bubble, so no bubble can hide them.
- At most 40 layers, 64 points each, 64 KB, 30 pictures a second.

## index.json, the listing
```json
{ "hub": 1, "updated": "2027-01-01T12:00:00Z",
  "items": [ { "key": "author/harbour", "type": "theme", "id": "harbour", "name": "", "version": "1.0.0", "about": "", "file": "harbour.json", "licence": "MIT", "tags": [], "icon": "", "screenshots": [], "needs": "",
    "may": [], "internet": [], "scripts": {}, "why": {},
    "author": { "login": "author", "name": "" }, "repo": "https://github.com/author/repo", "commit": "40 digits", "published": "", "reviewed": "", "featured": false,
    "files": [ { "path": "harbour.json", "sha256": "", "size": 0 } ], "sig": "" } ],
  "removed": [ { "key": "author/bad", "versions": "all", "why": "", "on": "2027-01-01", "sig": "" } ],
  "sponsors": [ { "name": "", "logo": "", "url": "" } ] }
```
- `key` is `<GitHub login in small letters>/<id>`. One approved version of each item is listed.
- Files are beside the listing, at `items/<key>/<version>/<path>`: a copy, so that an item still installs when its author deletes the repo.
- `sig`: Ed25519, base64, over this UTF-8 text with `\n` after each line: `paddock-hub-1`, key, version, type, then `<sha256> <path>` for each file, sorted by path. For `removed`: `paddock-hub-removed-1`, key, versions, on, why. The private key stays on the owner's computer in `~/.config/paddock-hub/`, never in a repo, a log or the hub program. Paddock holds the public key.
- Paddock installs from the Hub only with a right signature and right sha256 of every file. From a folder or a GitHub address it installs unsigned, and says so.
- `removed`: Paddock warns everybody who has it, and switches it off.
- The listing's address: `https://craftpip.github.io/paddock-hub/index.json`.

## Settled while building (1 January 2027)
- `paddock.json` is always one of an item's `files`, so that it is signed. Name, about and `file` are taken from it where they differ from the listing.
- `removed.versions`: `all`, or versions with a comma between.
- `why`: one entry for each word in `may`, and for `internet` either one entry `internet` or one for each host.
- Bubble, `move`: `x` and `y` are added to where the shape stands; `turn` and `scale` go round its own middle (a path: the middle of its box). Water: surface + sum of `high * sin(2π * (x / long + time * speed))`.
- Bubble, limits: `at` and `points` -10 to 10, `r` 0 to 10, `width` 0 to 2, `times` ±1000, `wave` 0.05 to 3600, `high` 0 to 2, `long` 0.05 to 20, `speed` ±10.
- Publishing: `https://paddock.prrr.in/hub/publish/`. The public key: `public-key.txt` here, base64 of the 32 bytes.
- Paddock is at version 0.1.0 now: our own items leave `needs` out.
- Themes, telling colours apart (OKLab distance): red and green at least 0.05; any other two of the terminal's six colours at least 0.04. Fitted to our own themes, as the plan asks. If one of ours is still below, it stays out and is named to the owner; the number isn't lowered again.
- A `LICENSE` file in the folder is one of the item's `files`. The Hub's own preview is `items/<key>/<version>/preview.webp`, not signed and not one of `files`.
- Effects: `angle` 0 is flat, `size` is from one line or dot to the next, `width` the thickness or the dot's diameter. Effects that follow the size of the letters, or move, stay built into Paddock for now.
- `file` ends in `.json` for a theme, effect or bubble and in `.js` for a plugin, so that the website never serves an author's HTML.
- Bubble: `back` is needed, and so is `speed` in each of the water's `waves`.
