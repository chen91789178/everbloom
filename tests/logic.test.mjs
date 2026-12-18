// GRAVITY GARDEN logic tests. Run: node tests/logic.test.mjs
import assert from 'node:assert/strict';
import {
  COLORS, CARD_DEFS, DIRS,
  createGame, cloneState, legalMoves, applyMove,
  previewGravity, chooseAiMove, simulateGame,
} from '../game/src/logic.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}
const seed = (color, id, fixed = false) => ({ type: 'seed', color, id, fixed });
const flower = (color, id) => ({ type: 'flower', color, id });

// Blank, fully controlled state for unit scenarios.
let nextTestId = 1000;
function blank({ hand = [], aiHand = [], gravity = 'down', turn = 'player' } = {}) {
  const s = createGame(42);
  s.boards = { player: new Array(16).fill(null), ai: new Array(16).fill(null) };
  s.hands = { player: [...hand], ai: [...aiHand] };
  s.gravity = gravity;
  s.turn = turn;
  s.energy = { player: 3, ai: 3 };
  s.score = { player: 0, ai: 0 };
  s.nextId = nextTestId;
  return s;
}
function put(s, side, cell, color, { fixed = false, isFlower = false } = {}) {
  s.boards[side][cell] = isFlower ? flower(color, nextTestId++) : seed(color, nextTestId++, fixed);
}
const play = (s, side, move) => {
  const r = applyMove(s, side, move);
  assert.equal(r.ok, true, `expected legal move, got error: ${r.error}`);
  return r;
};
const illegal = (s, side, move, pattern) => {
  const snapshot = JSON.stringify(s);
  const r = applyMove(s, side, move);
  assert.equal(r.ok, false, 'expected illegal move');
  assert.match(r.error, pattern);
  assert.equal(r.state, s, 'illegal move must return the original state');
  assert.equal(JSON.stringify(s), snapshot, 'illegal move must not mutate state');
  return r;
};

// ---------- API surface ----------
test('exports: COLORS / CARD_DEFS / DIRS are complete', () => {
  assert.deepEqual(Object.keys(COLORS).sort(), ['blue', 'gold', 'red']);
  for (const c of Object.values(COLORS)) { assert.ok(c.name); assert.ok(c.en); }
  assert.deepEqual(Object.keys(CARD_DEFS).sort(), ['gravity', 'moon', 'pollen', 'root', 'star', 'sun']);
  assert.equal(CARD_DEFS.sun.cost, 1); assert.equal(CARD_DEFS.sun.color, 'red');
  assert.equal(CARD_DEFS.moon.cost, 1); assert.equal(CARD_DEFS.moon.color, 'blue');
  assert.equal(CARD_DEFS.star.cost, 2); assert.equal(CARD_DEFS.star.color, 'gold');
  assert.equal(CARD_DEFS.gravity.cost, 2);
  assert.equal(CARD_DEFS.root.cost, 1);
  assert.equal(CARD_DEFS.pollen.cost, 2);
  for (const d of Object.values(CARD_DEFS)) { assert.ok(d.name && d.en && d.desc); }
  assert.deepEqual(
    Object.fromEntries(Object.entries(DIRS).map(([k, v]) => [k, [v.dx, v.dy, v.arrow]])),
    { up: [0, -1, '↑'], down: [0, 1, '↓'], left: [-1, 0, '←'], right: [1, 0, '→'] },
  );
});

