# Effects
about: An effect is a still pattern over the terminal, in a small text file.

An effect has no code and no CSS. It is up to six layers, and each is a pattern in one colour. How strong it looks, the user chooses in **Settings**, **Look**, **Effects**, with **Strength**.

## The file
```json
{ "effect": 1, "layers": [
  { "colour": "accent", "alpha": 0.08, "pattern": "lines", "size": 4, "width": 1, "angle": 0 }
] }
```

| Name | What it can be |
|---|---|
| `colour` | One of the theme’s page colours, such as `accent` or `text`, or `#rrggbb`. With a name it fits every theme |
| `alpha` | How solid: 0 to 0.5 |
| `pattern` | `fill` (all of it), `lines`, `grid` or `dots` |
| `size` | From one line or dot to the next: 2 to 200 pixels. Not needed for `fill` |
| `width` | How thick a line is, or how wide a dot: 0.5 to 20 pixels. Not needed for `fill` |
| `angle` | 0 to 180 degrees. At 0 the lines lie flat. May be left out |

The first layer is at the bottom.

## Make it pleasant
- The text has to stay easy to read. Stay below an `alpha` of 0.15 for patterns that lie over every line.
- Try it in a dark and in a light theme.
- Effects that move, or that fit the letters of the font, can’t be made this way yet. The ones Paddock brings along are part of Paddock.

Next: [share it on the Hub](../sharing/).
