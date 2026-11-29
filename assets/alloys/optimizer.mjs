// An alloy is one batch. Solid stock stays integer throughout the search.
const MAX_BUDGET = 4608;
const UNREACHABLE = 32767;
const MODES = new Set(['exact', 'waste', 'max', 'economy', 'items']);

function sum(values) { return values.reduce((total, value) => total + value, 0); }
function validInt(value, low, high) { return Number.isSafeInteger(value) && value >= low && value <= high; }
function compare(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

export function matchesAlloy(recipe, mixture) {
  const parts = Object.entries(mixture).filter(([id, volume]) => id !== recipe.result && volume > 0);
  if (parts.length !== recipe.components.length) return false;
  const total = sum(parts.map(([, volume]) => volume));
  // For integer mB and these caps, the nearest out-of-range ratio is
  // farther from the edge than TFC's epsilon (1 / 2147483647).
  return recipe.components.every(({metal, min, max}) => {
    const volume = mixture[metal] || 0;
    return volume > 0 && volume * 10000 >= min * total && volume * 10000 <= max * total;
  });
}

export function identifyMixture(alloys, mixture) {
  const metals = Object.keys(mixture).filter(id => mixture[id] > 0);
  if (!metals.length) return {kind: 'empty'};
  if (metals.length === 1) return {kind: 'pure', result: metals[0]};
  const matches = alloys.filter(recipe => matchesAlloy(recipe, mixture));
  return matches.length ? {kind: 'alloy', matches} : {kind: 'unknown'};
}

function volumeTable(items, limit, slots, stack) {
  const width = slots ? slots + 1 : 1;
  const size = (limit + 1) * width;
  let costs = new Int16Array(size).fill(UNREACHABLE);
  costs[0] = 0;
  const layers = [];

  for (const item of items) {
    const available = Math.min(item.count, Math.floor(limit / item.volume), slots && !item.liquid ? slots * stack : Infinity);
    if (!available) continue;
    if (!slots || item.liquid) {
      // Binary splitting turns a bounded stock into 0/1 blocks.
      for (let left = available, block = 1; left > 0; block *= 2) {
        const quantity = Math.min(left, block);
        const delta = quantity * item.volume * width;
        const pieces = item.liquid ? 0 : quantity;
        left -= quantity;
        const taken = new Uint8Array(size);
        for (let from = size - 1; from >= delta; from--) {
          const cost = costs[from - delta] + pieces;
          if (cost < costs[from]) {
            costs[from] = cost;
            taken[from] = 1;
          }
        }
        layers.push({item, quantity, taken});
      }
      continue;
    }

    // A slot stores at most one item type. Process its whole count together
    // so several groups of the same item can share the final partial stack.
    const next = costs.slice();
    const taken = new Uint8Array(size);
    for (let from = 0; from < size; from++) {
      const cost = costs[from];
      const used = from % width;
      if (cost === UNREACHABLE || used === slots) continue;
      const max = Math.min(available, Math.floor((limit - Math.floor(from / width)) / item.volume), (slots - used) * stack);
      for (let quantity = 1; quantity <= max; quantity++) {
        const to = from + quantity * item.volume * width + Math.ceil(quantity / stack);
        if (cost + quantity < next[to]) {
          next[to] = cost + quantity;
          taken[to] = quantity;
        }
      }
    }
    costs = next;
    layers.push({item, taken});
  }

  const options = Array.from({length: limit + 1}, (_, volume) => {
    const out = [];
    let best = UNREACHABLE;
    for (let used = 0; used < width; used++) {
      const cost = costs[volume * width + used];
      if (cost < best) {
        out.push({volume, slots: used, cost});
        best = cost;
      }
    }
    return out;
  });
  const reachable = options.flat();

  function restore(option) {
    let at = option.volume * width + option.slots;
    const consumed = new Map();
    for (let i = layers.length - 1; i >= 0; i--) {
      const {item, quantity, taken} = layers[i];
      const count = quantity == null ? taken[at] : taken[at] * quantity;
      if (!count) continue;
      consumed.set(item.id, (consumed.get(item.id) || 0) + count);
      at -= count * item.volume * width + (slots && !item.liquid ? Math.ceil(count / stack) : 0);
    }
    return consumed;
  }
  return {options, reachable, restore};
}

function ranker(mode, target) {
  return (total, cost, expensive) => {
    const gap = total - target;
    const reach = gap < 0 ? 1 : 0;
    if (mode === 'max') return [-total, cost, expensive];
    if (mode === 'exact') return [Math.abs(gap), reach, cost, expensive];
    if (mode === 'waste') return [reach, Math.abs(gap), cost, expensive];
    if (mode === 'economy') return [reach, reach ? -total : 0, expensive, Math.abs(gap), cost];
    return [reach, reach ? -total : 0, cost, Math.abs(gap), expensive];
  };
}

function lowerBound(sorted, value) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const middle = (lo + hi) >>> 1;
    if (sorted[middle].volume < value) lo = middle + 1;
    else hi = middle;
  }
  return lo;
}

