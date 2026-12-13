// Smoke tests for Aegis Protocol core logic (A* pathfinding).
// Extracts the <script id="core-logic"> block from the game HTML and exercises it.
// Run: node tests/smoke.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'Tower Defense.html'), 'utf8');
const m = html.match(/<script id="core-logic">([\s\S]*?)<\/script>/);
if (!m) { console.error('FAIL: core-logic script block not found'); process.exit(1); }

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(m[1], sandbox);
const C = sandbox.AegisCore;
if (!C || typeof C.astar !== 'function') { console.error('FAIL: AegisCore.astar not exported'); process.exit(1); }

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS:', name); }
  else { failed++; console.log('FAIL:', name); }
}
const COLS = 20, ROWS = 14;
const START = { x: 0, y: 7 }, GOAL = { x: COLS - 1, y: 7 };
const key = (x, y) => x + ',' + y;
function validPath(path) {
  if (!path || !path.length) return false;
  if (path[0].x !== START.x || path[0].y !== START.y) return false;
  const last = path[path.length - 1];
  if (last.x !== GOAL.x || last.y !== GOAL.y) return false;
  for (let i = 1; i < path.length; i++) {
    if (Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y) !== 1) return false;
  }
  return true;
}

// 1. A* finds a valid path on an empty grid (straight line = shortest possible)
const empty = C.astar(COLS, ROWS, new Set(), START, GOAL);
check('empty grid: path found', !!empty);
check('empty grid: path is valid (start->goal, 4-connected)', validPath(empty));
check('empty grid: path is optimal length (19 steps / 20 cells)', empty && empty.length === COLS);

// 2. Obstacle forces a longer detour path
const wall = new Set();
for (let y = 0; y < ROWS - 1; y++) wall.add(key(10, y)); // vertical wall with a gap at the bottom row
const detour = C.astar(COLS, ROWS, wall, START, GOAL);
check('detour: path found around wall', !!detour);
check('detour: path is valid', validPath(detour));
check('detour: path is longer than empty-grid path', detour && empty && detour.length > empty.length);
check('detour: path never crosses a blocked cell', detour && detour.every(p => !wall.has(key(p.x, p.y))));

// 3. Fully enclosed exit -> no path
const sealed = new Set(wall);
sealed.add(key(10, ROWS - 1)); // close the last gap
check('enclosed: astar returns null when exit is unreachable', C.astar(COLS, ROWS, sealed, START, GOAL) === null);
check('enclosed: pathExistsWith reports false for the sealing cell',
  C.pathExistsWith(COLS, ROWS, wall, START, GOAL, 10, ROWS - 1) === false);
check('open cell: pathExistsWith reports true when a route remains',
  C.pathExistsWith(COLS, ROWS, new Set(), START, GOAL, 5, 5) === true);

// 4. Recomputation after placing an obstacle differs from before
const before = C.astar(COLS, ROWS, new Set(), START, GOAL);
const afterBlocked = new Set([key(9, 7), key(10, 7), key(11, 7)]);
const after = C.astar(COLS, ROWS, afterBlocked, START, GOAL);
check('re-path: path after obstacle differs from before',
  JSON.stringify(before) !== JSON.stringify(after));
check('re-path: new path avoids the placed obstacles',
  after && after.every(p => !afterBlocked.has(key(p.x, p.y))));
check('re-path: new path is still valid', validPath(after));

// 5. Supporting data sanity (towers / waves used by the game)
check('core: 4 tower types defined', Object.keys(C.TOWER_TYPES).length === 4);
check('core: boss waves contain a boss', C.waveComposition(10).includes('boss'));
check('core: HP scale grows with wave', C.waveHpScale(10) > C.waveHpScale(1));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
