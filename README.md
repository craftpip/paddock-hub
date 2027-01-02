# Paddock Hub

Themes, effects, bubbles and plugins that people share for [Paddock](https://github.com/craftpip/paddock). This repo is the data only: the listing and the files. To look through them, go to [paddock.prrr.in/hub](https://paddock.prrr.in/hub/).

Paddock and its website read it at `https://craftpip.github.io/paddock-hub/`, where GitHub Pages serves this folder as it is.

| | |
|---|---|
| `index.json`, `items/` | The listing, and a signed copy of each approved version. Made by `tools/hub.js`: don't edit them by hand |
| `public-key.txt` | The key that the signatures are checked with |
| `FORMAT.md` | The formats, for everybody who reads or writes items |
| `PROGRAM.md` | What the publish page and the review expect of the program that signs people in |
| `own/` | Our own bubbles |
| `tools/` | To check, add, review and sign items |

The website is in Paddock's repo: its pages in `docs/`, what builds and tests them in `site/`. The checks of the formats have one source there too, `docs/js/format.js`, which the tools here use. So clone Paddock beside this folder. Node 22 or newer, and Chrome for the previews.

```sh
node tools/hub.js                      # check, add, remove and verify items
node tools/review.js                   # go through what waits for review: check, sign, commit, and then push
node tools/seed.js <paddock's folder>  # Paddock's own items
npm test                               # the checks, the signatures and the review
```

The private key that signs is made by `node tools/hub.js key` in `~/.config/paddock-hub/` and never leaves that computer. Keep a copy of it somewhere safe: without it nothing new can be signed for the Paddocks that hold `public-key.txt`.

MIT licence. The items have licences of their own.
