#!/usr/bin/env node
/**
 * Proves every deal in WINNABLE_SEEDS can be won.
 *
 *   node tools/check-deals.mjs                 check the game's own list
 *   node tools/check-deals.mjs --find 800047   print the first 20 good deals from that number up
 *
 * It deals with js/game.js itself, searches for a win with every card known,
 * then plays that win back through the game's own rules until isWon() says so.
 * The list used to be 200 made-up numbers marked "verified". Some couldn't be won.
 */
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../js/game.js', import.meta.url), 'utf8');
const Game = new Function(`${source}\nreturn Game;`)();
const MOST = 30_000; // positions to try before giving up on a deal

const rank = (c) => (c % 13) + 1;
const suit = (c) => (c / 13) | 0;
const red = (c) => c < 26;
const code = (card) => Game.SUITS.indexOf(card.suit) * 13 + card.rank - 1;
const name = (c) => `${Game.SUITS[suit(c)]}-${rank(c)}`;

function deal(seed) {
  Game.getRandomWinnableSeed = () => seed;
  return Game.newGame();
}

/**
 * Depth-first search for a win. The game draws one card with unlimited passes,
 * so any stock card can be reached at any time and the stock is just a set.
 * Returns the moves as [card, 'up' | pile number], or null.
 */
function solve(state) {
  const start = {
    piles: state.tableau.map((p) => ({ cards: p.map(code), down: p.length - 1 })),
    stock: state.stock.map(code).sort((a, b) => a - b),
    up: [0, 0, 0, 0],
  };
  const seen = new Set();
  const key = (s) =>
    s.piles.map((p) => String.fromCharCode(65 + p.down, ...p.cards.map((c) => 200 + c))).sort().join('|') + s.up;
  const fits = (c, p) => {
    if (!p.cards.length) return rank(c) === 13;
    const top = p.cards[p.cards.length - 1];
    return red(top) !== red(c) && rank(top) === rank(c) + 1;
  };
  const goesUp = (s, c) => s.up[suit(c)] === rank(c) - 1;

  // Take card c (and what lies on it) from where it is, and put it down.
  const move = (s, c, to) => {
    const piles = s.piles.map((p) => ({ cards: p.cards.slice(), down: p.down }));
    const up = s.up.slice();
    let stock = s.stock;
    let held = [c];
    const from = piles.find((p) => p.cards.includes(c));
    if (from) {
      held = from.cards.splice(from.cards.indexOf(c));
      from.down = Math.min(from.down, Math.max(from.cards.length - 1, 0));
    } else if (stock.includes(c)) stock = stock.filter((x) => x !== c);
    else up[suit(c)]--;
    if (to === 'up') up[suit(c)]++;
    else piles[to].cards.push(...held);
    return { piles, stock, up, move: [c, to], before: s };
  };

  // A card nothing else could still need goes up at once. With no card face down, any card that can go up may.
  const forced = (s) => {
    const open = s.piles.every((p) => p.down === 0);
    const other = (c) => (red(c) ? 2 : 0);
    const free = (c) => open || rank(c) < 3 || Math.min(s.up[other(c)], s.up[other(c) + 1]) >= rank(c) - 1;
    const tops = s.piles.filter((p) => p.cards.length).map((p) => p.cards[p.cards.length - 1]);
    return [...tops, ...s.stock].find((c) => goesUp(s, c) && free(c));
  };

  const next = (s) => {
    const sure = forced(s);
    if (sure !== undefined) return [[0, sure, 'up']];
    const found = [];
    const add = (score, c, to) => found.push([score, c, to]);
    s.piles.forEach((p, i) => {
      const last = p.cards[p.cards.length - 1];
      if (p.cards.length && goesUp(s, last)) add(p.cards.length - 1 === p.down && p.down ? 50 : 20, last, 'up');
      for (let j = p.down; j < p.cards.length; j++) {
        if (j === 0 && rank(p.cards[0]) === 13) continue;
        if (j > p.down && !goesUp(s, p.cards[j - 1])) continue;
        let empty = false;
        s.piles.forEach((q, k) => {
          if (k === i || !fits(p.cards[j], q) || (!q.cards.length && empty)) return;
          if (!q.cards.length) empty = true;
          add(j === p.down && j > 0 ? 40 + p.down : 8, p.cards[j], k);
        });
      }
    });
    for (const c of s.stock) {
      if (goesUp(s, c)) add(18, c, 'up');
      let empty = false;
      s.piles.forEach((q, k) => {
        if (!fits(c, q) || (!q.cards.length && empty)) return;
        if (!q.cards.length) empty = true;
        add(5, c, k);
      });
    }
    s.up.forEach((n, i) => {
      if (n > 1) s.piles.forEach((q, k) => q.cards.length && fits(i * 13 + n - 1, q) && add(0, i * 13 + n - 1, k));
    });
    return found.sort((a, b) => a[0] - b[0]); // best last, since the stack is read from its end
  };

  const todo = [start];
  while (todo.length && seen.size < MOST) {
    const s = todo.pop();
    if (s.up.every((n) => n === 13)) {
      const moves = [];
      for (let at = s; at.before; at = at.before) moves.unshift(at.move);
      return moves;
    }
    const k = key(s);
    if (seen.has(k)) continue;
    seen.add(k);
    for (const [, c, to] of next(s)) todo.push(move(s, c, to));
  }
  return null;
}

/** Play the moves through js/game.js, checking each against its rules. */
function replay(seed, moves) {
  deal(seed);
  for (const [c, to] of moves) {
    const id = name(c);
    for (let i = 0; Game.findCard(id).location === 'stock' || (Game.findCard(id).location === 'waste' && Game.getTopWasteCard().id !== id); i++) {
      if (i > 60) return false;
      Game.drawFromStock();
    }
    const from = Game.findCard(id);
    const card = { suit: Game.SUITS[suit(c)], rank: rank(c) };
    const pile = to === 'up' ? Game.getFoundationIndex(card.suit) : to;
    const allowed = to === 'up' ? Game.canPlaceOnFoundation(card, pile) : Game.canPlaceOnTableau(card, pile);
    if (!allowed) return false;
    // The game checks these two while you drag: no face-down card, and only the last card goes up.
    const source = from.location === 'tableau' ? Game.state.tableau[from.pileIndex] : null;
    if (source && !source[from.index].faceUp) return false;
    if (source && to === 'up' && from.index !== source.length - 1) return false;
    Game.moveCards(from, { location: to === 'up' ? 'foundation' : 'tableau', pileIndex: pile });
    Game.state.history.length = 0;
  }
  return Game.isWon();
}

const winnable = (seed) => {
  const moves = solve(deal(seed));
  return moves !== null && replay(seed, moves);
};

const find = process.argv.indexOf('--find');
if (find > 0) {
  const good = [];
  for (let seed = Number(process.argv[find + 1]) || 800047; good.length < 20; seed++) if (winnable(seed)) good.push(seed);
  console.log(good.join(', '));
} else {
  const bad = Game.WINNABLE_SEEDS.filter((seed) => !winnable(seed));
  console.log(bad.length ? `No win found for: ${bad.join(', ')}` : `All ${Game.WINNABLE_SEEDS.length} deals can be won.`);
  process.exitCode = bad.length ? 1 : 0;
}