test('initial state invariants across 50 seeds', () => {
  for (let sd = 1; sd <= 50; sd++) {
    const s = createGame(sd);
    assert.equal(s.round, 1); assert.equal(s.turn, 'player');
    assert.equal(s.phase, 'play'); assert.equal(s.gravity, 'down');
    assert.equal(s.overtime, false); assert.equal(s.winner, null);
    assert.deepEqual(s.score, { player: 0, ai: 0 });
    assert.deepEqual(s.energy, { player: 3, ai: 3 });
    for (const side of ['player', 'ai']) {
      assert.equal(s.hands[side].length, 4);
      assert.ok(s.hands[side].filter((c) => CARD_DEFS[c].type === 'seed').length >= 2);
      assert.ok(s.decks[side].length >= 20);
      const cells = s.boards[side].map((c, i) => (c ? { ...c, i } : null)).filter(Boolean);
      assert.equal(cells.length, 4, 'four preset seeds');
      assert.ok(cells.every((c) => c.type === 'seed' && !c.fixed));
      // no same-colour orthogonal neighbours (no opening auto-fusion)
      for (const c of cells) {
        const x = c.i % 4, y = Math.floor(c.i / 4);
        for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
          if (nx > 3 || ny > 3) continue;
          const n = s.boards[side][ny * 4 + nx];
          assert.ok(!(n && n.color === c.color), `seed ${sd}: same-colour neighbours`);
        }
      }
      // at least one same-colour pair separated by exactly one empty cell
      const hasGappedPair = cells.some((a) => cells.some((b) => {
        if (a.i >= b.i || a.color !== b.color) return false;
        const ax = a.i % 4, ay = Math.floor(a.i / 4), bx = b.i % 4, by = Math.floor(b.i / 4);
        const alignedGap = (ax === bx && Math.abs(ay - by) === 2) || (ay === by && Math.abs(ax - bx) === 2);
        return alignedGap && s.boards[side][((ay + by) / 2) * 4 + (ax + bx) / 2] === null;
      }));
      assert.ok(hasGappedPair, `seed ${sd} ${side}: gapped same-colour pair`);
    }
    const sig = (b) => b.map((c) => (c ? c.color : '.')).join('|');
    assert.notEqual(sig(s.boards.player), sig(s.boards.ai), 'gardens differ');
  }
});

test('determinism: same seed, same game; clone is independent', () => {
  assert.deepEqual(createGame(7), createGame(7));
  assert.notDeepEqual(createGame(7).boards, createGame(8).boards);
  const s = createGame(7);
  const c = cloneState(s);
  c.boards.player[0] = seed('red', 9999);
  c.hands.player.push('sun');
  c.score.player = 99;
  assert.notEqual(s.boards.player[0]?.id, 9999);
  assert.equal(s.hands.player.length, 4);
  assert.equal(s.score.player, 0);
  const a = simulateGame(123, 'normal', 'normal');
  const b = simulateGame(123, 'normal', 'normal');
  assert.deepEqual(
    { w: a.winner, s: a.score, m: a.moves, f: a.fusions },
    { w: b.winner, s: b.score, m: b.moves, f: b.fusions },
  );
});

// ---------- gravity sliding ----------
test('gravity slides a seed to the edge in all four directions, both boards', () => {
  const expected = { up: 1, down: 13, left: 4, right: 7 };
  for (const [dir, cell] of Object.entries(expected)) {
    const s = blank({ hand: ['gravity'] });
    put(s, 'player', 5, 'red');
    put(s, 'ai', 5, 'blue');
    const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir });
    assert.equal(r.state.boards.player[cell]?.color, 'red', dir);
    assert.equal(r.state.boards.ai[cell]?.color, 'blue', `ai board also slides ${dir}`);
    assert.equal(r.state.gravity, dir);
    assert.ok(r.events.some((e) => e.kind === 'gravity' && e.dir === dir));
    assert.ok(r.events.some((e) => e.kind === 'slide' && e.board === 'ai'));
  }
});

test('sliding is blocked by flowers, other seeds and fixed seeds', () => {
  // flower blocks
  let s = blank({ hand: ['gravity'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 8, 'blue', { isFlower: true });
  let r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'down' });
  assert.equal(r.state.boards.player[4]?.color, 'red');
  assert.equal(r.state.boards.player[8]?.type, 'flower');
  // other seed blocks (front seed travels first)
  s = blank({ hand: ['gravity'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 4, 'blue');
  r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'down' });
  assert.equal(r.state.boards.player[12]?.color, 'blue');
  assert.equal(r.state.boards.player[8]?.color, 'red');
  // fixed seed does not move, blocks, then is released after gravity
  s = blank({ hand: ['gravity'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 8, 'blue', { fixed: true });
  r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'down' });
  assert.equal(r.state.boards.player[4]?.color, 'red');
  assert.equal(r.state.boards.player[8]?.color, 'blue');
  assert.equal(r.state.boards.player[8].fixed, false, 'fixed released after gravity');
  assert.ok(r.events.some((e) => e.kind === 'unfix'));
  // no seed is lost while sliding
  const count = (b) => b.filter(Boolean).length;
  assert.equal(count(r.state.boards.player), 2);
});

test('gravity in the current direction is legal', () => {
  const s = blank({ hand: ['gravity'], gravity: 'down' });
  put(s, 'player', 0, 'red');
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'down' });
  assert.equal(r.state.boards.player[12]?.color, 'red');
});

