# Aegis Protocol — Tower Defense

A grid-based tower defense built around **mazing and live pathfinding**: towers are walls, enemies are agents running a genuine A\* search, and the current route is drawn on the board as an animated dashed line at all times. Every placement or sale re-plans the route — for the board and for every living enemy, from its current cell — so building a longer, bendier maze is the core strategy, not a cosmetic feature. It ships with an **AI Commander** attract mode that scores cells, builds a balanced defense, upgrades, and plays complete games hands-off; the game loads in that mode, and any canvas tap/click or keypress hands control to the player.

![Gameplay](gameplay.gif)

*Above: the AI Commander (attract mode) playing unattended — towers placed by the cell-scoring heuristic, the A\* route visibly bending around them, enemies under fire along it.*

## How to run

- **Local:** open `index.html` (identical to `Tower Defense.html`) in any modern browser. No server, build step, or install is required.
- **Live:** https://linhtruong.com/game/towerdefense

## Design & architecture

The file is split into two script blocks:

1. **`core-logic`** — pure, DOM-free logic: the A\* search, the placement-legality check, and all balance data (`TOWER_TYPES`, `ENEMY_TYPES`, `waveComposition`, `waveHpScale`), exported as `AegisCore`. Because it has no DOM dependencies, `tests/smoke.mjs` can extract and test it directly under Node.
2. **The game IIFE** — state, combat simulation, rendering, HUD/UI, input, audio, and the AI Commander, consuming `AegisCore`.

```mermaid
classDiagram
    class AegisCore {
        +astar(cols, rows, blocked, start, goal) path|null
        +pathExistsWith(cols, rows, blocked, start, goal, x, y) bool
        +TOWER_TYPES
        +ENEMY_TYPES
        +waveComposition(wave) list
        +waveHpScale(wave) number
    }
    class GridAndState {
        +COLS 20
        +ROWS 14
        +SPAWN (0,7)
        +EXIT (19,7)
        +blocked Set~string~
        +path
        +gold / lives / wave / score
    }
    class Pathfinder {
        +recomputePath()
    }
    class Towers {
        +canPlace(x, y)
        +placeTower(x, y, type, byAI)
        +upgradeTower(t)
        +sellTower(t)
        +towerStats(t)
        +pickTarget(t, stats)
    }
    class EnemiesAndWaves {
        +startWave()
        +spawnEnemy(type)
        +damageEnemy(e, dmg, slowPct, slowDur)
        +waveComposition data
    }
    class Economy {
        +kill rewards
        +interest 10 percent capped 50
        +wave-clear bonus 20 + 2*wave
        +sell refund 70 percent
    }
    class AICommander {
        +aiThink() every 0.8s in attract
        +coverage(x, y, range)
        +score = cov*3 + adj*2 + rand*1.5
    }
    class RenderAndLoop {
        +draw() canvas 1000x700
        +update(dt)
        +loop(ts) requestAnimationFrame
    }
    AegisCore <.. Pathfinder : astar
    AegisCore <.. Towers : pathExistsWith, TOWER_TYPES
    AegisCore <.. EnemiesAndWaves : ENEMY_TYPES, wave data
    GridAndState <-- Pathfinder : reads blocked, writes path
    Towers --> Pathfinder : place/sell triggers re-plan
    AICommander --> Towers : placeTower / upgradeTower
    AICommander --> EnemiesAndWaves : startWave
    EnemiesAndWaves --> Economy : rewards and bonuses
    RenderAndLoop --> GridAndState : simulates and draws
```

### A\* pathfinding — flow

```mermaid
flowchart TD
    A[Placement or sale requested] --> B{canPlace checks}
    B -->|Out of bounds / spawn / exit / occupied| R[Refused]
    B --> C[pathExistsWith: tentatively add cell to blocked set]
    C --> D[Run A* SPAWN to EXIT on tentative grid]
    D -->|Returns null - no route remains| R2[Refused with toast: Path blocked]
    D -->|Path exists| E[Commit: deduct gold, add tower, add cell to blocked]
    E --> F[recomputePath: A* SPAWN to EXIT for board route]
    F --> G[For every living enemy: A* from its current cell to EXIT]
    G --> H[Enemy path replaced, waypoint reset to min 1, last index]
    R --> I[No state change]
    R2 --> I
```

