// GRAVITY GARDEN — pure game logic / AI.
// Pure ES module: no DOM, no network. Importable from Node and the browser.
//
// Rules summary (deterministic; same seed => same game):
// - Two 4x4 gardens. Seeds are red (sun) / blue (moon) / gold (star).
// - Two orthogonally adjacent same-colour seeds fuse into one flower.
// - Gravity (up/down/left/right) slides every unfixed seed on BOTH boards.
// - 8 rounds, 3 energy per turn, one card per turn. First to 12 wins at once
//   (judged after the current fusion chain finishes settling); after round 8
//   the higher score wins; a tie plays one overtime round (round 9), then draw.
// - Fusion chain scoring inside one resolution: 2, 3, 5, then 7 points each.
//   A chain of >= 3 fusions emits a resonance event.

export const COLORS = {
  red:  { id: 'red',  name: '太阳', en: 'SUN',  nameEn: 'Sun',  label: '红色 · 太阳', hex: '#ff5a4e', glow: '#ffb199' },
  blue: { id: 'blue', name: '月光', en: 'MOON', nameEn: 'Moon', label: '蓝色 · 月光', hex: '#4e8cff', glow: '#a9c8ff' },
  gold: { id: 'gold', name: '星辰', en: 'STAR', nameEn: 'Star', label: '金色 · 星辰', hex: '#ffc53d', glow: '#ffe29a' },
};

export const CARD_DEFS = {
  sun:     { id: 'sun',     name: '太阳种子', en: 'SUN SEED',  cost: 1, color: 'red',  type: 'seed',
             desc: '在自己的花园种下一颗红色太阳种子。', enDesc: 'Plant a red sun seed in your garden.' },
  moon:    { id: 'moon',    name: '月光种子', en: 'MOON SEED', cost: 1, color: 'blue', type: 'seed',
             desc: '在自己的花园种下一颗蓝色月光种子。', enDesc: 'Plant a blue moon seed in your garden.' },
  star:    { id: 'star',    name: '星辰种子', en: 'STAR SEED', cost: 2, color: 'gold', type: 'seed',
             desc: '在自己的花园种下一颗金色星辰种子。', enDesc: 'Plant a gold star seed in your garden.' },
  gravity: { id: 'gravity', name: '重力翻转', en: 'GRAVITY',   cost: 2, color: null,   type: 'gravity',
             desc: '选择一个方向，双方花园中未固定的种子都会朝该方向滑动到底。',
             enDesc: 'Choose a direction: every unfixed seed in both gardens slides that way.' },
  root:    { id: 'root',    name: '生根',     en: 'ROOT',      cost: 1, color: null,   type: 'root',
             desc: '固定自己的一颗种子，直到下一次重力结算为止，它不会滑动。',
             enDesc: 'Root one of your seeds: it will not slide until the next gravity resolves.' },
  pollen:  { id: 'pollen',  name: '花粉牵引', en: 'POLLEN',    cost: 2, color: null,   type: 'pollen',
             desc: '让自己的一颗种子朝最近的同色种子移动一格（必须更靠近）。',
             enDesc: 'Move one of your seeds one cell toward its nearest same-colour seed.' },
};

export const DIRS = {
  up:    { id: 'up',    dx: 0,  dy: -1, arrow: '↑', name: '向上', en: 'UP' },
  down:  { id: 'down',  dx: 0,  dy: 1,  arrow: '↓', name: '向下', en: 'DOWN' },
  left:  { id: 'left',  dx: -1, dy: 0,  arrow: '←', name: '向左', en: 'LEFT' },
  right: { id: 'right', dx: 1,  dy: 0,  arrow: '→', name: '向右', en: 'RIGHT' },
};

const SIDES = ['player', 'ai'];
const COLOR_IDS = ['red', 'blue', 'gold'];
const WIN_SCORE = 12;
const MAX_ROUND = 8;
const HAND_LIMIT = 5;
const CHAIN_POINTS = [2, 3, 5, 7]; // 4th and later fusions in a chain: 7
// Weighted deck: seed cards are common, gravity/root/pollen are rarer.
const DECK_COMPOSITION = { sun: 9, moon: 9, star: 6, gravity: 5, root: 3, pollen: 4 };

const other = (side) => (side === 'player' ? 'ai' : 'player');
const xy = (i) => ({ x: i % 4, y: Math.floor(i / 4) });
const idx = (x, y) => y * 4 + x;
const inBounds = (x, y) => x >= 0 && x < 4 && y >= 0 && y < 4;

