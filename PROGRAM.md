# What the website expects of the hub program

Its address is `program` in `config.js`. While that is empty, the publish page says that publishing opens soon, and reports go to GitHub. After a change run `node tools/build.js`, which also allows the address in each page's Content-Security-Policy.

The publish page (`docs/js/publish.js` in Paddock's repo) uses these. Answers are JSON. Each request has `credentials: include`, so the program answers with `Access-Control-Allow-Credentials: true` and the website's own origin, never `*`. It must refuse a POST whose `Origin` isn't the website's.

| Request | Answer |
|---|---|
| `GET /me` | `{ "login": "author" }`, or 401 when nobody is signed in |
| `GET /login?back=<address>` | A page: signs in with GitHub, then goes back. `back` only to the website |
| `POST /logout` | 204 |
| `GET /requests` | `{ "requests": [ { "key": "author/harbour", "name": "Harbour", "type": "theme", "version": "1.0.0", "repo": "https://github.com/author/repo", "state": "review", "why": "", "on": "2027-01-01" } ] }`, the newest first. `state`: `review`, `published` or `change`. `why`: for `change`, what has to change |
| `POST /requests` with `{ "repo": "https://github.com/author/repo", "path": "folder" }` | 201 with `{ "request": {…} }` as above. `path` is `""` for the top folder. When it can't be taken: 4xx with `{ "error": "One sentence", "list": ["What is wrong"] }` |
| `GET /report?item=<key>&version=<version>` | A page with the form for a report |

Everything else is read from `paddock.json` in the repo, in its default branch. What the website sends is no proof: the program checks that the repo is public and belongs to the person, and checks `paddock.json` and the plugin's header with `js/format.js`. It keeps the full commit, and only that commit is reviewed. In the answers `repo` has `/tree/HEAD/<folder>` behind it when the item is in a folder. An item file is untrusted text.

A key begins with the login of the author's first sign-in. It stays when they change their login, and nobody who gets that login later can use it.

## Saying yes

The program holds no key that signs, and none that can write to this repo. Saying yes happens on the owner's computer, with `node tools/review.js`:

1. It gets what waits from the program, and the files from GitHub at the commit that was sent, into a new empty folder. It runs and installs nothing of them.
2. It makes the full check, and shows the report, the permissions and what changed since the last version.
3. After a typed `yes` it signs the item, adds it to the listing and commits that, on this computer.
4. It asks again before it pushes. Only after the push it tells the program, and the author sees "Published".

So the GitHub Actions of the first plan aren't needed. "Needs a change", with the reason, is sent from the program's admin page. Taking an item off goes the same way as adding one: `node tools/review.js remove <author/id>`.

The tool has a token of its own, in `~/.config/paddock-hub/review-token`. The program knows only its SHA-256. With `Authorization: Bearer <token>` it can do this and nothing else:

| Request | Answer |
|---|---|
| `GET /review/waiting` | `{ "waiting": [ { "id": 1, "key": "", "login": "", "type": "", "name": "", "version": "", "repo": "", "path": "", "commit": "40 digits", "sent": "" } ] }` |
| `POST /review/published` with `{ "id", "key", "version", "commit" }` | 200, or 409 when one of them isn't what was sent |
| `GET /review/reports` | `{ "reports": [ { "id": 1, "item": "", "version": "", "reason": "", "text": "", "sent": "" } ] }` |
| `POST /review/removed` with `{ "key", "versions", "why" }` | 200. The author sees "Needs a change" with the reason |
