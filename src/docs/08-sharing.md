# Sharing on the Hub
about: The folder of an item, paddock.json, trying it in Paddock, and publishing it.

Your work stays in your own GitHub repo. The Hub lists it after a person has looked at it, and keeps a copy of each version it approved.

## 1. The folder
Put these in one folder, or in the top folder of a repo:

- the item’s file: `.json` for a theme, an effect or a bubble, `.js` for a plugin
- `paddock.json`, which says what it is
- pictures, if you want, and a `LICENSE`

The [theme maker](../../make/theme/) and the [bubble maker](../../make/bubble/) give you a folder with the first two in it.

```json
{ "paddock": 1, "type": "theme", "id": "harbour", "name": "Harbour", "version": "1.0.0",
  "about": "Dark blue, with the orange of a harbour lamp.", "file": "harbour.json", "licence": "MIT", "tags": ["calm"] }
```

| Name | What it is |
|---|---|
| `paddock` | Always 1 |
| `type` | `theme`, `effect`, `bubble` or `plugin` |
| `id` | 2 to 40 small letters, digits and dashes. It never changes |
| `name` | Up to 40 letters |
| `version` | Three numbers, such as `1.2.3`. Each version you publish needs a new one |
| `about` | One line, up to 160 letters |
| `file` | The item’s file, 1 MB at most |
| `licence` | The short name of an open licence from the SPDX list, such as `MIT`, `Apache-2.0` or `CC-BY-4.0`. It has to allow others to share copies |
| `icon` | May be left out. PNG or WebP, 256 KB at most |
| `screenshots` | May be left out. Up to 6 PNG or WebP pictures, 1 MB each |
| `tags` | May be left out. Up to 5 |
| `needs` | May be left out. The oldest Paddock version it works with, such as `0.1.0` |
| `why` | Only for plugins that ask for something: one sentence for each permission |

Any other name is refused. Paths stay inside the folder: no `..`, and no links.

A plugin’s permissions are read from its own header, so you don’t write them here. Its `id` and `version` have to be the same in both places. For a plugin that uses the internet, `why` has one entry named `internet`, or one for each host:

```json
"why": { "type": "It sends the prompt you tap to the tab in front.", "internet": "It reads the weather." }
```

## 2. Try it in Paddock
Open **Settings**, **Look**, **Paddock Hub**, then **Installed**. Under **Install your own**, type the folder and choose the device it is on, then press **Install**. Paddock says **Not reviewed**, because nobody at the Hub has looked at it.

After a change, open the item there and press **Update**. An item in a GitHub repo can be installed in the same place, by its address: `https://github.com/name/repo`, with `/tree/main/folder` behind it when it is in a folder.

## 3. Publish it
1. Put the folder in a public GitHub repo of your own.
2. Press **Publish** on the item in Paddock, or open the [publish page](../../publish/).
3. Sign in with GitHub and give the repo’s address. The rest is read from `paddock.json`.

The Hub checks that the repo is yours, and checks the files. Then it waits for a person. You see one of three states: **In review**, **Published**, or **Needs a change**, with the reason.

Publishing isn’t open yet. The page says so until it is.

## New versions
Change your files, give `version` a higher number in `paddock.json` (and in the header of a plugin), and publish again. Each new version is looked at too. Paddock offers the update only after that.

## What gets an item refused, or taken off
- It does harm, hides what it does, or asks for more than it needs
- It isn’t your own work, and doesn’t say so, or the licence doesn’t allow it
- It pretends to come from a company
- It doesn’t pass the checks

When something bad is found later, the Hub takes it off. Paddock then tells everybody who has it, and switches it off.
