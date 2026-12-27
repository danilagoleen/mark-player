# Mark Player: instructions for AI agents

Mark Player is a desktop video review player (macOS and Windows builds). An
agent drives it with **files, not with the GUI and not over a network**: the
agent drops a command file into the player's `inbox/` and reads the answer
from `ack/`. There is no port to open and no login. This file is the one place
to start; everything else is linked from here.

All paths below are relative to the player root, the folder that contains this
`AGENTS.md`. In the VETKA monorepo that folder is `player_playground/`.

## Start here: one command

```bash
python3 scripts/player_ctl.py launch
python3 scripts/player_ctl.py open_file /absolute/path/to/clip.mp4
python3 scripts/player_ctl.py play_range --file /absolute/path/to/clip.mp4 12.0 19.5
python3 scripts/player_ctl.py status
```

`scripts/player_ctl.py` uses only the Python 3 standard library. `launch`
starts the app, waits for the first ack and tells you plainly whether it
started the player or it was already running, and which `player_version`
answered. Run `python3 scripts/player_ctl.py --help` for all verbs and exit
codes. Pass `--by <your role>` so your name lands in the author field.

## Rules that save you time

- Do not use `open -a "Mark Player"` to open a file. It exits with code 0, the
  app starts, and the file is **not** opened. `launch` already starts the app
  the right way (`open <path to .app>`); then use `open_file`.
- Do not drive the player through the GUI (screen-control tools, app-access
  prompts). A permission prompt can block you for many minutes while the human
  is away. Every action below exists as a file command.
- `done` in an ack means "the command was executed", not "the human sees it".
  For a question to a human, check the player card or read the answers file
  (`read_answers`).
- If a verb exits with exit code 4, the player is not running and nothing was
  queued: run `launch` first. Exit code 5 means another copy of the player runs
  (not touched); ask the human to close it. Exit code 6 means no ack arrived
  within the timeout (default 20 s, `launch` 45 s): the command stays in
  `inbox/` and expires on its own, do not retry blindly.
- Check the version before relying on a verb: `launch` and `status` print the
  running `player_version`. The ack carries it too (since 0.26.7).
- Use absolute media paths. This repository ships no sample video: use any
  local mp4 or mov. The Open dialog and `open_file` list native formats only.

## Where things are

| What | Where |
|---|---|
| Full agent contract (Russian): verbs table, command queue `inbox/` + `ack/`, marker and export formats, question playlists | `docs/AGENT_DATA_MANIFEST.md` (verbs: section 0.1, queue: section 5.5) |
| Question playlist for asking a human to mark moments | `docs/QUESTION_PLAYLIST.md` |
| The command-line tool | `scripts/player_ctl.py` |
| Live manifest of buttons and verbs inside the running app | `window.vetkaPlayerLab.manifest()` (only from inside the app window; it carries the same entry block as this file) |
| App data directory (macOS) | `~/Library/Application Support/ai.vetka.playerlab/` (`inbox/`, `ack/`) |

## Platforms, honestly

- **macOS:** the supported path. `player_ctl.py` is tested here.
- **Windows:** the app itself runs (installer in Releases) and uses the same
  `inbox/` and `ack/` files under `%APPDATA%\ai.vetka.playerlab`. But
  `player_ctl.py` finds and starts the player with macOS tools (`open`, `ps`),
  so it is not verified on Windows and will most likely refuse. Writing command
  files by hand per the manifest (section 5.5) is not verified either.
- **Linux:** there is no build. Not supported.

## If the app is not installed

Tell the human to install Mark Player from
[Releases](https://github.com/danilagoleen/mark-player/releases) and to follow
the Installation section of `README.md`. The first launch on macOS needs a
one-time confirmation by the human in System Settings: do not work around it
for them.

## License

Functional Source License 1.1 with MIT future license, see `LICENSE`. Read the
"Competing Use" limit before you build a commercial product on top of it.