Inside `astar` itself: pop the lowest-`f` node from the open list, expand its 4 neighbours, relax `g` scores, and reconstruct the path through `cameFrom` when the goal is popped; if the open list empties, return `null`.

### Wave / enemy flow

```mermaid
flowchart LR
    A[startWave] --> B[Pay interest on unspent gold if wave greater than 0]
    B --> C[wave += 1, build spawn queue from waveComposition]
    C --> D[Spawn one enemy every 0.42s - 0.9s on boss waves]
    D --> E[Enemy follows its A* path waypoint by waypoint]
    E --> F{Reaches EXIT?}
    F -->|Yes| G[Lose 1 life - 5 for a boss, enemy removed]
    F -->|No| H[Towers acquire target, fire homing projectiles]
    H --> I{HP at or below 0 after armor?}
    I -->|Yes| J[Kill: gold reward, score, particles - boss: screen shake]
    I -->|No| E
    G --> K{Queue empty and no enemies left?}
    J --> K
    K -->|Yes| L[Wave-clear bonus gold and score]
    L --> M{Wave 20 cleared with lives left?}
    M -->|Yes| N[Victory]
    M -->|No| A
    G --> O{Lives at or below 0?}
    O -->|Yes| P[Game over]
```

## Algorithms

### A\* as implemented