// ---------- deterministic RNG (mulberry32) ----------
function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return (Math.floor(seed) >>> 0) || 1;
  const s = String(seed ?? 1);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) || 1;
}
function mulberry32(seed) {
  let a = hashSeed(seed);
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Advance the RNG stored inside a (cloned) state, so simulations never
// pollute the real game's random stream.
function stateRandom(state) {
  state.rngState = (state.rngState + 0x6d2b79f5) >>> 0;
  let t = state.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function buildDeck(rand) {
  const deck = [];
  for (const [cardId, n] of Object.entries(DECK_COMPOSITION)) {
    for (let i = 0; i < n; i++) deck.push(cardId);
  }
  return shuffle(deck, rand);
}

// ---------- board helpers ----------
function boardSignature(board) {
  return board.map((c) => (c ? c.color[0] + (c.type === 'flower' ? 'F' : 's') : '.')).join('');
}

// Slide every unfixed seed on one board toward dir, as far as it can go.
// Blocked by the edge, flowers, fixed seeds and other seeds; never passes
// through. Front-most seeds (closest to dir) move first, so the result is
// deterministic. Mutates `board`; returns the list of moves made.
function slideBoard(board, dir, boardName) {
  const { dx, dy } = DIRS[dir];
  const order = Array.from({ length: 16 }, (_, i) => i).sort((a, b) => {
    const pa = xy(a), pb = xy(b);
    const projA = pa.x * dx + pa.y * dy, projB = pb.x * dx + pb.y * dy;
    return projB - projA || a - b; // front first, then row-major
  });
  const moves = [];
  const movedIds = new Set();
  for (const from of order) {
    const cell = board[from];
    if (!cell || cell.type !== 'seed' || cell.fixed || movedIds.has(cell.id)) continue;
    let { x, y } = xy(from);
    let cur = from;
    while (inBounds(x + dx, y + dy) && board[idx(x + dx, y + dy)] === null) {
      board[idx(x + dx, y + dy)] = cell;
      board[cur] = null;
      x += dx; y += dy; cur = idx(x, y);
    }
    if (cur !== from) {
      movedIds.add(cell.id);
      moves.push({ board: boardName, from, to: cur, color: cell.color, id: cell.id, dir });
    }
  }
  return moves;
}

function hasAdjacentSameColour(board) {
  for (let i = 0; i < 16; i++) {
    const c = board[i];
    if (!c || c.type !== 'seed') continue;
    const { x, y } = xy(i);
    for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
      if (!inBounds(nx, ny)) continue;
      const n = board[idx(nx, ny)];
      if (n && n.type === 'seed' && n.color === c.color) return true;
    }
  }
  return false;
}

// Preset garden: 4 seeds (one same-colour pair separated by exactly one
// empty cell, plus the other two colours), no same-colour neighbours, and
// at least one gravity direction that can bring the pair together.
function presetColours(rand, avoidSignature) {
  const pairs = [];
  for (let y = 0; y < 4; y++) for (const x of [0, 1]) pairs.push([idx(x, y), idx(x + 2, y), idx(x + 1, y)]);
  for (let x = 0; x < 4; x++) for (const y of [0, 1]) pairs.push([idx(x, y), idx(x, y + 2), idx(x, y + 1)]);
  for (let attempt = 0; attempt < 300; attempt++) {
    const pairColour = COLOR_IDS[Math.floor(rand() * 3)];
    const singles = shuffle(COLOR_IDS.filter((c) => c !== pairColour), rand);
    const [a, b, middle] = pairs[Math.floor(rand() * pairs.length)];
    const rest = shuffle(
      Array.from({ length: 16 }, (_, i) => i).filter((i) => i !== a && i !== b && i !== middle),
      rand,
    );
    const colours = new Array(16).fill(null);
    colours[a] = pairColour; colours[b] = pairColour;
    colours[rest[0]] = singles[0]; colours[rest[1]] = singles[1];
    const board = colours.map((color, i) => (color ? { type: 'seed', color, id: i, fixed: false } : null));
    if (boardSignature(board) === avoidSignature) continue;
    if (hasAdjacentSameColour(board)) continue;
    const gravityCanFuse = Object.keys(DIRS).some((dir) => {
      const copy = board.map((c) => (c ? { ...c } : null));
      slideBoard(copy, dir, 'player');
      return hasAdjacentSameColour(copy);
    });
    if (gravityCanFuse) return colours;
  }
  // Deterministic fallback (never expected): red pair with a gap on row 0.
  const colours = new Array(16).fill(null);
  colours[0] = 'red'; colours[2] = 'red'; colours[5] = 'blue'; colours[10] = 'gold';
  if (boardSignature(colours.map((color, i) => (color ? { type: 'seed', color, id: i } : null))) === avoidSignature) {
    colours[0] = 'blue'; colours[2] = 'blue'; colours[5] = 'gold'; colours[10] = 'red';
  }
  return colours;
}

// ---------- game creation / cloning ----------
export function createGame(seed = 1, difficulty = 'normal') {
  const rand = mulberry32(hashSeed(seed));
  const diff = ['easy', 'normal', 'hard'].includes(difficulty) ? difficulty : 'normal';
  let nextId = 1;
  const makeBoard = (colours) =>
    colours.map((color) => (color ? { type: 'seed', color, id: nextId++, fixed: false } : null));

  const playerColours = presetColours(rand, null);
  const playerBoard = makeBoard(playerColours);
  const aiColours = presetColours(rand, boardSignature(playerBoard));
  const aiBoard = makeBoard(aiColours);

  const hands = {}, decks = {};
  for (const side of SIDES) {
    const deck = buildDeck(rand);
    const hand = deck.splice(0, 4);
    // Guarantee at least two seed cards in the opening hand (swap with deck),
    // so nobody opens with only gravity/root/pollen.
    const seedCount = () => hand.filter((c) => CARD_DEFS[c].type === 'seed').length;
    while (seedCount() < 2) {
      const handIdx = hand.findIndex((c) => CARD_DEFS[c].type !== 'seed');
      const deckIdx = deck.findIndex((c) => CARD_DEFS[c].type === 'seed');
      if (handIdx < 0 || deckIdx < 0) break;
      [hand[handIdx], deck[deckIdx]] = [deck[deckIdx], hand[handIdx]];
    }
    hands[side] = hand;
    decks[side] = deck;
  }

  return {
    seed,
    difficulty: diff,
    round: 1,
    overtime: false,
    turn: 'player',
    phase: 'play',
    gravity: 'down',
    energy: { player: 3, ai: 3 },
    score: { player: 0, ai: 0 },
    boards: { player: playerBoard, ai: aiBoard },
    hands,
    decks,
    discards: { player: [], ai: [] },
    winner: null,
    lastEvents: [],
    rngState: hashSeed(seed) ^ 0x85ebca6b,
    nextId,
    turnCount: { player: 0, ai: 0 },
  };
}

export function cloneState(state) {
  const cloneBoard = (board) => board.map((c) => (c ? { ...c } : null));
  return {
    ...state,
    energy: { ...state.energy },
    score: { ...state.score },
    boards: { player: cloneBoard(state.boards.player), ai: cloneBoard(state.boards.ai) },
    hands: { player: [...state.hands.player], ai: [...state.hands.ai] },
    decks: { player: [...state.decks.player], ai: [...state.decks.ai] },
    discards: {
      player: [...(state.discards?.player ?? [])],
      ai: [...(state.discards?.ai ?? [])],
    },
    lastEvents: state.lastEvents ? state.lastEvents.map((e) => ({ ...e })) : [],
    turnCount: { ...(state.turnCount ?? { player: 0, ai: 0 }) },
  };
}

// ---------- fusion resolution ----------
// Greedy disjoint pairing, deterministic order: row-major cells, right
// neighbour checked before down neighbour. Each seed joins at most one
// fusion per scan.
function findFusionPairs(board) {
  const used = new Set();
  const pairs = [];
  for (let i = 0; i < 16; i++) {
    const cell = board[i];
    if (!cell || cell.type !== 'seed' || used.has(i)) continue;
    const { x, y } = xy(i);
    for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
      if (!inBounds(nx, ny)) continue;
      const j = idx(nx, ny);
      const n = board[j];
      if (n && n.type === 'seed' && n.color === cell.color && !used.has(j)) {
        used.add(i); used.add(j);
        pairs.push([i, j]);
        break;
      }
    }
  }
  return pairs;
}