export function optimizeAlloy(recipe, equipment, request) {
  const {capacity, temperature} = equipment;
  const slots = equipment.stack ? equipment.slots : 0;
  const {existing = {}, stock = [], mode = 'exact', target = 1, expensive, resultTemperature, count = 3} = request;
  if (!validInt(capacity, 1, MAX_BUDGET) || !validInt(target, 1, 1_000_000) || !MODES.has(mode) ||
      !validInt(count, 1, 10) || !validInt(slots, 0, 4) ||
      Object.values(existing).some(volume => !validInt(volume, 0, 1_000_000)) ||
      stock.some(item => !validInt(item.count, 0, 1_000_000) || !validInt(item.volume, 1, 1_000_000))) {
    throw new RangeError('Некорректные объёмы или запасы');
  }

  const fixed = sum(Object.values(existing));
  const finished = existing[recipe.result] || 0;
  const availableMetals = new Set(recipe.components.map(part => part.metal));
  const foreign = Object.keys(existing).filter(metal => existing[metal] > 0 && metal !== recipe.result && !availableMetals.has(metal));
  const blocked = stock.filter(item => item.count > 0 && !item.liquid && slots &&
    (!item.vessel || item.temperature > temperature || fixed > 0)).map(item => item.id);
  const notes = [];
  if (fixed > capacity) return {solutions: [], reason: 'overflow', details: {fixed, capacity}};
  if (foreign.length) return {solutions: [], reason: 'foreign', details: {foreign}};
  if (slots && resultTemperature > temperature) return {solutions: [], reason: 'temperature', details: {temperature, resultTemperature}};
  if (slots && fixed && blocked.length) notes.push('liquid-vessel');
  if (blocked.length) notes.push('excluded');
  if (target > capacity && mode !== 'max') notes.push('target-over-capacity');

  const available = stock.filter(item => item.count > 0 && availableMetals.has(item.metal) && !blocked.includes(item.id));
  const missing = recipe.components.filter(({metal}) => !existing[metal] && !available.some(item => item.metal === metal));
  const compareRank = ranker(mode, target);
  const solutions = [];
  const makePlan = (parts, additions, items, usedSlots) => {
    const total = sum(Object.values(parts));
    const quantities = stock.filter(item => (additions.get(item.id) || 0) > 0)
      .map(item => ({id: item.id, count: additions.get(item.id), volume: additions.get(item.id) * item.volume,
        ...(item.liquid ? {liquid: true} : {})}));
    const leftover = stock.filter(item => item.count > 0 && !item.liquid).map(item => ({id: item.id, count: item.count - (additions.get(item.id) || 0)}));
    return {total, parts, additions: quantities, leftover, items, slots: usedSlots, gap: total - target};
  };
  const alreadyFinished = fixed > 0 && fixed === finished;
  if (missing.length && !alreadyFinished) {
    return {solutions, reason: 'missing', details: {metals: missing.map(part => part.metal), blocked}, notes};
  }

  // Only the base ingredients participate in the ratio. Already-finished
  // product is preserved and occupies capacity, as in Alloy.matches.
  const maxNew = capacity - fixed;
  const states = recipe.components.map(({metal, min, max}) => ({
    metal, min, max, fixed: existing[metal] || 0,
    table: volumeTable(available.filter(item => item.metal === metal), maxNew, slots, equipment.stack),
  }));
  const minimumTotal = Math.max(fixed - finished, recipe.components.length);
  const maximumTotal = finished + sum(states.map(state => state.fixed + (state.table.reachable.at(-1)?.volume || 0)));
  const totals = Array.from({length: Math.max(0, Math.min(capacity, maximumTotal) - finished - minimumTotal + 1)},
    (_, i) => minimumTotal + i);
  totals.sort((a, b) => compare(compareRank(a + finished, 0, 0), compareRank(b + finished, 0, 0)));

  const best = [];
  function keep(base, chosen, items, usedSlots, costly) {
    const key = chosen.map(option => option.volume).join(',');
    const score = compareRank(base + finished, items, costly);
    const found = best.findIndex(entry => entry.key === key);
    if (found >= 0) {
      if (compare(best[found].score, score) <= 0) return;
      best.splice(found, 1);
    }
    if (best.length >= count && compare(score, best.at(-1).score) >= 0) return;
    best.push({key, score, chosen: [...chosen], items, usedSlots});
    best.sort((a, b) => compare(a.score, b.score));
    if (best.length > count) best.pop();
  }
  if (alreadyFinished) {
    best.push({key: '', score: compareRank(finished, 0, 0), chosen: [], items: 0, usedSlots: 0});
  }

  for (const base of totals) {
    if (best.length >= count && compare(compareRank(base + finished, 0, 0), best.at(-1).score) > 0) break;
    const ranges = [];
    for (const [index, state] of states.entries()) {
      const lo = Math.max(0, Math.ceil(state.min * base / 10000) - state.fixed);
      const hi = Math.floor(state.max * base / 10000) - state.fixed;
      const {reachable} = state.table;
      const options = reachable.slice(lowerBound(reachable, lo), lowerBound(reachable, hi + 1));
      if (hi < lo || !options.length) break;
      let least = Infinity, leastSlots = Infinity;
      for (const option of options) {
        least = Math.min(least, option.cost);
        leastSlots = Math.min(leastSlots, option.slots);
      }
      ranges.push({state, index, options, lo: options[0].volume, hi: options.at(-1).volume, least, leastSlots});
    }
    if (ranges.length !== states.length) continue;
    const toAdd = base - (fixed - finished);
    ranges.sort((a, b) => a.options.length - b.options.length);
    const tail = [{lo: 0, hi: 0, cost: 0, slots: 0, expensive: 0}];
    for (let i = ranges.length - 1; i >= 0; i--) {
      const next = tail[0], range = ranges[i];
      tail.unshift({
        lo: next.lo + range.lo, hi: next.hi + range.hi,
        cost: next.cost + range.least, slots: next.slots + range.leastSlots,
        expensive: next.expensive + (range.state.metal === expensive ? range.lo : 0),
      });
    }
    const chosen = [];
    function walk(i, left, items, usedSlots, costly) {
      const bound = tail[i];
      if (left < bound.lo || left > bound.hi || usedSlots + bound.slots > slots) return;
      if (best.length >= count &&
          compare(compareRank(base + finished, items + bound.cost, costly + bound.expensive), best.at(-1).score) >= 0) return;
      const {state, index, options} = ranges[i];
      const expensiveMetal = state.metal === expensive;
      if (i === ranges.length - 1) {
        for (const option of state.table.options[left] || []) {
          if (usedSlots + option.slots > slots) continue;
          chosen[index] = option;
          keep(base, chosen, items + option.cost, usedSlots + option.slots, costly + (expensiveMetal ? option.volume : 0));
        }
        return;
      }
      const next = tail[i + 1];
      const start = lowerBound(options, left - next.hi);
      for (let at = start; at < options.length && options[at].volume <= left - next.lo; at++) {
        const option = options[at];
        chosen[index] = option;
        walk(i + 1, left - option.volume, items + option.cost, usedSlots + option.slots, costly + (expensiveMetal ? option.volume : 0));
      }
    }
    walk(0, toAdd, 0, 0, 0);
  }

  for (const result of best) {
    const parts = {...existing}, additions = new Map();
    for (const [i, option] of result.chosen.entries()) {
      const state = states[i];
      parts[state.metal] = state.fixed + option.volume;
      for (const [id, quantity] of state.table.restore(option)) additions.set(id, quantity);
    }
    solutions.push(makePlan(parts, additions, result.items, result.usedSlots));
  }
  return {solutions, reason: solutions.length ? null : 'constraints', details: {blocked}, notes};
}