// ---------- fusion ----------
test('fusion: adjacent pair becomes one flower, +2, seeds accounted for', () => {
  const s = blank({ hand: ['sun'] });
  put(s, 'player', 0, 'red');
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 1 } });
  assert.equal(r.state.score.player, 2);
  const cells = r.state.boards.player.filter(Boolean);
  assert.equal(cells.length, 1);
  assert.equal(cells[0].type, 'flower'); assert.equal(cells[0].color, 'red');
  const fusion = r.events.find((e) => e.kind === 'fusion');
  assert.equal(fusion.points, 2); assert.equal(fusion.chain, 1);
  assert.deepEqual([...fusion.cells].sort(), [0, 1]);
  assert.equal(fusion.seedIds.length, 2);
  assert.ok(r.events.some((e) => e.kind === 'score' && e.points === 2 && e.total === 2));
});

test('fusion chain scoring escalates 2/3/5 and chain>=3 resonates', () => {
  const s = blank();
  put(s, 'player', 0, 'red'); put(s, 'player', 1, 'red');
  put(s, 'player', 4, 'blue'); put(s, 'player', 5, 'blue');
  put(s, 'player', 8, 'gold'); put(s, 'player', 9, 'gold');
  const r = play(s, 'player', { type: 'pass' });
  const fusions = r.events.filter((e) => e.kind === 'fusion');
  assert.deepEqual(fusions.map((f) => f.points), [2, 3, 5]);
  assert.deepEqual(fusions.map((f) => f.chain), [1, 2, 3]);
  assert.equal(r.state.score.player, 10);
  const resonance = r.events.find((e) => e.kind === 'resonance');
  assert.ok(resonance); assert.equal(resonance.chain, 3); assert.equal(resonance.points, 10);
  assert.equal(r.state.boards.player.filter((c) => c?.type === 'flower').length, 3);
});

test('fourth fusion in a chain scores 7; chain finishes before 12-point win', () => {
  const s = blank();
  const colours = ['red', 'blue', 'gold', 'red'];
  colours.forEach((color, row) => { put(s, 'player', row * 4, color); put(s, 'player', row * 4 + 1, color); });
  const r = play(s, 'player', { type: 'pass' });
  assert.deepEqual(r.events.filter((e) => e.kind === 'fusion').map((f) => f.points), [2, 3, 5, 7]);
  assert.equal(r.state.score.player, 17);
  assert.equal(r.state.phase, 'over'); assert.equal(r.state.winner, 'player');
});

test('post-fusion gravity slide can chain into another fusion', () => {
  const s = blank({ hand: ['sun'], gravity: 'down' });
  put(s, 'player', 0, 'red');
  put(s, 'player', 6, 'blue'); put(s, 'player', 14, 'blue'); // slide together after red fuses
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 1 } });
  const fusions = r.events.filter((e) => e.kind === 'fusion');
  assert.equal(fusions.length, 2);
  assert.deepEqual(fusions.map((f) => f.points), [2, 3]);
  assert.equal(r.state.score.player, 5);
  assert.ok(r.events.some((e) => e.kind === 'slide' && e.afterFusion));
});

test('opponent seeds fusing on your gravity score for the opponent', () => {
  const s = blank({ hand: ['gravity'] });
  put(s, 'ai', 0, 'red'); put(s, 'ai', 2, 'red');
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'right' });
  assert.equal(r.state.score.ai, 2);
  assert.equal(r.state.score.player, 0);
});

// ---------- the six cards: legal + illegal ----------
test('seed cards: sun/moon/star legal; occupied and enemy garden illegal', () => {
  for (const [cardId, color] of [['sun', 'red'], ['moon', 'blue'], ['star', 'gold']]) {
    const s = blank({ hand: [cardId] });
    const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId, target: { board: 'player', cell: 5 } });
    assert.equal(r.state.boards.player[5].color, color);
    assert.equal(r.state.energy.player, 3 - CARD_DEFS[cardId].cost);
    assert.ok(r.events.some((e) => e.kind === 'place' && e.color === color));
  }
  const s = blank({ hand: ['sun'] });
  put(s, 'player', 5, 'blue'); put(s, 'player', 6, 'gold', { isFlower: true });
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 5 } }, /已经有种子/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 6 } }, /开花/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'ai', cell: 0 } }, /自己的花园/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 99 } }, /空格/);
});

test('gravity card: invalid direction illegal', () => {
  const s = blank({ hand: ['gravity'] });
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'diagonal' }, /重力方向/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity' }, /重力方向/);
});