// The flower occupies the cell closer to the current gravity direction;
// ties (gravity perpendicular to the pair) go to the upper-left cell.
function flowerCell(a, b, gravity) {
  const { dx, dy } = DIRS[gravity];
  const pa = xy(a), pb = xy(b);
  const projA = pa.x * dx + pa.y * dy, projB = pb.x * dx + pb.y * dy;
  if (projA !== projB) return projA > projB ? a : b;
  return Math.min(a, b);
}

// Resolve all fusions on both boards (player board scanned first).
// Batch-fuse every disjoint pair, score with chain escalation
// (2, 3, 5, 7, 7, ...), slide once under current gravity, rescan.
// Fixed seeds stay fixed and act as blockers during these slides; only a
// gravity card releases them. Returns chain statistics.
function resolveFusions(state, actor, events) {
  let count = 0, points = 0, firstToWinScore = null;
  const fusions = [];
  for (let guard = 0; guard < 32; guard++) {
    const batch = [];
    for (const side of SIDES) {
      for (const [a, b] of findFusionPairs(state.boards[side])) batch.push({ side, a, b });
    }
    if (batch.length === 0) break;
    for (const { side, a, b } of batch) {
      const board = state.boards[side];
      const seedA = board[a], seedB = board[b];
      if (!seedA || !seedB) continue; // cannot happen: pairs are disjoint
      count += 1;
      const pts = CHAIN_POINTS[Math.min(count, CHAIN_POINTS.length) - 1];
      points += pts;
      const cell = flowerCell(a, b, state.gravity);
      const flower = { type: 'flower', color: seedA.color, id: state.nextId++ };
      board[a] = null; board[b] = null; board[cell] = flower;
      state.score[side] += pts;
      if (state.score[side] >= WIN_SCORE && firstToWinScore === null) firstToWinScore = side;
      const fusion = {
        kind: 'fusion', board: side, side, cell, cells: [a, b],
        color: seedA.color, points: pts, chain: count,
        seedIds: [seedA.id, seedB.id], flowerId: flower.id,
      };
      fusions.push(fusion);
      events.push(fusion);
      events.push({
        kind: 'score', board: side, side, cell, color: seedA.color,
        points: pts, total: state.score[side], chain: count,
      });
    }
    for (const side of SIDES) {
      for (const m of slideBoard(state.boards[side], state.gravity, side)) {
        events.push({ kind: 'slide', ...m, afterFusion: true });
      }
    }
  }
  if (count >= 3) {
    events.push({ kind: 'resonance', side: actor, board: actor, chain: count, points });
  }
  return { count, points, firstToWinScore, fusions };
}

