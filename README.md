# Mythosis — web frontend

Mythosis is a browser game about the *Silicella*: single-cell, silicon-based creatures whose genome is written in four bases. Instead of reproducing, they *move*: each step transmutes their sequence, and those mutations are mostly deterministic, shaped by the resources available in the **puddle**, the small environment that all creatures share. Players walk their creatures through space and time, pay for the mutations they force, and keep the puddle stocked with resources so that no creature dies for lack of them.

The purpose of the game is to make creatures evolve to longer genetic sequences by putting them in a state of *stasis* (no spontaneous mutations exist) ; tihs is achieved by forcing the mutation of one or a number of bases. Ultimately this means understanding the algorithm used (deliberately kept absent from this repo), and the complexity dramatically increases with genome length.

The lore lives in `templates/index.html`, the game mechanics (puddle, resources, mutations, steps, stasis, credits) in `templates/rules.html`, and genetics background notes in `templates/genetics.html`. They are served at `/`, `/rules` and `/genetics`.

> Work in progress: accounts, credits, the bucket and the environment are partly stubbed.

## Running

Requires Python 3.10+.

```sh
pip install quart termcolor prettyprinter pendulum
PYTHONPATH=.. python serve.py create-admin USERNAME   # first run only: asks for a password
PYTHONPATH=.. python serve.py                         # http://localhost:5000 ; --port N, --host ADDR, --help
```

Player accounts are created by an admin at `/admin`, each with a fixed maximum number of creatures.

`PYTHONPATH=..` makes the real mutation engine (`../mitosis.py`) importable. Without it, `serve.py` falls back to a dummy `Sequence` that mutates at random.

Optional modules, picked up if importable:

| module        | provides                                   | fallback                                |
|---------------|--------------------------------------------|-----------------------------------------|
| `mitosis`     | `Sequence`, `resources_list`               | dummy sequence, empty resource list     |
| `game_params` | `resource_count`                           | resource count for the server/puddle    |
| `meta_login`  | `login_validator`                          | password checked against the database   |

Accounts, login sessions and creatures are stored in SQLite (`mythosis.db` next to `serve.py`, or the path in `MYTHOSIS_DB`). For each creature this covers its birth parameters, birth sequence, last effective step sequence and counters, but not its mutation history. With `meta_login`, the account must still exist in the database.

Set `MYTHOSIS_GAME_SECRET_KEY` to a fixed value so that flash messages survive restarts (a random key is generated otherwise). Logins survive restarts either way.

Session cookies are marked `Secure`: browsers only send them over HTTPS, or to `http://localhost`. To test over plain HTTP from another machine, set `MYTHOSIS_INSECURE_COOKIES=1` (never in production).

Failed logins are limited per username: after `MYTHOSIS_LOGIN_MAX_FAILURES` (5) failures within `MYTHOSIS_LOGIN_FAILURE_WINDOW` seconds (900), that username is refused until the oldest failure is out of the window.

## Layout

- `serve.py`: Quart app with the page routes, the JSON API (`/api/creatures…`, `/api/bucket`), the step websocket (`/ws`) and the 5-second environment stats broadcast
- `db.py`: SQLite schema and queries (users, sessions, creatures)
- `custom_exceptions.py`: game events raised by the engine (`ForcedMutation`, `StasisAchieved`, `MutationImpossible`)
- `static/script.js`: the play screen (sequence matrix, walk/run, creature list and infobox)
- `static/menu.js`: the header menu common to all pages
- `templates/`: HTML pages, all extending `base.html` (common header and menu)

## Custom visualizations

The "Custom visualization" box on the play page draws the currently editable sequence, and redraws it whenever that sequence changes: after a step, an edit, a row change or a creature change. Built-in scripts live in `static/visualizations/` and are listed automatically. Players can upload their own `.js` files, which are kept in their browser's localStorage.

A script names itself on its first line and registers a renderer:

```js
// @name My visualization
registerVisualization({
	name: 'My visualization',
	render(root, ctx){	// may be async
		// ctx: { sequence, birth_sequence, name, symbols, classes }
		const pre = document.createElement('pre');
		[...ctx.sequence].forEach((base, i) => {
			const span = document.createElement('span');
			span.className = ctx.classes[i];	// same colours as in the matrix
			span.textContent = base;
			pre.append(span);
		});
		root.replaceChildren(pre);
		fitText(pre);	// fill the box without overflow
	},
});
```

`ctx.classes[i]` holds the matrix colour classes of base `i` (`black-bold`, `white-bold`, `green`, `cyan`, `bold`, `edited`), which the frame styles like the main display. It also defines `.editable` (the editable line's background) and `.dim`. `fitText(el)` gives `el` the largest font size at which it fits the box, and refits when the box is resized.

Scripts run in a sandboxed iframe with no network access. They can't use the player's session or call the game API, so an uploaded script can't act on the player's behalf. Errors appear in the box.

Since the frame can't load anything, a script asks for a library with a `// @require NAME` line, and the play page inlines it in the frame before the script. Libraries are listed in `LIBRARIES` in `static/visualizations.js` and served from `static/vendor/`; they must be classic (non-module) builds that define a global. Currently:

- `three`: three.js r159, the last release with a classic build (global `THREE`), used by `phyllotaxis_sphere.js`. It is not in the repo; fetch it once with:

  ```sh
  mkdir -p static/vendor
  curl -fL -o static/vendor/three.min.js https://cdn.jsdelivr.net/npm/three@0.159.0/build/three.min.js
  curl -fL -o static/vendor/three.LICENSE https://cdn.jsdelivr.net/npm/three@0.159.0/LICENSE
  ```

  r159 logs a deprecation warning about `build/three.min.js` in the browser console; it is harmless.

## Gameplay notes

- Each step is sent over the websocket as `{"name", "sequence"}`. The server only steps creatures owned by the logged-in user, at no more than `MAX_STEPS_PER_SECOND`, whatever the client asks for.
- Editing the current line in the matrix requests a *forced mutation*, which is counted separately from spontaneous ones.
