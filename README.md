# Granite & Glacier — Curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/aurorabelle788/best-curling-game-20261228-2125-v1/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/aurorabelle788/best-curling-game-20261228-2125-v1/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

A complete, original top-down curling game in the browser: you (Crimson) against the
Frost AI over 8 ends, 8 stones a side, with real ice physics — friction, curl from
rotation, elastic stone collisions, guards, takeouts, sweeping that genuinely extends
and straightens a running stone, hammer advantage, proper end scoring (only the
closest team scores, one point per stone beating the opponent's best), a live
scoreboard, commentary, and synthesized sound. No libraries, no network requests.

## Play

```sh
node serve.ts        # then open http://localhost:8080
```

- **Mouse** — aim the delivery line; **←/→** fine-aim
- **A / D** (or Q/E) — choose curl direction and amount
- **Hold + release Space or mouse button** — charge weight (power), then deliver
- **Sweep:** while your stone runs, scrub the mouse (or hold Space / mouse) in front
  of it — sweeping cuts friction and curl, carrying the stone farther and straighter
- **1/2/3** difficulty (before a match / on title), **F** fast-forward, **M** mute,
  **P** pause, **H** help, **R** restart match, **Enter** confirm / next end

Stones that fail to cross the far hog line, or slide past the back line, are removed.
The team that scores loses the hammer for the next end; a blank end keeps it.

## Hand in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Copies `game/` and `screenshots/` to the output directory and writes `dossier.json`
via the vendored `vendor/makefun-game.ts`. Screenshots are real renders of the game
(`shots.json` lists the deterministic `?shot=` scenes used to take them).

MIT licensed. All art, names and sounds are original and generated in code.