// ---------- pollen targeting ----------
// Best destination for the seed at `cell`: an adjacent empty cell that
// strictly reduces the Manhattan distance to the nearest other same-colour
// seed on the same board. Ties: smallest resulting distance, then
// down/right/up/left. Returns {dest} or {error} with a Chinese reason.
function pollenDestination(board, cell) {
  const seed = board[cell];
  const { x, y } = xy(cell);
  const targets = [];
  for (let i = 0; i < 16; i++) {
    const c = board[i];
    if (i !== cell && c && c.type === 'seed' && c.color === seed.color) targets.push(i);
  }
  if (targets.length === 0) {
    return { error: `花园里没有其他${COLORS[seed.color].name}种子，花粉无处牵引` };
  }
  const distToNearest = (i) => {
    const p = xy(i);
    return Math.min(...targets.map((t) => { const q = xy(t); return Math.abs(p.x - q.x) + Math.abs(p.y - q.y); }));
  };
  const current = distToNearest(cell);
  const dirPreference = ['down', 'right', 'up', 'left'];
  const candidates = [];
  for (const dir of dirPreference) {
    const { dx, dy } = DIRS[dir];
    const nx = x + dx, ny = y + dy;
    if (!inBounds(nx, ny)) continue;
    const dest = idx(nx, ny);
    if (board[dest] !== null) continue;
    const d = distToNearest(dest);
    if (d < current) candidates.push({ dest, d, dir });
  }
  if (candidates.length === 0) {
    const anyEmptyNeighbour = dirPreference.some((dir) => {
      const { dx, dy } = DIRS[dir];
      return inBounds(x + dx, y + dy) && board[idx(x + dx, y + dy)] === null;
    });
    return {
      error: anyEmptyNeighbour
        ? '这颗种子无法再靠近同色种子，换一颗试试'
        : '这颗种子四周都被堵住了，无法移动',
    };
  }
  candidates.sort((p, q) => p.d - q.d || dirPreference.indexOf(p.dir) - dirPreference.indexOf(q.dir));
  return { dest: candidates[0].dest, distance: candidates[0].d };
}

// ---------- legal moves ----------
export function legalMoves(state, side) {
  if (!state || state.phase !== 'play' || state.turn !== side) return [];
  const moves = [];
  const board = state.boards[side];
  state.hands[side].forEach((cardId, cardIndex) => {
    const def = CARD_DEFS[cardId];
    if (!def || def.cost > state.energy[side]) return;
    if (def.type === 'seed') {
      for (let cell = 0; cell < 16; cell++) {
        if (board[cell] === null) {
          moves.push({ type: 'card', cardIndex, cardId, target: { board: side, cell } });
        }
      }
    } else if (def.type === 'gravity') {
      for (const dir of Object.keys(DIRS)) {
        moves.push({ type: 'card', cardIndex, cardId, dir });
      }
    } else if (def.type === 'root') {
      for (let cell = 0; cell < 16; cell++) {
        const c = board[cell];
        if (c && c.type === 'seed' && !c.fixed) {
          moves.push({ type: 'card', cardIndex, cardId, target: { board: side, cell } });
        }
      }
    } else if (def.type === 'pollen') {
      for (let cell = 0; cell < 16; cell++) {
        const c = board[cell];
        if (c && c.type === 'seed' && pollenDestination(board, cell).dest !== undefined) {
          moves.push({
            type: 'card', cardIndex, cardId,
            target: { board: side, cell },
            dest: pollenDestination(board, cell).dest,
          });
        }
      }
    }
  });
  moves.push({ type: 'pass' });
  return moves;
}