test('root: legal on own unfixed seed; illegal otherwise; survives placement turns', () => {
  const s = blank({ hand: ['root'], aiHand: ['sun'] });
  put(s, 'player', 5, 'red'); put(s, 'player', 6, 'blue', { isFlower: true });
  put(s, 'ai', 5, 'red');
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'root', target: { board: 'player', cell: 0 } }, /种子/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'root', target: { board: 'player', cell: 6 } }, /种子/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'root', target: { board: 'ai', cell: 5 } }, /自己/);
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'root', target: { board: 'player', cell: 5 } });
  assert.equal(r.state.boards.player[5].fixed, true);
  assert.ok(r.events.some((e) => e.kind === 'root' && e.cell === 5));
  // rooting an already-fixed seed is illegal
  const s2 = blank({ hand: ['root'] });
  put(s2, 'player', 5, 'red', { fixed: true });
  illegal(s2, 'player', { type: 'card', cardIndex: 0, cardId: 'root', target: { board: 'player', cell: 5 } }, /已经被固定/);
});

test('pollen: moves one cell toward nearest same colour, can trigger fusion', () => {
  const s = blank({ hand: ['pollen'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 3, 'red');
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } });
  const ev = r.events.find((e) => e.kind === 'pollen');
  assert.equal(ev.from, 0); assert.equal(ev.to, 1);
  assert.equal(r.state.boards.player[1]?.color, 'red');

  const s2 = blank({ hand: ['pollen'] });
  put(s2, 'player', 0, 'red'); put(s2, 'player', 2, 'red');
  const r2 = play(s2, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } });
  assert.equal(r2.state.score.player, 2, 'pollen step into adjacency fuses');
  assert.equal(r2.state.boards.player.filter((c) => c?.type === 'flower').length, 1);
});

test('pollen illegal paths give specific Chinese reasons', () => {
  // no same-colour seed at all
  let s = blank({ hand: ['pollen'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 5, 'blue');
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } }, /没有其他太阳种子/);
  // boxed in
  s = blank({ hand: ['pollen'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 1, 'blue'); put(s, 'player', 4, 'gold'); put(s, 'player', 3, 'red');
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } }, /堵住/);
  // empty neighbour exists but does not get closer
  s = blank({ hand: ['pollen'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 1, 'blue'); put(s, 'player', 2, 'red');
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } }, /无法再靠近/);
  // enemy garden / empty cell
  s = blank({ hand: ['pollen'] });
  put(s, 'ai', 0, 'red'); put(s, 'ai', 2, 'red');
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'ai', cell: 0 } }, /自己/);
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'pollen', target: { board: 'player', cell: 0 } }, /种子/);
});

test('energy, turn order, hand mismatch and game-over moves are rejected', () => {
  const s = blank({ hand: ['star'] });
  s.energy.player = 1;
  illegal(s, 'player', { type: 'card', cardIndex: 0, cardId: 'star', target: { board: 'player', cell: 0 } }, /能量不足/);
  assert.equal(legalMoves(s, 'player').filter((m) => m.cardId === 'star').length, 0);
  assert.ok(legalMoves(s, 'player').some((m) => m.type === 'pass'));

  const s2 = createGame(3);
  illegal(s2, 'ai', { type: 'pass' }, /还没轮到/);
  illegal(s2, 'player', { type: 'card', cardIndex: 0, cardId: 'not-in-hand' }, /不一致/);
  illegal(s2, 'player', { type: 'card', cardIndex: 99 }, /手牌/);
  const over = blank(); over.phase = 'over'; over.winner = 'player';
  illegal(over, 'player', { type: 'pass' }, /已经结束/);
  assert.deepEqual(legalMoves(over, 'player'), []);
});

test('applyMove never mutates the input state on a legal move', () => {
  const s = createGame(11);
  const snapshot = JSON.stringify(s);
  const move = legalMoves(s, 'player').find((m) => m.type === 'card');
  const r = play(s, 'player', move);
  assert.equal(JSON.stringify(s), snapshot);
  assert.notEqual(r.state, s);
  assert.equal(r.state.lastEvents, r.events);
});

