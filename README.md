# Mythosis — web frontend

Mythosis is a browser game about the *Silicella*: single-cell, silicon-based creatures whose genome is written in four bases. Instead of reproducing, they *move*: each step transmutes their sequence, and those mutations are mostly deterministic, shaped by the resources available in the **puddle**, the small environment that all creatures share. Players walk their creatures through space and time, pay for the mutations they force, and keep the puddle stocked with resources so that no creature dies for lack of them.

The purpose of the game is to make creatures evolve to longer genetic sequences by putting them in a state of *stasis* (no spontaneous mutations exist) ; tihs is achieved by forcing the mutation of one or a number of bases. Ultimately this means understanding the algorithm used (deliberately kept absent from this repo), and the complexity dramatically increases with genome length.

The lore lives in `templates/index.html`, the game mechanics (puddle, resources, mutations, steps, stasis, credits) in `templates/rules.html`, and genetics background notes in `templates/genetics.html`. They are served at `/`, `/rules` and `/genetics`.

> Work in progress: accounts, credits, the bucket and the environment are partly stubbed.

## Running

Requires Python 3.10+.

```sh
pip install quart termcolor prettyprinter pendulum
PYTHONPATH=.. python serve.py        # http://localhost:5000
```

`PYTHONPATH=..` makes the real mutation engine (`../mitosis.py`) importable. Without it, `serve.py` falls back to a dummy `Sequence` that mutates at random.

Optional modules, picked up if importable:

| module        | provides                                   | fallback                                |
|---------------|--------------------------------------------|-----------------------------------------|
| `mitosis`     | `Sequence`, `resources_list`               | dummy sequence, empty resource list     |
| `game_params` | `resource_count`                           | resource count for the server/puddle    |
| `meta_login`  | `login_validator`                          | accepts any login                       |

Set `MYTHOSIS_GAME_SECRET_KEY` to keep sessions valid across restarts (a random key is generated otherwise).

For development, log in as `bob` with any password: it is the only account with creatures.

## Layout

- `serve.py`: Quart app with the page routes, the JSON API (`/api/creatures…`, `/api/bucket`), the step websocket (`/ws`) and the 5-second environment stats broadcast
- `custom_exceptions.py`: game events raised by the engine (`ForcedMutation`, `StasisAchieved`, `MutationImpossible`)
- `static/script.js`: the play screen (sequence matrix, walk/run, creature list and infobox)
- `templates/`: HTML pages

## Gameplay notes

- Each step is sent over the websocket as `{"name", "sequence"}`. The server only steps creatures owned by the logged-in user, at no more than `MAX_STEPS_PER_SECOND`, whatever the client asks for.
- Editing the current line in the matrix requests a *forced mutation*, which is counted separately from spontaneous ones.