// ---------- applying moves ----------
function fail(state, error) {
  return { ok: false, error, events: [], state };
}

function drawCard(state, side, events) {
  if (state.hands[side].length >= HAND_LIMIT) return null;
  if (state.decks[side].length === 0) {
    if (state.discards[side].length > 0) {
      state.decks[side] = shuffle(state.discards[side], () => stateRandom(state));
      state.discards[side] = [];
    } else {
      state.decks[side] = buildDeck(() => stateRandom(state));
    }
  }
  const cardId = state.decks[side].pop();
  state.hands[side].push(cardId);
  events.push({ kind: 'draw', side, board: side, cardId, handSize: state.hands[side].length });
  return cardId;
}

function startTurn(state, side, events) {
  state.energy[side] = 3;
  // Opening hands already hold 4 cards; each side draws from its second
  // turn onward, so neither side gets a first-turn card advantage.
  if ((state.turnCount[side] ?? 0) > 0) drawCard(state, side, events);
}

function finishGame(state, winner, events) {
  state.phase = 'over';
  state.winner = winner;
  events.push({ kind: 'win', side: winner === 'draw' ? null : winner, winner, score: { ...state.score } });
  events.push({ kind: 'gameover', winner, score: { ...state.score }, round: state.round });
}

export function applyMove(state, side, move) {
  if (!state || typeof state !== 'object') return fail(state, '对局状态无效');
  if (state.phase !== 'play') return fail(state, '游戏已经结束了');
  if (!SIDES.includes(side)) return fail(state, '无效的行动方');
  if (state.turn !== side) return fail(state, '还没轮到这一方行动');
  if (!move || (move.type !== 'card' && move.type !== 'pass')) return fail(state, '无效的行动');

  const s = cloneState(state); // never mutate the caller's state
  const events = [];
  const board = s.boards[side];

  if (move.type === 'pass') {
    events.push({ kind: 'pass', side, board: side });
  } else {
    // Resolve which hand card is being played (cardIndex and/or cardId).
    let cardIndex = move.cardIndex;
    if (cardIndex === undefined && move.cardId !== undefined) {
      cardIndex = s.hands[side].indexOf(move.cardId);
      if (cardIndex < 0) return fail(state, '手牌里没有这张牌');
    }
    if (!Number.isInteger(cardIndex) || cardIndex < 0 || cardIndex >= s.hands[side].length) {
      return fail(state, '请选择一张手牌');
    }
    const cardId = s.hands[side][cardIndex];
    if (move.cardId !== undefined && move.cardId !== cardId) {
      return fail(state, '所选卡牌与手牌不一致');
    }
    const def = CARD_DEFS[cardId];
    if (!def) return fail(state, '未知的卡牌');
    if (def.cost > s.energy[side]) {
      return fail(state, `能量不足：${def.name}需要 ${def.cost} 点能量，当前只有 ${s.energy[side]} 点`);
    }

    // Validate the target before changing anything.
    const target = move.target ?? {};
    const targetCell = target.cell;
    const cellValid = Number.isInteger(targetCell) && targetCell >= 0 && targetCell < 16;
    let pollenDest = null;
    if (def.type === 'seed') {
      if (target.board !== undefined && target.board !== side) return fail(state, '种子只能种在自己的花园里');
      if (!cellValid) return fail(state, '请选择自己花园里的一个空格');
      if (board[targetCell] !== null) {
        return fail(state, board[targetCell].type === 'flower' ? '这里已经开花了，不能再种种子' : '这里已经有种子了');
      }
    } else if (def.type === 'gravity') {
      if (!DIRS[move.dir]) return fail(state, '请选择一个重力方向');
    } else if (def.type === 'root') {
      if (target.board !== undefined && target.board !== side) return fail(state, '只能固定自己花园里的种子');
      if (!cellValid || !board[targetCell] || board[targetCell].type !== 'seed') {
        return fail(state, '请选择自己的一颗种子来生根');
      }
      if (board[targetCell].fixed) return fail(state, '这颗种子已经被固定了');
    } else if (def.type === 'pollen') {
      if (target.board !== undefined && target.board !== side) return fail(state, '只能牵引自己花园里的种子');
      if (!cellValid || !board[targetCell] || board[targetCell].type !== 'seed') {
        return fail(state, '请选择自己的一颗种子来牵引');
      }
      const result = pollenDestination(board, targetCell);
      if (result.dest === undefined) return fail(state, result.error);
      pollenDest = result.dest;
      const requestedDest = move.dest ?? move.to;
      if (requestedDest !== undefined) {
        const destCell = typeof requestedDest === 'object' ? requestedDest.cell : requestedDest;
        // A caller-chosen destination must be an adjacent empty cell that
        // still moves the seed closer to its nearest same-colour seed.
        const probe = board.map((c) => (c ? { ...c } : null));
        const from = xy(targetCell);
        const destOk = Number.isInteger(destCell) && destCell >= 0 && destCell < 16
          && probe[destCell] === null
          && Math.abs(xy(destCell).x - from.x) + Math.abs(xy(destCell).y - from.y) === 1;
        if (!destOk) return fail(state, '花粉只能把种子移动到相邻的空格');
        probe[destCell] = probe[targetCell]; probe[targetCell] = null;
        // Re-check closeness against the original nearest distance.
        const seed = board[targetCell];
        const nearest = (i, b) => Math.min(...b.map((c, j) => (
          j !== i && c && c.type === 'seed' && c.color === seed.color
            ? Math.abs(xy(i).x - xy(j).x) + Math.abs(xy(i).y - xy(j).y) : Infinity
        )));
        if (!(nearest(destCell, board) < nearest(targetCell, board))) {
          return fail(state, '这一步没有让种子更靠近同色种子');
        }
        pollenDest = destCell;
      }
    }

    // Pay and discard, then execute the card.
    s.hands[side].splice(cardIndex, 1);
    s.discards[side].push(cardId);
    s.energy[side] -= def.cost;
    events.push({ kind: 'card', side, board: side, cardId, cost: def.cost });

    if (def.type === 'seed') {
      const seed = { type: 'seed', color: def.color, id: s.nextId++, fixed: false };
      board[targetCell] = seed;
      events.push({
        kind: 'place', side, board: side, cell: targetCell,
        color: def.color, id: seed.id, cardId,
      });
    } else if (def.type === 'gravity') {
      const previousDir = s.gravity;
      s.gravity = move.dir;
      events.push({ kind: 'gravity', side, board: side, dir: move.dir, previousDir });
      for (const b of SIDES) {
        for (const m of slideBoard(s.boards[b], move.dir, b)) {
          events.push({ kind: 'slide', ...m });
        }
      }
      // Fixed seeds have survived this gravity: release them now.
      for (const b of SIDES) {
        s.boards[b].forEach((c, cell) => {
          if (c && c.type === 'seed' && c.fixed) {
            c.fixed = false;
            events.push({ kind: 'unfix', side: b, board: b, cell, color: c.color, id: c.id });
          }
        });
      }
    } else if (def.type === 'root') {
      board[targetCell].fixed = true;
      events.push({
        kind: 'root', side, board: side, cell: targetCell,
        color: board[targetCell].color, id: board[targetCell].id,
      });
    } else if (def.type === 'pollen') {
      const seed = board[targetCell];
      board[pollenDest] = seed;
      board[targetCell] = null;
      events.push({
        kind: 'pollen', side, board: side, from: targetCell, to: pollenDest,
        cell: pollenDest, color: seed.color, id: seed.id,
      });
    }
  }

  // Fusion resolution after every action. If someone reaches 12 during the
  // chain, the chain still finishes settling, then the game ends at once.
  const resolution = resolveFusions(s, side, events);
  s.turnCount[side] = (s.turnCount[side] ?? 0) + 1;

  const reachedWin = resolution.firstToWinScore
    ?? (s.score.player >= WIN_SCORE || s.score.ai >= WIN_SCORE
      ? (s.score.player >= s.score.ai ? 'player' : 'ai')
      : null);
  if (reachedWin) {
    finishGame(s, reachedWin, events);
    s.lastEvents = events;
    return { ok: true, error: null, events, state: s };
  }

  if (side === 'player') {
    s.turn = 'ai';
    startTurn(s, 'ai', events);
  } else if (s.round > MAX_ROUND) {
    // Overtime round finished.
    finishGame(s, s.score.player === s.score.ai ? 'draw'
      : (s.score.player > s.score.ai ? 'player' : 'ai'), events);
    s.lastEvents = events;
    return { ok: true, error: null, events, state: s };
  } else if (s.round === MAX_ROUND) {
    if (s.score.player !== s.score.ai) {
      finishGame(s, s.score.player > s.score.ai ? 'player' : 'ai', events);
      s.lastEvents = events;
      return { ok: true, error: null, events, state: s };
    }
    s.overtime = true;
    s.round = MAX_ROUND + 1;
    s.turn = 'player';
    events.push({ kind: 'overtime', side: 'player', round: s.round });
    startTurn(s, 'player', events);
  } else {
    s.round += 1;
    s.turn = 'player';
    startTurn(s, 'player', events);
  }

  events.push({ kind: 'turn', side: s.turn, board: s.turn, round: s.round });
  s.lastEvents = events;
  return { ok: true, error: null, events, state: s };
}