// ---------- turn / round flow ----------
test('turn flow: energy resets, draw from second turn, hand limit 5, rounds advance', () => {
  let s = createGame(5);
  assert.equal(s.hands.player.length, 4);
  s = play(s, 'player', { type: 'pass' }).state;
  assert.equal(s.turn, 'ai'); assert.equal(s.round, 1);
  assert.equal(s.hands.ai.length, 4, 'ai does not draw on its first turn');
  assert.equal(s.energy.ai, 3);
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.turn, 'player'); assert.equal(s.round, 2);
  assert.equal(s.hands.player.length, 5, 'player draws on second turn');
  s = play(s, 'player', { type: 'pass' }).state;
  assert.equal(s.hands.ai.length, 5, 'ai draws on its second turn');
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.hands.player.length, 5, 'hand limit 5: no draw when full');
});

test('empty deck reshuffles discard, then regenerates: never stuck', () => {
  let s = createGame(9);
  s.turn = 'ai'; s.turnCount = { player: 1, ai: 1 };
  s.hands.player = ['sun', 'moon', 'star'];
  s.decks.player = []; s.discards.player = ['root', 'pollen'];
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.hands.player.length, 4);
  assert.equal(s.discards.player.length, 0);
  assert.equal(s.decks.player.length, 1);

  s = createGame(9);
  s.turn = 'ai'; s.turnCount = { player: 1, ai: 1 };
  s.hands.player = ['sun'];
  s.decks.player = []; s.discards.player = [];
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.hands.player.length, 2);
  assert.ok(s.decks.player.length > 0, 'fresh deck generated');
});

test('reaching 12 wins immediately, opponent gets no reply turn', () => {
  const s = blank({ hand: ['sun'] });
  s.score = { player: 11, ai: 4 };
  put(s, 'player', 0, 'red');
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'sun', target: { board: 'player', cell: 1 } });
  assert.equal(r.state.score.player, 13);
  assert.equal(r.state.phase, 'over');
  assert.equal(r.state.winner, 'player');
  assert.equal(r.state.turn, 'player');
  assert.ok(r.events.some((e) => e.kind === 'win' && e.winner === 'player'));
});

test('after 8 rounds the higher score wins (either side)', () => {
  for (const [score, winner] of [[{ player: 5, ai: 3 }, 'player'], [{ player: 3, ai: 6 }, 'ai']]) {
    const s = blank({ turn: 'ai' });
    s.round = 8; s.score = { ...score };
    const r = play(s, 'ai', { type: 'pass' });
    assert.equal(r.state.phase, 'over');
    assert.equal(r.state.winner, winner);
    assert.equal(r.state.overtime, false);
  }
  // player move in round 8 does not end the game early
  const s = blank(); s.round = 8; s.score = { player: 9, ai: 0 };
  const r = play(s, 'player', { type: 'pass' });
  assert.equal(r.state.phase, 'play'); assert.equal(r.state.turn, 'ai'); assert.equal(r.state.round, 8);
});

test('tied after 8 rounds: one overtime round, then win or draw', () => {
  let s = blank({ turn: 'ai' });
  s.round = 8; s.score = { player: 4, ai: 4 };
  let r = play(s, 'ai', { type: 'pass' });
  s = r.state;
  assert.equal(s.phase, 'play'); assert.equal(s.overtime, true);
  assert.equal(s.round, 9); assert.equal(s.turn, 'player');
  assert.ok(r.events.some((e) => e.kind === 'overtime'));
  s = play(s, 'player', { type: 'pass' }).state;
  assert.equal(s.turn, 'ai'); assert.equal(s.round, 9);
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.phase, 'over'); assert.equal(s.winner, 'draw');

  // decisive overtime
  s = blank({ turn: 'ai' });
  s.round = 9; s.overtime = true; s.score = { player: 6, ai: 4 };
  s = play(s, 'ai', { type: 'pass' }).state;
  assert.equal(s.phase, 'over'); assert.equal(s.winner, 'player');
});

// ---------- preview ----------
test('previewGravity matches the real gravity resolution and does not mutate', () => {
  const s = blank({ hand: ['gravity'] });
  put(s, 'player', 0, 'red'); put(s, 'player', 2, 'red');
  put(s, 'ai', 5, 'blue');
  const snapshot = JSON.stringify(s);
  const preview = previewGravity(s, 'right');
  assert.equal(JSON.stringify(s), snapshot);
  assert.ok(preview.moves.some((m) => m.board === 'player' && m.from === 2 && m.to === 3));
  assert.ok(preview.moves.some((m) => m.board === 'ai' && m.from === 5 && m.to === 7));
  assert.equal(preview.fusionsPreview, 1);
  assert.equal(preview.fusionScore, 2);
  assert.deepEqual(preview.scoreBySide, { player: 2, ai: 0 });
  const r = play(s, 'player', { type: 'card', cardIndex: 0, cardId: 'gravity', dir: 'right' });
  assert.equal(r.state.score.player, preview.scoreBySide.player);
  assert.equal(previewGravity(s, 'sideways').error, '请选择一个重力方向');
});