- **Graph:** the 20 × 14 grid (280 cells). Movement is **4-connected** — neighbours in the order East, West, South, North (`[1,0], [-1,0], [0,1], [0,-1]`); no diagonals.
- **Heuristic:** Manhattan distance, `|x1 − x2| + |y1 − y2|`, which is admissible and consistent for unit-cost 4-connected movement, so the first time the goal is popped the path is optimal.
- **Cost:** uniform — `g` increments by 1 per step; `f = g + h`.
- **Data structures:** the open set is a plain array scanned linearly for the minimum `f` on each iteration (the code comments note the grid is small enough that an f-score scan is fine); `gScore` and `cameFrom` are `Map`s keyed by `"x,y"` strings, and visited nodes go in a `closed` `Set`. Worst-case work is therefore roughly O(V²) with V ≤ 280 — trivial at this grid size, and the search typically terminates far earlier.
- **Edge cases:** start and goal cells are never treated as blocked, even if present in the blocked set; start == goal returns a single-cell path; no route returns `null`.
- **Re-planning triggers:** `recomputePath()` runs on **tower placement, tower sale, and game reset** — not on upgrade (upgrades don't change the blocked set). It recomputes the board route from `SPAWN (0,7)` to `EXIT (19,7)`, then, for **every living enemy**, runs a fresh A\* from the enemy's current cell (`floor(x), floor(y)`, clamped to the grid) to `EXIT`, replacing its path and resetting its waypoint index to `min(1, path.length − 1)`.
- **Block rejection:** `canPlace` rejects out-of-bounds cells, the spawn/exit cells, and occupied cells directly. For sealing, `pathExistsWith` clones the blocked set, adds the candidate cell, and runs the same A\*; if it returns `null` the placement is refused (`"Path blocked"` — shown to the player as a toast: *"⛔ Path blocked — that would seal the last route"*). The AI Commander uses the same `canPlace`, so it can never seal the route either.

### Targeting priorities

Each tower re-evaluates targets on every simulation step (`pickTarget`). Candidates are living enemies whose distance from the tower centre is within `range + enemy radius`. Among them it maximises a value that depends on the tower's per-tower priority:

| Priority | Value maximised | Meaning |
|---|---|---|
| **First** (default for Blaster, Cannon, Frost) | `e.dist` — distance the enemy has travelled along its path | Shoot the enemy furthest along the route (closest to leaking) |
| **Strongest** (default for Sniper) | `e.hp` — current HP | Focus the toughest unit (armored, tanks, bosses) |
| **Fastest** | `e.speed × 1000 + e.dist` | Speed dominates; progress breaks ties toward the front |

The chosen priority is stored per tower and can be changed at any time from the Selected Tower panel.

### Combat resolution

- Towers fire homing projectiles (speed 11 cells/s) at their fire rate; a projectile that reaches its target (within its radius) applies damage, or — for Cannon — applies it to **every enemy within the splash radius (1.25 cells)** of the impact point.
- **Armor is flat reduction:** effective damage per hit is `max(1, damage − armor)`. A Blaster hit (6) against armor 5 therefore chips for 1, while a Sniper hit (85) punches through almost intact — this is what makes fire rate vs. per-hit damage a real trade-off.
- **Frost slow:** a Frost hit sets the enemy's `slowPct` to the maximum of its current value and 45% and extends `slowUntil` to `now + 1.6s`; while slowed, movement speed is multiplied by `(1 − slowPct)`. Slowed enemies render light-blue.

### AI Commander (attract mode / autoplay)

`aiThink()` runs every **0.8 s** while attract mode is on. In order:

1. **Start waves:** if no wave is active and the spawn queue is empty, it calls `startWave()` and returns.
2. **Upgrade first (when rich):** if gold ≥ 190, it finds the sub-level-3 tower with the highest route coverage (below) and upgrades it — but only if at least **40 gold** would remain afterwards.
3. **Spend floor:** if gold < 60, it does nothing this tick.
4. **Pick a tower type by composition rules:**
   - Frost, if fewer than 2 exist and wave ≥ 2;
   - else Cannon, if cannons are fewer than `ceil(towerCount / 4)` and wave ≥ 3;
   - else Sniper, if wave ≥ 5 and fewer than 2 exist;
   - else Cannon when `towerCount % 3 == 2`;
   - else Blaster.
   If gold is less than the chosen type's cost + 20, it falls back to Blaster; if gold is below that cost, it waits.
5. **Score every placeable cell** in columns 1–18 (all rows) that has non-zero coverage:

   ```
   coverage(x, y, range) = number of current A* route cells within Euclidean range of (x, y)
   adj                   = number of the cell's 4 neighbours that are on the current route
   score                 = coverage × 3 + adj × 2 + random × 1.5
   ```

   The adjacency term is the maze-bend bonus: building next to the route forces the path to detour around the new tower, lengthening exposure. The small random term varies placement between games. The highest-scoring cell gets the tower via the normal `placeTower` path (so legality, gold, and re-planning all apply identically to human play).

Attract mode is on at load (`state.attract = true`). Canvas pointer input, keypresses, and most control buttons call `takeControl()`; the **AI** button in Wave Control toggles attract mode back on/off at any time.

## Mechanics

### Objective and lives

- Enemies enter at **IN** `(0, 7)` on the left and pathfind to **EXIT** `(19, 7)` on the right.
- You start with **220 gold** and **20 lives**. Each leaked enemy costs **1 life**; a leaked **boss costs 5**. Lives ≤ 0 ends the game.
- Survive all **20 waves** to win. **Boss waves land every 10 waves (10 and 20).**

### Controls

| Input | Action |
|---|---|
| Click / tap a tower card, then click / tap a cell | Build that tower on that cell |
| Click / tap a placed tower | Select it (upgrade / sell / targeting panel) |
| Mouse hover (desktop, player control only) | Placement preview with range ring; red if the cell is illegal |
| `1` / `2` / `3` / `4` | Select Blaster / Cannon / Frost / Sniper |
| `Space` | Send the next wave (or resume if paused) |
| `P` | Pause / resume |
| Buttons | Send Wave, Pause, Speed 1×/2×, Sound on/off, Path overlay on/off, AI (hand control to / take control from the AI Commander), Fullscreen, Restart |

**Mobile:** the layout stacks (sidebar becomes a grid below the board at ≤ 820 px width) and everything is touch-driven — tap a tower card, tap a cell to build; tap a placed tower to select it. Pointer events are used throughout, so mouse and touch share one code path.

Speed 2× runs the simulation step twice per animation frame. The loop is `requestAnimationFrame` with delta timing capped at 0.05 s per frame.

### Tower roster

Base stats at level 1 (`TOWER_TYPES` in the code):

| Tower | Cost | Range (cells) | Damage | Fire rate (shots/s) | Special |
|---|---|---|---|---|---|
| Blaster | 50g | 2.6 | 6 | 5.0 | Rapid-fire, cheap filler |
| Cannon | 100g | 3.0 | 26 | 0.85 | Splash damage, radius 1.25 cells |
| Frost | 75g | 2.9 | 3 | 2.2 | Slows enemies 45% for 1.6 s |
| Sniper | 125g | 5.2 | 85 | 0.55 | Long range, heavy single-target; defaults to Strongest |

**Upgrades (3 levels max):**

- Upgrade cost = `round(baseCost × 0.8 × currentLevel)` — i.e. level 1→2 costs 40 / 80 / 60 / 100g (Blaster / Cannon / Frost / Sniper) and level 2→3 costs 80 / 160 / 120 / 200g.
- Damage scales **×1.55 per level** (`1.55^(level−1)`), range grows **+0.25 cells per level**, and fire rate grows **+12% per level**.
- **Sell** refunds `floor(70% × total gold invested)` (purchase + upgrades), frees the cell, and re-plans all routes.

### Enemy roster

Base stats (`ENEMY_TYPES`); HP is scaled per wave (below) and rounded:

| Enemy | Base HP | Speed (cells/s) | Kill reward | Radius (cells) | Armor (flat) |
|---|---|---|---|---|---|
| Basic | 30 | 1.05 | 6g | 0.30 | 0 |
| Fast | 20 | 1.95 | 7g | 0.27 | 0 |
| Swarm | 10 | 1.45 | 3g | 0.20 | 0 |
| Armored | 95 | 0.78 | 14g | 0.34 | 3 |
| Tank | 260 | 0.55 | 26g | 0.40 | 5 |
| Boss | 2,600 | 0.48 | 300g | 0.52 | 4 |

- **HP scaling:** `HP = round(baseHP × 1.19^(wave−1))`.
- **Armor behaviour:** every hit loses a flat `armor` points of damage (minimum 1 gets through). Rapid-fire towers bounce off Armored/Tank units; Cannons and Snipers punch through. Armored enemies render with a light ring; bosses get a wide HP bar with a numeric HP readout, a 60-particle burst and screen shake on death.
- **Spawn pacing:** one enemy every 0.42 s, or every 0.9 s on boss waves.

**Wave composition** (`waveComposition(wave)`, with `n = 6 + 2 × wave`):

| Condition | Composition |
|---|---|
| Normal wave | `n` Basic |
| Wave ≥ 2 | + `floor(n × 0.35)` Fast |
| Wave ≥ 3 | + `floor(n × 0.5)` Swarm |
| Wave ≥ 4 | + `floor(n × 0.3)` Armored |
| Wave ≥ 7 | + `floor(wave × 0.6)` Tank |
| Wave divisible by 10 (boss wave) | **Replaces** the above: 1 Boss + `floor(wave / 2)` Armored + `wave` Swarm |

### Economy

- **Kill gold:** the per-enemy reward in the table above, paid on kill.
- **Interest:** when a wave is started and at least one wave has already been played, unspent gold earns `min(50, floor(gold × 10%))`, shown as a floating "Interest +Ng" message. Hoarding early is a deliberate, compounding strategy.
- **Wave-clear bonus:** when the spawn queue and the board are both empty, you receive `20 + 2 × wave` gold.
- **Score:** a kill scores `reward × 10 + wave × 5`; clearing a wave scores `100 × wave`.
- **Records:** best wave and best score persist in `localStorage` under `aegis_best_wave` / `aegis_best_score` and are shown in the header (as the max of the stored record and the current run).

## Tests

```
node tests/smoke.mjs
```

The smoke test extracts the pure `core-logic` block from the game HTML and verifies: A\* finds an optimal path on an empty grid, finds a longer valid detour around an obstacle, returns `null` when the exit is fully enclosed, the placement-legality check agrees, and re-pathing after an obstacle produces a different, valid route.

## Tech notes

- **Single-file HTML** — `index.html` (with an identical copy as `Tower Defense.html`): markup, CSS, and vanilla JavaScript in two script blocks. Canvas rendering on a logical 1000 × 700 board (20 × 14 cells × 50 px), scaled to fit its container.
- **Zero dependencies, zero external requests** — no libraries, fonts, images, or audio files are fetched. Sound effects are synthesised with WebAudio oscillators; all graphics are drawn on the canvas.
- **Client-side only** — no server, accounts, or network play. The only persistence is the two `localStorage` best-record keys above.
- Presentation details: particle bursts, muzzle flashes, floating combat text, screen shake on boss kills and leaks, and an animated dashed overlay of the live A\* route (toggleable with the Path button).

## License

MIT — see `LICENSE`. Copyright Linh Truong.