// ---------- gravity preview (for UI trajectory ghosts) ----------
// Simulates a gravity card in `dir` on a clone: `moves` are the initial
// slide trajectories; fusionsPreview is the number of fusions that would
// follow (fusionScore their total points, scoreBySide the split).
export function previewGravity(state, dir) {
  if (!DIRS[dir]) {
    return {
      dir, moves: [], fusionsPreview: 0, fusionCount: 0, fusionScore: 0,
      scoreBySide: { player: 0, ai: 0 }, fusions: [], resonance: false,
      error: '请选择一个重力方向',
    };
  }
  const s = cloneState(state);
  const before = { ...s.score };
  const moves = [];
  for (const b of SIDES) moves.push(...slideBoard(s.boards[b], dir, b));
  for (const b of SIDES) {
    s.boards[b].forEach((c) => { if (c && c.type === 'seed') c.fixed = false; });
  }
  s.gravity = dir;
  const events = [];
  const resolution = resolveFusions(s, state.turn, events);
  return {
    dir,
    moves,
    fusionsPreview: resolution.count,
    fusionCount: resolution.count,
    fusionScore: resolution.points,
    scoreBySide: {
      player: s.score.player - before.player,
      ai: s.score.ai - before.ai,
    },
    fusions: resolution.fusions,
    resonance: resolution.count >= 3,
    slideMovesAfterFusion: events.filter((e) => e.kind === 'slide'),
    events,
    boards: s.boards,
    score: { ...s.score },
    error: null,
  };
}

