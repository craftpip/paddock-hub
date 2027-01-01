# Bubbles
about: The voice bubble as a file: flat shapes, and how they move with the voice, the phone and the time.

The bubble is what you look at while you talk with an agent. The [bubble maker](../../make/bubble/) has it all with sliders, and shows the result at once.

A bubble is a file with shapes, never code. So the page and the apps can draw the same one, and it can do no harm.

## The file
```json
{ "bubble": 1, "back": "raise", "layers": [
  { "shape": "water", "at": [0, 0.3], "waves": [{ "high": 0.06, "long": 1.7, "speed": 0.4 }], "fill": "accent",
    "move": { "y": [{ "by": "level", "times": -0.4 }] } },
  { "shape": "circle", "at": [0, -0.3], "r": 0.2, "fill": "warn", "in": ["hears", "speaks"] }
] }
```

The bubble is a circle with a radius of 1, and its middle is `[0, 0]`. The first number goes to the right, the second down. Whatever is outside the circle is cut off. `back`, the colour behind everything, has to be there. The first layer is at the back.

## Shapes
| Shape | What it needs |
|---|---|
| `circle` | `at` and `r` |
| `path` | `points`, 2 to 64 of them. It is closed unless `open` is true. `smooth` makes its corners round |
| `water` | `at`, `[0, height of the surface]`, and up to 3 `waves`. It is filled down to the bottom, and keeps level when the phone is tilted |

- `fill` is the colour inside, `line` the colour of the outline, `width` how thick that is. It needs at least one of the two colours. A colour is one of the theme’s page colours, such as `accent`, or `#rrggbb`. There are no gradients, shadows or blur.
- `alpha` is how solid it is, 0 to 1.
- A wave has three numbers: `high`, `long` from one top to the next, and `speed` in rounds a second. Below 0 it runs the other way.

## How things move
`move` has lists of terms under `x`, `y`, `turn` (degrees), `scale` and `alpha`, up to 4 in each. They are added to the shape’s own place, size or solidity. `turn` and `scale` go round the shape’s own middle.

A term is `times` multiplied by what `by` says:

| `by` | What it is |
|---|---|
| `level` | How loud the voice is, 0 to 1 |
| `time` | Seconds |
| `travel` | Seconds that run faster while it is loud |
| `tilt` | The phone tilted to the side, -1 to 1 |
| `lean` | -1 seen from below, 0 from the side, 1 from above |

With `wave` it goes back and forth: `times * sin(2π * (input / wave + phase))`. `wave` is the length of one round, in seconds for `time`, and `phase`, 0 to 1, is where it begins.

- Bob up and down: `"y": [{ "by": "time", "times": 0.04, "wave": 4 }]`
- Grow with the voice: `"scale": [{ "by": "level", "times": 0.3 }]`
- Stay upright when the phone is tilted: `"turn": [{ "by": "tilt", "times": -90 }]`

## When a shape is there
- `seen` says how visible it is from each side: `{ "side": 1, "above": 0, "below": 0.5 }`. So a boat can have one drawing from the side and another from above.
- `in` names the states it is shown in: `waits` (not ready yet), `hears`, `works`, `speaks`. Left out, it is there in all of them.
- Muted and “not ready” are always shown by Paddock itself, over any bubble. You can’t hide them, and needn’t draw them.

## Limits
At most 40 layers and 64 KB. It is drawn at most 30 times a second. Points and places are -10 to 10, `r` 0 to 10, `width` 0 to 2, `times` -1000 to 1000, `wave` 0.05 to 3600 seconds, `high` 0 to 2, `long` 0.05 to 20, `speed` -10 to 10.

## Make it clear
- One has to see at a glance whether it listens, works or speaks. Give each state something of its own.
- Look at it from the side, from above and from below, and at the size of a thumbnail.
- Let something move with `level` or `travel`, or nobody sees that they are heard.

The three bubbles on the [Hub](../../bubbles/) are good to start from: open one in the maker.

Next: [share it on the Hub](../sharing/).
