# Paddock Hub

Themes, effects, bubbles and plugins that people share for [Paddock](https://github.com/craftpip/paddock): the listing, and the websites that show it. GitHub Pages serves this folder as it is.

| | |
|---|---|
| `index.json`, `items/` | The listing, and a signed copy of each approved version. Made by `tools/hub.js`: don't edit them by hand |
| `FORMAT.md` | The formats, for everybody who reads or writes items |
| `PROGRAM.md` | What the publish page and the review expect of the hub program |
| `config.js` | The addresses: sponsors page, hub program, repos. What has no address yet is hidden |
| `src/` | The pages and the docs, as they are written. `node tools/build.js` makes the HTML, the plain text and the docs' search from them. `src/not-yet.md` is the note on what the public Paddock doesn't have yet: change it when it has |
| `js/`, `css/`, `font/`, `img/` | What the pages load. `js/format.js` has all the checks, for the tool and the makers. `css/site.css` and the three fonts in it are the same in Paddock's own website (`docs/` in its repo) |
| `own/` | Our own bubbles |

Nothing has to be installed: Node 22 or newer, and Chrome for the previews and the tests that use a browser.

```sh
node tools/hub.js                          # check, add, remove and verify items
node tools/review.js                       # go through what waits for review: check, sign, commit, and then push
node tools/build.js                        # after a change in src/ or config.js
node tools/seed.js <paddock's folder>      # Paddock's own items
npm test                                   # the checks, the signatures, the makers, the publish page and the review
node tools/facts.js <paddock's folder>     # do the docs still say what Paddock does?
node tools/try-pages.js                    # every page at three sizes: the bar, the links, and the docs' search, menu and Copy
node scripts/own.js node <this folder>/tools/try-examples.js   # in Paddock's folder: adds every example of the docs to a test Paddock
node tools/same-bubbles.js <paddock's folder>   # does Paddock draw a bubble as we do?
node tools/look.js <folder> /make/theme/   # pictures of a page, phone and computer, dark and light
```

The private key that signs is made by `node tools/hub.js key` in `~/.config/paddock-hub/` and never leaves that computer. Keep a copy of it somewhere safe: without it nothing new can be signed for the Paddocks that hold `public-key.txt`.

MIT licence. The items have licences of their own. The fonts have theirs in `font/`.