// ---------- AI ----------
// All difficulties enumerate legalMoves and simulate with the real
// applyMove, so the AI plays by exactly the same rules/energy/hand.
// easy: immediate score only + large randomness.
// normal: full 1-ply evaluation, weighted-random pick among the top 3.
// hard: 1-ply shortlist, then simulates the opponent's best reply (2-ply).

const CARD_VALUE = { sun: 3, moon: 3, star: 4, gravity: 6, root: 2, pollen: 5 };

function boardPotential(board) {
  let potential = 0;
  const seeds = [];
  board.forEach((c, i) => { if (c && c.type === 'seed') seeds.push({ ...xy(i), color: c.color, i }); });
  for (let a = 0; a < seeds.length; a++) {
    for (let b = a + 1; b < seeds.length; b++) {
      const p = seeds[a], q = seeds[b];
      if (p.color !== q.color) continue;
      const dx = Math.abs(p.x - q.x), dy = Math.abs(p.y - q.y);
      if ((dx === 2 && dy === 0) || (dx === 0 && dy === 2)) {
        const middle = idx((p.x + q.x) / 2, (p.y + q.y) / 2);
        potential += board[middle] === null ? 11 : 4; // one slide/pollen from fusing
      } else if (dx === 1 && dy === 1) potential += 6; // diagonal: a slide can align
      else if (dx + dy === 2) potential += 4;
      else if (dx + dy === 3) potential += 1.5;
    }
  }
  return potential;
}

function evaluateState(state, side) {
  const opp = other(side);
  if (state.phase === 'over') {
    if (state.winner === side) return 10000 + (state.score[side] - state.score[opp]) * 50;
    if (state.winner === opp) return -10000 + (state.score[side] - state.score[opp]) * 50;
    return (state.score[side] - state.score[opp]) * 50; // draw
  }
  const stats = (b) => {
    let flowers = 0, seeds = 0, fixed = 0, empty = 0;
    for (const c of state.boards[b]) {
      if (!c) empty++;
      else if (c.type === 'flower') flowers++;
      else { seeds++; if (c.fixed) fixed++; }
    }
    return { flowers, seeds, fixed, empty };
  };
  const mine = stats(side), theirs = stats(opp);
  const handValue = state.hands[side].reduce((sum, c) => sum + (CARD_VALUE[c] ?? 0), 0);
  return (state.score[side] - state.score[opp]) * 100
    + (mine.flowers - theirs.flowers) * 16
    + boardPotential(state.boards[side]) - boardPotential(state.boards[opp]) * 1.05
    + (mine.seeds - theirs.seeds) * 3
    + mine.fixed * 2
    + Math.min(mine.empty, 6) * 0.4
    + handValue * 0.7;
}

function moveSignature(move) {
  if (move.type === 'pass') return 'pass';
  return [move.cardId, move.dir ?? '', move.target?.board ?? '', move.target?.cell ?? ''].join('|');
}

