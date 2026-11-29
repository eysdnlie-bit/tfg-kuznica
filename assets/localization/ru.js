/* The versioned language layer shared by the catalog and engineering tools. */
const gameLocalization = (() => {
  const {version, actions, ids, enIds, keys, enKeys} = gameLocalizationData;
  if (version !== '0.13.18') throw new Error('Несовместимая версия локализации');

  const clean = value => typeof value === 'string' ? value.replace(/§[0-9a-fk-orx]/gi, '').trim() : '';
  const label = value => /%(?:\d+\$)?[A-Za-z]|\{\d+\}/.test(clean(value)) ? '' : clean(value);
  const read = (table, key) => table && Object.hasOwn(table, key) ? table[key] : undefined;
  const baseId = id => String(id ?? '').split(/[@{\[]/, 1)[0];

  function lookup(key, {ru, en, fallback = ''} = {}) {
    return label(read(keys, key)) || label(fallback) || label(read(ru, key)) ||
      label(read(enKeys, key)) || label(read(en, key));
  }

  function english(id, fallback = '') {
    return clean(read(enIds, id)) || clean(read(enIds, baseId(id))) || label(fallback);
  }

  function resource(id, {kind = 'item', ru, en, labels = [], fallback = ''} = {}) {
    const base = baseId(id);
    const [mod, path] = base.split(':');
    const namespaces = kind === 'fluid' ? ['fluid', 'fluid_type', 'block', 'material'] : ['item', 'block', 'entity'];
    const candidates = path ? namespaces.map(type => type + '.' + mod + '.' + path.replaceAll('/', '.')) : [];
    const existing = labels.map(label).filter(name => name && name !== id && name !== base);
    const custom = clean(read(ids, id));
    if (custom || (id !== base && existing.length)) return custom || existing[0];
    const translated = clean(read(ids, base));
    if (translated || existing.length) return translated || existing[0];
    for (const dictionary of [ru, en]) {
      for (const key of candidates) {
        const text = label(read(dictionary, key));
        if (text) return text;
      }
    }
    return english(id, fallback);
  }

  return Object.freeze({actions: Object.freeze(actions), lookup, resource, english});
})();
