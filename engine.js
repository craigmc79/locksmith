// Locksmith rules (Ruleset v2). A port of the Swift package LocksmithRules, move for move.
(root => {
const R = { rolls: 3, tumbleFrom: 2, faceCap: 40, fourExtra: 10, FH: 25, LK: 50, SS: 30, LS: 40, UL: 30, loMax: 12, OL: 35, hiMin: 24,
  clean: 15, match: 25, esc: 30, escDB: 20, key: 40, keyMin: 20, dbKey: 20, tokens: 2, keyhole: 25, tokenPts: 10, tokenRolls: 2,
  ranks: [[490, 'Master Locksmith'], [380, 'Safecracker'], [300, 'Tumbler'], [0, 'Apprentice']] };
const POS = ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3'];
const LINES = { R1: [0, 1, 2], R2: [3, 4, 5], R3: [6, 7, 8], CA: [0, 3, 6], CB: [1, 4, 7], CC: [2, 5, 8] };
const AMBER = new Set(['SS', 'LS', 'UL', 'OL', 'LP']);
const KEYS = ['LK', '4K', 'LS'];
const sum = a => a.reduce((x, y) => x + y, 0);

// ---- Scores the dice qualify for: {cat, code, pts, t}
function options(dice, t = false) {
  const n = [0, 0, 0, 0, 0, 0, 0], out = [];
  dice.forEach(d => n[d]++);
  const total = sum(dice), most = Math.max(...n);
  let run = 0, best = 0;
  for (let f = 1; f <= 6; f++) { run = n[f] ? run + 1 : 0; best = Math.max(best, run); }
  const add = (cat, pts, code = cat) => out.push({ cat, code, pts: t ? Math.floor(pts / 2) : pts, t });
  for (let f = 1; f <= 6; f++) if (n[f]) add('face', Math.min(n[f] * f * 2, R.faceCap), f + 's');
  if (most >= 3) add('3K', total);
  if (most >= 4) add('4K', total + R.fourExtra);
  if (n.includes(3) && n.includes(2)) add('FH', R.FH);
  if (most === 5) add('LK', R.LK);
  if (best >= 4) add('SS', R.SS);
  if (best >= 5) add('LS', R.LS);
  if (total <= R.loMax) add('UL', R.UL);
  if (total >= R.hiMin) add('OL', R.OL);
  add('LP', total);
  return out;
}

// ---- Highest bonus for three filled cells: {name, pts} or null. A cell is an option, {cat:'DB'} or {cat:'X'}.
function bonus(cells) {
  if (cells.some(c => c.cat === 'X')) return null;
  const s = cells.filter(c => c.cat !== 'DB'), db = s.length < 3, p = s.map(c => c.pts), won = [];
  if (!s.some(c => c.t)) won.push({ name: 'Clean Line', pts: R.clean });
  if (new Set(s.map(c => AMBER.has(c.cat))).size === 1) won.push({ name: 'Vault Match', pts: R.match });
  const pairs = p.slice(1).map((x, i) => x - p[i]);
  if (pairs.every(x => x > 0) || pairs.every(x => x < 0)) won.push({ name: 'Escalation', pts: db ? R.escDB : R.esc });
  if (s.some(c => KEYS.includes(c.cat)) && Math.min(...p, ...(db ? [R.dbKey] : [])) >= R.keyMin) won.push({ name: 'Golden Key', pts: R.key });
  return won.sort((a, b) => b.pts - a.pts)[0] || null;
}

// ---- Seeded dice, identical to the Swift DiceSource
const M = (1n << 64n) - 1n;
function mix(v) {
  let z = (v + 0x9E3779B97F4A7C15n) & M;
  z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M;
  z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M;
  return z ^ (z >> 31n);
}
const seeded = (seed, stream) => [0, 1, 2, 3, 4].map(d => Number((mix(mix(BigInt(seed)) ^ mix(BigInt(stream) * 16n + BigInt(d))) * 6n) >> 64n) + 1);
const dailySeed = (y, m, d) => mix(BigInt(y * 10000 + m * 100 + d)).toString();

// ---- One solo game. `g` is plain JSON, so it can be saved as it is. Moves return false if they aren't allowed.
// phase: ready (between turns), rolling, over (overwriting a cell), full (board full), done
const newGame = (seed, fixed) => ({ v: 1, seed: String(seed), fixed: fixed || null, phase: 'ready', cells: Array(9).fill(null), turn: 1, rolls: 0,
  dice: [], tumbled: false, tokens: R.tokens, at: null, held: [], undo: null });
const used = g => new Set(g.cells.filter(Boolean).map(c => c.cat));
const values = (g, turn, roll) => g.fixed?.turns?.[turn - 1]?.[roll - 1] || seeded(g.seed, turn * 100 + roll);
// A token's rolls. fixed.over[token][roll] sets them in tests.
const tokenValues = (g, roll) => { const n = R.tokens - g.tokens; return g.fixed?.over?.[n - 1]?.[roll - 1] || seeded(g.seed, 1000000 + n + 10 * (roll - 1)); };
// The Keyhole: one extra turn once the board is full, if it has no Jam.
// g.hole is missing until it's tried, 'on' during the try, then the score placed there, or 'miss'.
const G = {
  canKey: g => g.phase === 'full' && !g.hole && !g.cells.some(c => c.cat === 'X'),
  tryKey(g) { if (!G.canKey(g)) return false; Object.assign(g, { hole: 'on', turn: 10, phase: 'ready' }); return G.roll(g); },
  /** Pass null to leave it empty, once the rolls are used and nothing fits. */
  canLeave: g => g.hole === 'on' && g.rolls === R.rolls && !G.choices(g).length,
  fill(g, code) {
    if (g.hole !== 'on') return false;
    const c = G.choices(g).find(o => o.code === code);
    if (!c && !(code === null && G.canLeave(g))) return false;
    Object.assign(g, { hole: c || 'miss', phase: 'full', turn: 9, dice: [], rolls: 0, tumbled: false, held: [], undo: null }); return true;
  },
  canHold: g => (g.phase === 'rolling' && g.rolls < R.rolls) || (g.phase === 'over' && g.rolls > 0 && g.rolls < R.tokenRolls),
  canRoll: g => g.phase === 'ready' || (G.canHold(g) && g.held.length < 5),
  roll(g) {
    if (!G.canRoll(g)) return false;
    const over = g.phase === 'over', nu = over ? tokenValues(g, ++g.rolls) : values(g, g.turn, ++g.rolls);
    g.dice = nu.map((x, i) => g.held.includes(i) ? g.dice[i] : x);
    if (!over) g.phase = 'rolling';
    g.undo = null; return true;
  },
  hold(g, i) {
    if (!G.canHold(g) || !(i in g.dice)) return false;
    g.held = g.held.includes(i) ? g.held.filter(x => x !== i) : [...g.held, i]; return true;
  },
  canTumble: g => g.phase === 'rolling' && g.rolls >= R.tumbleFrom && !g.tumbled,
  tumble(g, i, step) {
    if (!G.canTumble(g) || !(i in g.dice) || Math.abs(step) !== 1) return false;
    g.undo = [...g.dice]; g.dice[i] = (g.dice[i] - 1 + step + 6) % 6 + 1; g.tumbled = true; return true;
  },
  canUndoTumble: g => g.phase === 'rolling' && !!g.undo,
  undoTumble(g) { if (!G.canUndoTumble(g)) return false; g.dice = g.undo; g.undo = null; g.tumbled = false; return true; },
  /** Everything the player can choose now, highest first. */
  choices(g) {
    const u = used(g);
    if (g.phase === 'rolling') {
      const s = options(g.dice, g.tumbled).filter(o => !u.has(o.cat)), jam = !s.length;
      s.sort((a, b) => b.pts - a.pts || (a.code < b.code ? -1 : 1));
      if (g.hole === 'on') return s;
      if (!u.has('DB')) s.push({ cat: 'DB', code: 'DB', pts: 0, t: false });
      if (jam) s.push({ cat: 'X', code: 'X', pts: 0, t: false });
      return s;
    }
    if (g.phase === 'over') {
      const old = g.cells[g.at]; u.delete(old.cat);
      return options(g.dice).filter(o => !u.has(o.cat) && o.pts > old.pts).sort((a, b) => b.pts - a.pts);
    }
    return [];
  },
  place(g, code, at) {
    const c = g.phase === 'rolling' && !g.hole && G.choices(g).find(o => o.code === code);
    if (!c || !(at in g.cells) || g.cells[at]) return false;
    g.cells[at] = c; Object.assign(g, { dice: [], rolls: 0, tumbled: false, held: [], undo: null });
    if (g.cells.every(Boolean)) g.phase = 'full'; else { g.turn++; g.phase = 'ready'; }
    return true;
  },
  canOverwrite: (g, at) => !g.hole && (g.phase === 'ready' || g.phase === 'full') && g.tokens > 0 && !!g.cells[at] && g.cells[at].cat !== 'DB',
  spend(g, at) {
    if (!G.canOverwrite(g, at)) return false;
    g.tokens--; g.dice = tokenValues(g, 1);
    Object.assign(g, { rolls: 1, held: [], at, phase: 'over' }); return true;
  },
  /** Pass null to keep the old cell. */
  settle(g, code) {
    if (g.phase !== 'over') return false;
    if (code !== null) { const c = G.choices(g).find(o => o.code === code); if (!c) return false; g.cells[g.at] = c; }
    // Cells where a token was spent but the old score stayed.
    g.misses = (g.misses || []).filter(i => i !== g.at); if (code === null) g.misses.push(g.at);
    Object.assign(g, { dice: [], rolls: 0, held: [], at: null }); g.phase = g.cells.every(Boolean) ? 'full' : 'ready'; return true;
  },
  finish(g) { if (g.phase !== 'full') return false; g.phase = 'done'; return true; },
  score(g) {
    const cells = sum(g.cells.map(c => c?.pts || 0));
    const lines = sum(Object.values(LINES).map(l => l.every(i => g.cells[i]) ? bonus(l.map(i => g.cells[i]))?.pts || 0 : 0));
    const tokens = g.tokens * R.tokenPts;
    const hole = g.hole?.cat ? g.hole.pts + R.keyhole : 0;
    return { cells, lines, tokens, hole, total: cells + lines + tokens + hole };
  },
  rank: total => R.ranks.find(([min]) => total >= min)[1],
};

// ---- What the lamp beside a line shows. `cells` may include a preview.
let every;
/** Every score any five dice can make, with and without a Tumble, and the Deadbolt. */
function possible() {
  if (!every) {
    const m = new Map();
    for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) for (let c = b; c <= 6; c++) for (let d = c; d <= 6; d++) for (let e = d; e <= 6; e++)
      for (const t of [false, true]) options([a, b, c, d, e], t).forEach(o => m.set(o.cat + o.pts + o.t, o));
    every = [...m.values(), { cat: 'DB', pts: 0, t: false }];
  }
  return every;
}
function lamp(cells, line) {
  const three = LINES[line].map(i => cells[i]);
  if (three.some(c => c?.cat === 'X')) return { state: 'jam' };
  const gaps = three.filter(c => !c).length;
  if (!gaps) { const b = bonus(three); return b ? { state: 'won', ...b } : { state: 'none' }; }
  if (gaps > 1) return { state: 'off' };
  const u = used({ cells });
  const best = Math.max(0, ...possible().filter(o => !u.has(o.cat)).map(o => bonus(three.map(c => c || o))?.pts || 0));
  return best ? { state: 'one', pts: best } : { state: 'none' };
}
/** For a line with one empty cell: each bonus it can still win, best first, and what the last score must be.
 *  {name, pts, cats, min, max, not}: `cats` is null for any score. Then what the Deadbolt would win there, if it's unused. */
function needs(cells, line) {
  const at = LINES[line].findIndex(i => !cells[i]), three = LINES[line].map(i => cells[i]), u = used({ cells });
  const win = o => bonus(three.map(c => c || o)), left = possible().filter(o => o.cat !== 'DB' && !u.has(o.cat));
  const list = [];
  for (const o of left) { const b = win(o); if (b && !list.some(x => x.name === b.name)) list.push({ ...b, cats: null }); }
  const p = three.map(c => c && c.cat !== 'DB' ? c.pts : null), done = p.filter(x => x !== null), group = c => AMBER.has(c);
  for (const n of list) {
    if (n.name === 'Golden Key') { n.min = R.keyMin; if (!three.some(c => c && KEYS.includes(c.cat))) n.cats = KEYS; }
    if (n.name === 'Vault Match') n.group = group(three.find(c => c && c.cat !== 'DB').cat) ? 'amber' : 'blue';
    if (n.name === 'Clean Line') n.clean = true;
    if (n.name === 'Escalation') {
      const [a, b] = done;
      if (done.length === 1) n.not = a;
      else if (at === 1) { n.min = Math.min(a, b) + 1; n.max = Math.max(a, b) - 1; }
      else if ((at === 2) === (a < b)) n.min = (at === 2 ? b : a) + 1;
      else n.max = (at === 2 ? b : a) - 1;
    }
    // Say so when only one unused score could do it.
    const fit = new Set(left.filter(o => (!n.cats || n.cats.includes(o.cat)) && o.pts >= (n.min ?? 0) && o.pts <= (n.max ?? 99) && o.pts !== n.not
      && (!n.group || group(o.cat) === (n.group === 'amber')) && !(n.clean && o.t)).map(o => o.cat));
    if (n.cats) n.cats = n.cats.filter(c => fit.has(c)); else if (fit.size === 1) n.cats = [...fit];
  }
  return { list: list.sort((a, b) => b.pts - a.pts), db: u.has('DB') ? 0 : win({ cat: 'DB', pts: 0, t: false })?.pts || 0 };
}
// ---- Tips: when would a Tumble or a token be worth it?
// Roughly what each category tends to earn, so a tip doesn't waste a valuable one on a poor score.
const WORTH = { face: 25, '3K': 22, '4K': 20, FH: 19, LK: 12, SS: 25, LS: 21, UL: 17, OL: 25, LP: 22 };
const cost = cat => cat === 'DB' ? 6 : 0.6 * (WORTH[cat] || 0);
const through = at => Object.keys(LINES).filter(l => LINES[l].includes(at));
// A finished line counts in full. One with a single gap counts for half of what it could still earn.
const promise = (cells, lines) => sum(lines.map(l => { const s = lamp(cells, l); return s.state === 'won' ? s.pts : s.state === 'one' ? s.pts / 2 : 0; }));
function bestPlacement(g, choices) {
  let best = { value: -Infinity };
  g.cells.forEach((c, at) => {
    if (c) return;
    const lines = through(at), before = promise(g.cells, lines), cells = [...g.cells];
    for (const o of choices) {
      cells[at] = o;
      const value = o.pts - cost(o.cat) + promise(cells, lines) - before;
      if (value > best.value) best = { value, cat: o.cat, code: o.code, at };
    }
  });
  return best;
}
/** After the last roll: the category a Tumble could make, if that clearly beats every score on offer. */
function tumbleTip(g) {
  if (!G.canTumble(g) || g.rolls < R.rolls) return null;
  if (g.hole === 'on') {
    // Only the points matter here: there are no lines, and nothing left to save.
    const was = used(g), now = G.choices(g)[0], old = now ? now.pts + R.keyhole : 0; let top = null;
    g.dice.forEach((_, i) => [1, -1].forEach(step => {
      const d = [...g.dice]; d[i] = (d[i] - 1 + step + 6) % 6 + 1;
      options(d, true).forEach(o => { if (!was.has(o.cat) && o.pts > (top?.pts ?? -1)) top = o; });
    }));
    return top && top.pts + R.keyhole >= old + 4 ? { cat: top.cat, code: top.code, gain: top.pts + R.keyhole - old } : null;
  }
  const now = bestPlacement(g, G.choices(g)).value, u = used(g), after = new Map();
  g.dice.forEach((_, i) => [1, -1].forEach(step => {
    const d = [...g.dice]; d[i] = (d[i] - 1 + step + 6) % 6 + 1;
    options(d, true).filter(o => !u.has(o.cat)).forEach(o => after.set(o.code + o.pts, o));
  }));
  const best = bestPlacement(g, [...after.values()]);
  return best.value >= now + 4 ? { cat: best.cat, code: best.code, gain: best.value - now } : null;
}
// Every sorted set of 0 to 5 dice, what each becomes with one more die, and the sets you could hold from a full hand.
let hands;
function allHands() {
  const list = [''], id = { '': 0 };
  for (let i = 0; i < list.length; i++) if (list[i].length < 5) for (let f = 1; f <= 6; f++) {
    const h = [...list[i], f].sort().join('');
    if (!(h in id)) { id[h] = list.length; list.push(h); }
  }
  return list.map(h => h.length < 5
    ? { next: [1, 2, 3, 4, 5, 6].map(f => id[[...h, f].sort().join('')]) }
    : { all: options([...h].map(Number)), keep: [...new Set(Array.from({ length: 32 }, (_, m) => id[[...h].filter((_, i) => m >> i & 1).join('')]))] });
}
// Average result of rolling the missing dice, for every held set, given what each full hand is worth.
function average(worth) {
  const e = [...worth];
  for (let i = hands.length - 1; i >= 0; i--) if (hands[i].next) e[i] = sum(hands[i].next.map(j => e[j])) / 6;
  return e;
}
/** The cell where a token gains the most on average, counting its lines and the second roll. Null if keeping the 10 points is as good. */
function tokenTip(g) {
  if (!g.tokens || (g.phase !== 'ready' && g.phase !== 'full')) return null;
  hands ||= allHands();
  const full = g.phase === 'full', earned = (cells, ls) => sum(ls.map(l => LINES[l].every(i => cells[i]) ? bonus(LINES[l].map(i => cells[i]))?.pts || 0 : 0));
  let best = null;
  g.cells.forEach((old, at) => {
    if (!G.canOverwrite(g, at) || (!full && g.misses?.includes(at))) return;   // a cell that failed waits for the full board
    const u = used(g), lines = through(at), before = earned(g.cells, lines), cells = [...g.cells], seen = new Map(); u.delete(old.cat);
    const worth = o => {
      if (u.has(o.cat) || o.pts <= old.pts) return 0;
      const k = o.code + o.pts;
      if (!seen.has(k)) {
        cells[at] = o;
        // Mid-game, the new score uses up a category and frees the old one.
        seen.set(k, o.pts - old.pts + earned(cells, lines) - before + (full ? 0 : cost(old.cat) - cost(o.cat)));
      }
      return seen.get(k);
    };
    let e = average(hands.map(h => h.all ? Math.max(0, ...h.all.map(worth)) : 0));
    for (let r = 1; r < R.tokenRolls; r++) { const last = e; e = average(hands.map(h => h.keep ? Math.max(...h.keep.map(k => last[k])) : 0)); }
    if (!best || e[0] > best.gain) best = { at, gain: e[0] };
  });
  return best && best.gain >= R.tokenPts + (full ? 1 : 8) ? best : null;
}
// ---- Challenges. A finished board, its dice seed and a nickname, packed into a link. No server is involved.
// 'c1-', then in base 36: seed (13), tokens left (1), nine cells and the Keyhole (3 each), a check (4), then the nickname as UTF-8 hex.
// A cell is its place in CODES, plus CODES.length if tumbled (1), then its points (2). An empty Keyhole is 'z00'.
const CODES = ['1s', '2s', '3s', '4s', '5s', '6s', '3K', '4K', 'FH', 'LK', 'SS', 'LS', 'UL', 'OL', 'LP', 'DB', 'X'];
const NAME_MAX = 14;
const b36 = (n, w) => n.toString(36).padStart(w, '0');
/** Trims a nickname and drops invisible characters, including ones that reverse the text around them. */
const cleanName = s => [...String(s ?? '').replace(/[\p{Cc}\p{Cs}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('').trim();
// FNV-1a. It catches a link that was cut short or mistyped, not someone who sets out to cheat.
function check(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return b36(h % 36 ** 4, 4); }
const packCell = c => c?.cat ? b36(CODES.indexOf(c.code) + (c.t ? CODES.length : 0), 1) + b36(c.pts, 2) : 'z00';
function pack(g, name) {
  const body = b36(BigInt(g.seed), 13) + g.tokens + g.cells.map(packCell).join('') + packCell(g.hole);
  const hex = [...new TextEncoder().encode(cleanName(name))].map(x => x.toString(16).padStart(2, '0')).join('');
  return 'c1-' + body + check(body + hex) + hex;
}
function unpackCell(s) {
  const n = parseInt(s[0], 36), code = CODES[n % CODES.length], t = n >= CODES.length, pts = parseInt(s.slice(1), 36), face = /^\ds$/.test(code);
  const c = { cat: face ? 'face' : code, code, pts, t };
  if (n >= 2 * CODES.length) return null;
  if (code === 'X') return pts || t ? null : c;
  if (face) return [1, 2, 3, 4, 5].some(k => { const p = Math.min(k * parseInt(code) * 2, R.faceCap); return pts === (t ? Math.floor(p / 2) : p); }) ? c : null;
  return possible().some(o => o.cat === code && o.pts === pts && o.t === t) ? c : null;
}
/** The challenge in a link or message: {code, seed, name, tokens, cells, hole, score}. Null if there isn't a whole one. */
function unpack(text) {
  const m = /(?:^|[^0-9a-z])(c1-)([0-9a-z]{13})([0-2])([0-9a-z]{27})([0-9a-z]{3})([0-9a-z]{4})((?:[0-9a-f]{2})*)(?![0-9a-z])/i.exec(String(text)); if (!m) return null;
  const [, mark, sd, tk, cs, hs, ck, hex] = m.map(x => x.toLowerCase()), code = mark + sd + tk + cs + hs + ck + hex;
  if (check(sd + tk + cs + hs + hex) !== ck) return null;
  const seed = [...sd].reduce((a, c) => a * 36n + BigInt(parseInt(c, 36)), 0n), cells = cs.match(/.../g).map(unpackCell), hole = hs === 'z00' ? null : unpackCell(hs);
  if (seed > M || cells.includes(null) || (hs !== 'z00' && !hole)) return null;
  const all = [...cells, ...(hole ? [hole] : [])], cats = all.map(c => c.cat).filter(c => c !== 'X');
  if (new Set(cats).size !== cats.length || (hole && (['DB', 'X'].includes(hole.cat) || cells.some(c => c.cat === 'X')))) return null;
  let name; try { name = cleanName(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(hex.match(/../g) || [], x => parseInt(x, 16)))); } catch { return null; }
  const g = { seed: String(seed), tokens: +tk, cells, hole };
  return { code, name, ...g, score: G.score(g) };
}
// A result going back: 'r1-', the challenge, '-', then the board that answered it. Both as above, without their 'c1-'.
const packResult = (challenge, reply) => 'r1-' + challenge.slice(3) + '-' + reply.slice(3);
/** The result in a link or message: {them, you}, where `them` set the challenge and `you` played it. Null if there isn't a whole one. */
function unpackResult(text) {
  const m = /(?:^|[^0-9a-z])r1-([0-9a-z]+)-([0-9a-z]+)/i.exec(String(text)), them = m && unpack('c1-' + m[1]), you = m && unpack('c1-' + m[2]);
  return them && you && them.seed === you.seed ? { them, you } : null;
}
root.LK = { packResult, unpackResult, pack, unpack, cleanName, NAME_MAX, tumbleTip, tokenTip, bestPlacement, R, POS, LINES, AMBER, options, bonus, seeded, dailySeed, newGame, G, lamp, needs };
})(typeof globalThis !== 'undefined' ? globalThis : window);