function dedupeMoves(moves) {
  const seen = new Set();
  return moves.filter((m) => {
    const sig = moveSignature(m);
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

// Simulate every distinct legal move once; returns scored candidates.
function scoreCandidates(state, side) {
  const before = { ...state.score };
  const candidates = [];
  for (const move of dedupeMoves(legalMoves(state, side))) {
    const result = applyMove(state, side, move);
    if (!result.ok) continue;
    const opp = other(side);
    const myGain = result.state.score[side] - before[side];
    const oppGain = result.state.score[opp] - before[opp];
    const fusions = result.events.filter((e) => e.kind === 'fusion').length;
    const resonance = result.events.some((e) => e.kind === 'resonance');
    const value = evaluateState(result.state, side)
      + myGain * 22 - oppGain * 34 // extra aversion to feeding the opponent
      + fusions * 4 + (resonance ? 18 : 0)
      - (move.type === 'pass' ? 6 : 0);
    candidates.push({ move, state: result.state, events: result.events, value, myGain, oppGain, fusions });
  }
  return candidates;
}

export function chooseAiMove(state, side, difficulty = 'normal', rng) {
  if (!state || state.phase !== 'play' || state.turn !== side) return null;
  const diff = ['easy', 'normal', 'hard'].includes(difficulty)
    ? difficulty
    : (['easy', 'normal', 'hard'].includes(state.difficulty) ? state.difficulty : 'normal');
  const rand = typeof rng === 'function'
    ? rng
    : mulberry32(hashSeed(state.seed) ^ (state.rngState ?? 0) ^ (state.round * 2654435761));

  const candidates = scoreCandidates(state, side);
  if (candidates.length === 0) return { type: 'pass' };
  if (candidates.length === 1) return candidates[0].move;

  if (diff === 'easy') {
    // Only immediate score matters, plus a lot of noise: often suboptimal.
    let best = null, bestValue = -Infinity;
    for (const c of candidates) {
      const v = c.myGain * 100 - c.oppGain * 70 + c.fusions * 8 + rand() * 115
        - (c.move.type === 'pass' ? 25 : 0);
      if (v > bestValue) { bestValue = v; best = c; }
    }
    return best.move;
  }

  const ranked = [...candidates].sort((a, b) => b.value - a.value);

  if (diff === 'normal') {
    const top = ranked.slice(0, 3);
    const weights = top.map((c) => Math.exp((c.value - top[0].value) / 30));
    let roll = rand() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < top.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return top[i].move;
    }
    return top[0].move;
  }

  // hard: shortlist by 1-ply value, then assume the opponent replies with
  // their own best move and judge the position after that reply.
  const startedAt = Date.now();
  const opp = other(side);
  let best = ranked[0], bestValue = -Infinity;
  for (const candidate of ranked.slice(0, 10)) {
    let value;
    if (candidate.state.phase === 'over') {
      value = candidate.value;
    } else {
      const replies = scoreCandidates(candidate.state, opp);
      if (replies.length === 0) {
        value = candidate.value;
      } else {
        const oppBest = replies.reduce((a, b) => (b.value > a.value ? b : a));
        value = evaluateState(oppBest.state, side)
          + candidate.myGain * 22 - candidate.oppGain * 34
          - oppBest.myGain * 20 + oppBest.oppGain * 12;
      }
    }
    value += candidate.value * 0.15 + rand() * 1.5; // tiny tie-break noise
    if (value > bestValue) { bestValue = value; best = candidate; }
    if (Date.now() - startedAt > 150) break; // stay well under the 200ms budget
  }
  return best.move;
}

// ---------- full-game simulation (balance testing) ----------
export function simulateGame(seed, diffPlayer = 'normal', diffAi = 'normal') {
  let state = createGame(seed, diffAi);
  const rand = mulberry32(hashSeed(seed) ^ 0x9e3779b9);
  let fusions = 0, resonances = 0, moves = 0;
  const moveHistory = [];
  while (state.phase === 'play' && moves < 60) {
    const side = state.turn;
    const difficulty = side === 'player' ? diffPlayer : diffAi;
    const move = chooseAiMove(state, side, difficulty, rand) ?? { type: 'pass' };
    let result = applyMove(state, side, move);
    if (!result.ok) result = applyMove(state, side, { type: 'pass' });
    fusions += result.events.filter((e) => e.kind === 'fusion').length;
    resonances += result.events.filter((e) => e.kind === 'resonance').length;
    moveHistory.push({ side, move, round: state.round });
    state = result.state;
    moves += 1;
  }
  return {
    winner: state.winner ?? 'draw',
    score: { ...state.score },
    scorePlayer: state.score.player,
    scoreAi: state.score.ai,
    rounds: state.round,
    overtime: state.overtime,
    fusions,
    resonances,
    moves,
    moveHistory,
  };
}
