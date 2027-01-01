# Themes
about: A theme is a file with 28 colours. How to make one, and what it has to reach.

The quickest way is the [theme maker](../../make/theme/). It shows Paddock in your colours, checks them as you go, and gives you the finished folder.

## The file
```json
{ "theme": 1, "kind": "dark",
  "page": { "bg": "#101c26", "side": "#0c161f", "bar": "#15242f", "raise": "#1d3040", "line": "#2a4257", "text": "#dce7ec", "soft": "#b2c4ce", "muted": "#8aa1ae",
    "accent": "#e9a66b", "good": "#86c5a0", "warn": "#e8cf86", "bad": "#ec8f82" },
  "term": { "black": "#2a4050", "red": "#ec8f82", "green": "#86c5a0", "yellow": "#e8cf86", "blue": "#7fb4dc", "magenta": "#c6a3d8", "cyan": "#7cc8cc", "white": "#d3dfe5",
    "brightBlack": "#6d8797", "brightRed": "#f4ab9f", "brightGreen": "#a2d6b8", "brightYellow": "#f1dea6", "brightBlue": "#9fc8e7", "brightMagenta": "#d8bde5", "brightCyan": "#9ddadc", "brightWhite": "#f0f6f8" } }
```

`kind` is `dark` or `light`. All 28 colours have to be there, each as `#rrggbb`, and nothing else.

| Page colour | Where you see it |
|---|---|
| `bg` | The page and the terminal |
| `side` | The sidebar and the row of tabs |
| `bar` | Menus and bars |
| `raise` | Buttons, and what is picked |
| `line` | Lines between parts |
| `text`, `soft`, `muted` | The text, quieter text, and the quietest |
| `accent` | The colour that stands out |
| `good`, `warn`, `bad` | Went well, needs a look, went wrong |

The 16 colours under `term` are the ones programs in a terminal pick from.

## What is checked
The numbers are contrast, as in the web’s own rules (WCAG): 1:1 is the same colour, 21:1 is black on white.

- `text` is at least 7:1 on `bg`, and 4.5:1 on `side`, `bar` and `raise`
- `soft`, `muted`, `accent`, `good`, `warn` and `bad` are at least 4.5:1 on `bg`, and 3:1 on `side`, `bar` and `raise`
- `red` to `cyan` are at least 4.5:1 on `bg`, their bright ones 3:1, `white` and `brightBlack` 2.5:1
- Red and green can be told apart, and so can any two of the six: at least 0.05 and 0.04 in the OKLab colour space
- A dark theme has a dark background, a light one a light background
- It isn’t nearly the same as one that is on the Hub already

A colour that fails is named, and for contrast you get one that would pass.

## For people
Publish your own work. Is it based on somebody else’s? Then say so in `about`, and check that the licence allows it. Don’t name a theme as if a company had made it.

Next: [share it on the Hub](../sharing/).
