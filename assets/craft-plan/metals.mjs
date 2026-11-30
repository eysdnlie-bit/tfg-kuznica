const baseId = id => String(id ?? '').split(/[@{\[]/, 1)[0];

export function metalComponent(key, data) {
  if (key.startsWith('item|')) return data.items[baseId(key.slice(5))] || null;
  if (key.startsWith('fluid|')) {
    const metal = data.fluids[baseId(key.slice(6))];
    if (metal) return [metal, 1];
  }
  return null;
}

export async function sumMetals(leaves, data, loadTag) {
  const totals = new Map();
  const uncertain = new Set();
  const sources = new Map();
  async function resolve(key) {
    if (!key.startsWith('#') && !key.startsWith('choice|')) return [metalComponent(key, data), false];
    try {
      let options;
      if (key.startsWith('#')) {
        const form = key.startsWith('#fluid:') ? 'fluid|' : 'item|';
        options = (await loadTag(key)).map(id => [form + id, 1]);
      } else {
        options = JSON.parse(key.slice(7));
      }
      if (!options.length) return [null, true];
      const values = await Promise.all(options.map(async ([variant, count]) => {
        const [component, variable] = await resolve(variant);
        return [component && [component[0], component[1] * count], variable];
      }));
      const first = values.find(([part]) => part)?.[0];
      if (values.some(([, variable]) => variable)) return [null, true];
      if (!first) return [null, false];
      const same = values.every(([part]) => part?.[0] === first[0] && part[1] === first[1]);
      return same ? [first, false] : [null, true];
    } catch {
      return [null, true];
    }
  }
  const entries = await Promise.all([...leaves].map(async ([key, quantity]) => [key, quantity, ...await resolve(key)]));
  for (const [key, quantity, component, variable] of entries) {
    if (variable) uncertain.add(key);
    if (!component) continue;
    const [metal, perUnit] = component;
    const amount = quantity * perUnit;
    const total = (totals.get(metal) || 0) + amount;
    if (!Number.isSafeInteger(total) || amount <= 0) {
      uncertain.add(key);
      continue;
    }
    totals.set(metal, total);
    if (!sources.has(metal)) sources.set(metal, []);
    sources.get(metal).push({key, amount});
  }
  return {totals, uncertain, sources};
}

export function formatIngots(millibuckets, size = 144) {
  const whole = Math.floor(millibuckets / size);
  const remainder = millibuckets % size;
  if (whole === 0) return '';
  const form = new Intl.PluralRules('ru').select(whole);
  const word = {one:'слиток', few:'слитка', many:'слитков'}[form];
  return whole + ' ' + word + (remainder ? ' + ' + remainder + ' мБ' : '');
}