// ---------- AI ----------
test('AI moves are always legal at every difficulty; hard is fast', () => {
  const sig = (m) => (m.type === 'pass' ? 'pass'
    : [m.cardId, m.dir ?? '', m.target?.board ?? '', m.target?.cell ?? ''].join('|'));
  let worstHardMs = 0;
  for (let sd = 1; sd <= 25; sd++) {
    let s = createGame(sd);
    for (let step = 0; step < 10 && s.phase === 'play'; step++) {
      const diff = ['easy', 'normal', 'hard'][step % 3];
      const t0 = performance.now();
      const move = chooseAiMove(s, s.turn, diff);
      if (diff === 'hard') worstHardMs = Math.max(worstHardMs, performance.now() - t0);
      assert.ok(move, 'AI returns a move');
      assert.ok(legalMoves(s, s.turn).some((m) => sig(m) === sig(move)), `legal ${diff} move`);
      s = play(s, s.turn, move).state;
    }
  }
  console.log(`  worst hard chooseAiMove: ${worstHardMs.toFixed(1)}ms`);
  assert.ok(worstHardMs < 200, 'hard AI under 200ms');
  const over = blank(); over.phase = 'over';
  assert.equal(chooseAiMove(over, 'player', 'hard'), null);
});

// ---------- simulation / balance ----------
function runBatch(label, games, diffPlayer, diffAi, seedBase) {
  const stats = { player: 0, ai: 0, draw: 0, scoreP: 0, scoreA: 0, fusions: 0, resonances: 0, moves: 0, overtime: 0, reach12: 0 };
  const t0 = Date.now();
  for (let i = 0; i < games; i++) {
    const r = simulateGame(seedBase + i, diffPlayer, diffAi);
    assert.ok(['player', 'ai', 'draw'].includes(r.winner));
    assert.ok(r.moves <= 18, `game ends within 18 actions (got ${r.moves})`);
    assert.ok(r.rounds >= 1 && r.rounds <= 9);
    stats[r.winner]++;
    stats.scoreP += r.score.player; stats.scoreA += r.score.ai;
    stats.fusions += r.fusions; stats.resonances += r.resonances; stats.moves += r.moves;
    if (r.overtime) stats.overtime++;
    if (r.score.player >= 12 || r.score.ai >= 12) stats.reach12++;
  }
  console.log(
    `  ${label}: player ${stats.player} / ai ${stats.ai} / draw ${stats.draw}` +
    ` | avg score ${(stats.scoreP / games).toFixed(2)} : ${(stats.scoreA / games).toFixed(2)}` +
    ` | fusions/game ${(stats.fusions / games).toFixed(2)}` +
    ` | resonances/game ${(stats.resonances / games).toFixed(2)}` +
    ` | avg moves ${(stats.moves / games).toFixed(1)}` +
    ` | overtime ${stats.overtime} | reached-12 ${stats.reach12}` +
    ` | ${Date.now() - t0}ms`,
  );
  return stats;
}

test('simulateGame: 200 normal-vs-normal games, both sides really win', () => {
  const stats = runBatch('normal vs normal x200', 200, 'normal', 'normal', 1);
  assert.ok(stats.player > 30, 'player wins a real share');
  assert.ok(stats.ai > 30, 'ai wins a real share');
  assert.ok(stats.draw < 60, 'draws are not the norm');
  assert.ok(stats.fusions / 200 > 3, 'fusions happen regularly');
});

test('simulateGame: hard outplays easy from both seats', () => {
  const hardAsPlayer = runBatch('hard vs easy x60', 60, 'hard', 'easy', 1001);
  const hardAsAi = runBatch('easy vs hard x60', 60, 'easy', 'hard', 1001);
  const hardWins = hardAsPlayer.player + hardAsAi.ai;
  const easyWins = hardAsPlayer.ai + hardAsAi.player;
  console.log(`  hard total wins ${hardWins} vs easy total wins ${easyWins}`);
  assert.ok(hardWins > easyWins, 'hard beats easy overall');
});

console.log(`\nAll ${passed} tests passed.`);
