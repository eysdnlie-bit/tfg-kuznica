import {countIngredients, createIndex, estimateDynamic, filterCatalog, groupCatalog, lifespan, members, nutrientKeys} from './model.mjs';

const KINDS = {prepared: 'Готовые блюда', raw: 'Сырые продукты', intermediate: 'Полуфабрикаты',
  drink: 'Напитки', ingredient: 'Ингредиенты'};
const KIND_ICONS = {prepared: 'tfg:food/poutine', raw: 'tfc:food/banana', intermediate: 'firmalife:food/raw_pizza',
  drink: 'tfg:food/juice', ingredient: 'tfc:powder/salt'};
const FAMILIES = {sandwich: 'Сэндвичи и бургеры', salad: 'Салаты', soup: 'Супы и рагу',
  pizza: 'Пицца', pasta: 'Паста и лапша', latin: 'Латиноамериканские блюда', sushi: 'Суши и роллы',
  pastry: 'Выпечка и десерты', bread: 'Хлеб и тосты', dairy: 'Молочное и мороженое', chocolate: 'Шоколад',
  porridge: 'Каши', potato: 'Картофельные блюда', snack: 'Закуски', rations: 'Пайки',
  preserves: 'Заготовки', protein: 'Мясо, рыба и яйца', drink: 'Напитки', other: 'Другие продукты'};
const GROUP_NAMES = {bread: 'Хлеб', flatbread: 'Лепёшки', flour: 'Мука', dough: 'Тесто',
  slice: 'Ломтики хлеба', soup: 'Супы по группам питания', salad: 'Салаты по группам питания',
  bread_sandwich: 'Сэндвичи', bread_jam_sandwich: 'Сэндвичи с вареньем', preserves: 'Варенья и консервы'};
const EQUIPMENT = {
  crafting: 'Верстак', pot: 'Глиняный горшок', firepit: 'Костёр', grill: 'Гриль', oven: 'Печь Firmalife',
  vat: 'Чан Firmalife', barrel: 'Бочка', dryingMat: 'Коврик для сушки', smokingRack: 'Стойка для копчения',
  mixingBowl: 'Миска для смешивания', foodProcessor: 'Кухонный комбайн GregTech', foodOven: 'Пищевая печь GregTech',
  furnace: 'Печь', campfire: 'Костёр Minecraft', smoker: 'Коптильня Minecraft', quern: 'Жернов',
  stomping: 'Вытаптывание', casting: 'Отливка', saladBowl: 'Миска для салата', sandwich: 'Сборка сэндвича',
};
const NUTRIENTS = {grain: 'Зерновые', fruit: 'Фрукты', vegetables: 'Овощи', protein: 'Белок', dairy: 'Молочное'};
const TRAITS = {'tfc:salted': 'Засолка', 'tfc:brined': 'Рассол', 'tfc:pickled': 'Маринование',
  'tfc:preserved': 'Хранение в сосуде', 'tfc:vinegar': 'Хранение в уксусе', 'tfc:wood_grilled': 'Приготовление на гриле',
  'tfc:charcoal_grilled': 'Приготовление в горне', 'firmalife:smoked': 'Копчение', 'firmalife:dried': 'Сушка',
  'firmalife:oven_baked': 'Выпекание Firmalife', 'tfg:refrigerating': 'Охлаждение', 'tfg:freeze_dried': 'Сублимационная сушка'};
const EXTENDED = {parasites: 'Паразиты', toxins: 'Токсины', microplastics: 'Микропластик', warming: 'Согревание',
  cooling: 'Охлаждение', nauseating: 'Тошнота', sugary: 'Сахар', electrolytes: 'Электролиты'};
const state = {query: '', kind: '', family: '', mod: '', equipment: '', nutrient: '', sort: '', collection: '',
  selected: '', comparison: new Set(), estimates: new Map(), page: 0};
const pageSize = 24;
const recipeBatch = 16;
const storeKey = 'tfg-cooking';
const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const format = value => value === Infinity ? 'Без порчи' : Number.isFinite(value) ? number.format(value) : '—';
const values = object => Object.entries(object);
let loaded;
let cachedIndex;

function getElement(tag, cls = '', text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function button(label, action, cls = 'btn btnGhost') {
  const el = getElement('button', cls, label);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}
function readCollections() {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey)) || {};
    return {favorites: new Set(Array.isArray(saved.favorites) ? saved.favorites : []),
      recent: Array.isArray(saved.recent) ? saved.recent : []};
  } catch { return {favorites: new Set(), recent: []}; }
}
function saveCollections(store) {
  try { localStorage.setItem(storeKey, JSON.stringify({favorites: [...store.favorites], recent: store.recent})); }
  catch { /* The current view still works with browser storage disabled. */ }
}
function addField(container, label, control) {
  const field = getElement('label', 'cooking-field');
  field.append(getElement('span', '', label), control);
  container.append(field);
  return control;
}
function select(options, key, action) {
  const element = getElement('select', 'select');
  element.append(...options.map(([value, label]) => new Option(label, value)));
  element.value = state[key];
  element.addEventListener('change', () => { state[key] = element.value; action(); });
  return element;
}

export function loadCookingData() {
  if (!loaded) loaded = fetch(new URL('./data.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (data.version !== '0.13.18') throw new Error('Неверная версия кулинарной базы');
    return data;
  }).catch(error => { loaded = null; throw error; });
  return loaded;
}

export function foodIcon(data, id, size = 32) {
  if (!Object.hasOwn(data.icons, id)) {
    const empty = getElement('span', 'cooking-icon cooking-no-icon');
    empty.style.setProperty('--cooking-icon-size', size + 'px');
    return empty;
  }
  const el = getElement('span', 'cooking-icon');
  const index = data.icons[id];
  el.style.setProperty('--cooking-icon-size', size + 'px');
  el.style.setProperty('--cooking-atlas-width', data.columns * size + 'px');
  el.style.setProperty('--cooking-icon-x', -(index % data.columns) * size + 'px');
  el.style.setProperty('--cooking-icon-y', -Math.floor(index / data.columns) * size + 'px');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export async function mount(root, api) {
  const controller = {};
  const stylesheet = new URL('./style.css', import.meta.url).href;
  if (![...document.querySelectorAll('link[rel=stylesheet]')].some(link => link.href === stylesheet)) {
    const link = getElement('link');
    link.rel = 'stylesheet';
    link.href = stylesheet;
    document.head.append(link);
  }
  root.replaceChildren(getElement('h2', '', 'Еда и кулинария'), getElement('p', 'small skeleton skeleton-block', 'Загружаю каталог…'));
  try {
    const data = await loadCookingData();
    if (root.isConnected) return render(root, data, api);
  } catch (error) {
    if (root.isConnected) root.replaceChildren(getElement('p', 'small', 'Не удалось прочитать каталог.'),
      button('Повторить загрузку', async () => {
        const view = await mount(root, api);
        if (view) Object.assign(controller, view);
      }));
  }
  return controller;
}

function render(root, data, api) {
  root.replaceChildren();
  const store = readCollections();
  const name = id => api.name(id, data.names[id] || [], data.products[id]?.fluid) || id;
  const aliases = id => [...(data.names[id] || []), api.english(id)];
  const equipmentName = id => EQUIPMENT[id] || api.category(id);
  if (!cachedIndex) cachedIndex = createIndex(data, name, aliases);

  const icon = (id, size) => foodIcon(data, id, size);
  const title = getElement('header', 'cooking-heading');
  title.append(getElement('h2', '', 'Еда и кулинария'),
    getElement('p', 'small', number.format(Object.keys(data.products).length) + ' продуктов · ' +
      number.format(Object.keys(data.recipes).length) + ' способов и рецептов · TFG ' + data.version));
  root.append(title);
  const controls = getElement('div', 'cooking-controls');
  const categories = getElement('div', 'cooking-categories');
  categories.setAttribute('aria-label', 'Категории продуктов');
  for (const [id, label] of [['', 'Всё'], ...values(KINDS)]) {
    const pick = button('', () => { state.kind = id; state.family = ''; family.value = ''; refresh(); });
    pick.dataset.kind = id;
    if (id) pick.append(icon(KIND_ICONS[id], 28));
    pick.append(getElement('span', '', label));
    categories.append(pick);
  }
  const filters = getElement('div', 'cooking-filters');
  const search = getElement('input', 'control');
  search.type = 'search';
  search.placeholder = 'Например, пицца или сыр';
  search.value = state.query;
  search.addEventListener('input', () => { state.query = search.value; refresh(); });
  addField(filters, 'Блюдо или ингредиент', search).id = 'cookingSearch';
  const family = addField(filters, 'Группа блюд', select([['', 'Все'], ...values(FAMILIES)], 'family', refresh));
  const mods = [...new Set(Object.values(data.products).map(item => item.mod))];
  addField(filters, 'Мод', select([['', 'Все моды'], ...mods.map(mod => [mod, api.mod(mod)])], 'mod', refresh));
  const machines = [...new Set(Object.values(data.recipes).flatMap(recipe => recipe.equipment))];
  addField(filters, 'Оборудование', select([['', 'Любое'], ...machines.map(id => [id, equipmentName(id)])
    .sort((a, b) => a[1].localeCompare(b[1], 'ru'))], 'equipment', refresh));
  addField(filters, 'Группа питания', select([['', 'Все'], ...values(NUTRIENTS)], 'nutrient', refresh));
  addField(filters, 'Сортировка', select([['', 'По названию'], ['hunger', 'По голоду'],
    ['saturation', 'По насыщению'], ['water', 'По утолению жажды'], ['shelf', 'По сроку хранения'],
    ...values(NUTRIENTS).map(([key, label]) => [key, label])], 'sort', refresh));
  const collections = getElement('div', 'cooking-collections');
  for (const [id, title] of [['', 'Каталог'], ['favorites', 'Избранное'], ['recent', 'Недавние']]) {
    const pick = button(title, () => { state.collection = id; refresh(); });
    pick.dataset.collection = id;
    collections.append(pick);
  }
  const compareButton = button('Сравнение', () => {
    comparison.hidden = !comparison.hidden;
    compareButton.setAttribute('aria-expanded', String(!comparison.hidden));
    if (!comparison.hidden) renderComparison();
  });
  compareButton.setAttribute('aria-expanded', 'false');
  collections.append(compareButton);
  controls.append(categories, filters, collections);
  root.append(controls);

  const comparison = getElement('section', 'cooking-comparison');
  comparison.hidden = true;
  comparison.setAttribute('aria-label', 'Сравнение продуктов');
  root.append(comparison);
  const body = getElement('div', 'cooking-layout');
  const sidebar = getElement('section', 'cooking-sidebar');
  sidebar.setAttribute('aria-label', 'Результаты поиска');
  const count = getElement('p', 'small cooking-count');
  count.setAttribute('role', 'status');
  const list = getElement('div', 'cooking-results');
  const pages = getElement('div', 'cooking-pages');
  const detail = getElement('section', 'cooking-detail');
  sidebar.append(count, list, pages);
  body.append(sidebar, detail);
  root.append(body);

  function refresh() {
    state.page = 0;
    draw();
  }
  function draw() {
    for (const el of categories.children) el.setAttribute('aria-pressed', String(el.dataset.kind === state.kind));
    for (const el of collections.querySelectorAll('[data-collection]')) {
      el.setAttribute('aria-pressed', String(el.dataset.collection === state.collection));
    }
    compareButton.textContent = 'Сравнение · ' + state.comparison.size;
    const matches = filterCatalog(cachedIndex, {...state, ...store}, data.storage);
    const groups = [...groupCatalog(matches).values()];
    const totalPages = Math.ceil(groups.length / pageSize);
    state.page = Math.max(0, Math.min(state.page, totalPages - 1));
    count.textContent = number.format(matches.length) + ' из ' + number.format(cachedIndex.length) + ' продуктов';
    list.replaceChildren();
    for (const group of groups.slice(state.page * pageSize, (state.page + 1) * pageSize)) {
      if (group.length === 1) {
        list.append(rowButton(group[0].product));
        continue;
      }
      const block = getElement('details', 'cooking-group');
      block.open = group.some(item => item.product.id === state.selected);
      const summary = getElement('summary', 'cooking-item');
      const first = group[0].product;
      const groupName = GROUP_NAMES[first.group.split(':').at(-1)] || FAMILIES[first.family] || name(first.id);
      summary.append(icon(first.id, 28), getElement('span', '', groupName),
        getElement('small', '', group.length));
      block.append(summary, ...group.map(({product}) => rowButton(product)));
      list.append(block);
    }
    if (!matches.length) list.append(getElement('p', 'cooking-hint', 'Ничего не найдено. Измени запрос или фильтры.'));
    pages.replaceChildren();
    if (totalPages > 1) {
      const previous = button('‹', () => { state.page--; draw(); });
      const next = button('›', () => { state.page++; draw(); });
      previous.disabled = state.page === 0;
      next.disabled = state.page >= totalPages - 1;
      previous.setAttribute('aria-label', 'Предыдущая страница');
      next.setAttribute('aria-label', 'Следующая страница');
      pages.append(previous, getElement('span', 'small', (state.page + 1) + ' / ' + totalPages), next);
    }
    if (matches.length && !state.selected) state.selected = matches[0].product.id;
    drawDetails();
    if (!comparison.hidden) renderComparison();
  }
  function rowButton(product) {
    const pick = button('', () => {
      state.selected = product.id;
      store.recent = [product.id, ...store.recent.filter(id => id !== product.id)].slice(0, 40);
      saveCollections(store);
      for (const item of list.querySelectorAll('[data-food]')) {
        item.setAttribute('aria-current', String(item.dataset.food === state.selected));
      }
      drawDetails();
      if (matchMedia('(max-width: 760px)').matches) detail.scrollIntoView({block: 'start'});
    }, 'cooking-item cooking-pick');
    pick.dataset.food = product.id;
    pick.setAttribute('aria-current', String(product.id === state.selected));
    pick.append(icon(product.id, 28), getElement('span', '', name(product.id)));
    if (store.favorites.has(product.id)) pick.append(getElement('small', '', '★'));
    return pick;
  }
  function confirmedStats(product) {
    if (!product.nutrition?.dynamic) return product.nutrition;
    const confirmed = {...product.nutrition};
    const preparations = product.recipes.map(id => data.recipes[id]).filter(recipe => recipe && !recipe.preservation);
    if (!preparations.length) return confirmed;
    const bases = preparations.map(recipe => recipe.mealTarget === product.id ? recipe.meal : data.dynamic[recipe.dynamic]);
    for (const key of ['hunger', 'decay']) {
      const value = bases[0]?.[key];
      if (Number.isFinite(value) && bases.every(base => base?.[key] === value)) confirmed[key] = value;
    }
    return confirmed;
  }
  function nutritionPanel(food) {
    const panel = getElement('div', 'cooking-nutrition');
    if (food?.dynamic || !food || !['hunger', 'saturation', 'water', 'decay', ...nutrientKeys].some(key => food[key] != null)) {
      panel.append(getElement('p', 'cooking-hint', food?.dynamic ?
        'Пищевая ценность зависит от состава. Подтверждённые значения указаны в рецептах.' :
        'Подтверждённых данных о пищевой ценности нет.'));
    }
    const summary = getElement('dl', 'cooking-metrics');
    for (const [key, label] of [['hunger', 'Голод'], ['saturation', 'Насыщение'], ['water', 'Жажда']]) {
      const cell = getElement('div');
      cell.append(getElement('dt', '', label), getElement('dd', '', format(food?.[key])));
      summary.append(cell);
    }
    panel.append(summary);
    const nutrients = getElement('div', 'cooking-nutrients');
    for (const [id, label] of values(NUTRIENTS)) {
      const value = food?.[id];
      const bar = getElement('span', 'cooking-nutrient');
      bar.dataset.nutrient = id;
      bar.style.setProperty('--nutrient-share', Math.min(100, Math.max(0, (value || 0) * 20)) + '%');
      const caption = getElement('span', 'cooking-nutrient-label', label);
      const symbol = api.symbol?.(id);
      if (symbol) caption.prepend(symbol);
      bar.append(caption, getElement('b', '', format(value)));
      nutrients.append(bar);
    }
    panel.append(nutrients);
    const extras = values(EXTENDED).filter(([key]) => food?.[key]).map(([key, label]) => label + ' ' + format(food[key]));
    const effects = (food?.effects || []).map(effect => {
      const label = api.effect(effect.id || effect.type || effect.effect);
      const details = [];
      if (Number.isFinite(effect.duration)) details.push(format(effect.duration / 20) + ' с');
      const chance = effect.chance ?? effect.probability;
      if (Number.isFinite(chance)) details.push(format(chance * 100) + '%');
      if (Number.isFinite(effect.amplifier)) details.push('ур. ' + (effect.amplifier + 1));
      return label + (details.length ? ' · ' + details.join(' · ') : '');
    });
    if (extras.length || effects.length) panel.append(getElement('p', 'small', [...extras, ...effects].join(' / ')));
    return panel;
  }
  function shelf(decay, traits = []) {
    const days = lifespan(decay, data.storage, traits);
    return days === null || days === Infinity ? format(days) : '≈ ' + format(days) + ' игр. дн.';
  }
  function recipeLink(id, recipe) {
    const el = button(name(id), () => api.open(id, recipe), 'cooking-link');
    el.title = id;
    return el;
  }
  function amount(part) {
    if (part.amount == null) return '—';
    const magnitude = (part.min ? format(part.min) + '–' : '') + format(part.amount);
    return part.kind === 'fluid' || part.type === 'fluid' ? magnitude + ' мБ' : '×' + magnitude;
  }
  function ingredientRow(part, isOutput = false) {
    const row = getElement('div', 'cooking-ingredient');
    if (part.kind === 'list') {
      const options = getElement('details', 'cooking-options');
      options.append(getElement('summary', '', 'Любой из ' + part.entries.length + ' вариантов'),
        ...part.entries.map(entry => ingredientRow(entry)));
      row.append(options);
    } else if (part.kind === 'tag') {
      const ids = members(part, data.tags);
      if (!ids.length) {
        row.append(getElement('span', 'small', '#' + part.tag));
      } else {
        const options = getElement('details', 'cooking-options');
        const label = getElement('summary', '', (isOutput ? 'Возможные результаты' : 'Любой из группы') + ' · ' + ids.length);
        label.title = '#' + part.tag;
        options.append(label);
        options.addEventListener('toggle', () => {
          if (options.open && options.childElementCount === 1) {
            const choices = getElement('div', 'cooking-alternatives');
            for (const id of ids) {
              const option = getElement('div');
              option.append(icon(id, 24), recipeLink(id));
              choices.append(option);
            }
            options.append(choices);
          }
        });
        row.append(options);
      }
    } else {
      row.append(icon(part.id, 24), recipeLink(part.variant || part.id));
    }
    const quantity = getElement('strong', 'cooking-amount', amount(part));
    if (part.amount != null) quantity.dataset.amount = part.amount;
    row.append(quantity);
    return row;
  }
  function dynamicPicker(recipe) {
    const method = recipe.dynamic, rule = data.dynamic[method];
    const card = getElement('section', 'cooking-dynamic');
    const instructions = method === 'salad' ?
      'Используй миску и 1–5 свежих продуктов из разрешённой группы. Название салата зависит от преобладающей группы питания.' :
      'Используй 100 мБ воды и 3–5 свежих продуктов из разрешённой группы. Для подачи понадобятся миски.';
    card.append(getElement('p', 'small', instructions));
    const fields = getElement('div', 'cooking-fields');
    const list = (data.tags[rule.tag] || []).slice().sort((a, b) => name(a).localeCompare(name(b), 'ru'));
    const count = method === 'salad' ? rule.max : recipe.inputs.find(part => part.tag === 'tfc:foods/usable_in_soup')?.amount || rule.max;
    const checks = [];
    const output = getElement('div', 'cooking-dynamic-result');
    output.setAttribute('aria-live', 'polite');
    for (let index = 0; index < count; index++) {
      const picker = getElement('select', 'select');
      picker.append(new Option('Выбрать продукт', ''), ...list.map(id => new Option(name(id), id)));
      checks.push(picker);
      addField(fields, 'Продукт ' + (index + 1), picker);
      picker.addEventListener('change', update);
    }
    function update() {
      const ids = checks.map(el => el.value).filter(Boolean);
      output.replaceChildren();
      if (method === 'soup' && ids.length !== count) return;
      const result = estimateDynamic(method, rule, ids, data);
      if (result.status === 'ok') {
        state.estimates.set(result.id, result.nutrition);
        if (!comparison.hidden && state.comparison.has(result.id)) renderComparison();
        output.append(getElement('p', '', name(result.id) + ' · ×' + result.servings),
          nutritionPanel(result.nutrition), getElement('p', 'small', 'Базовое хранение · ' + shelf(result.nutrition.decay)));
      } else if (ids.length) {
        const message = {unknown: 'Для части состава нет точных исходных данных.',
          extended: 'В составе есть расширенные группы питания. Точный тип салата в этом случае показывает игра.',
          'no-result': 'Салат требует хотя бы одну положительную группу питания.'};
        if (message[result.status]) output.append(getElement('p', 'small', message[result.status]));
      }
    }
    card.append(fields, output);
    return card;
  }
  function recipeCard(recipe, product) {
    const card = getElement('article', 'cooking-recipe');
    card.dataset.recipe = recipe.id;
    const header = getElement('div', 'cooking-recipe-head');
    header.append(getElement('h4', '', recipe.equipment.map(equipmentName).join(' / ')));
    if (recipe.emi) header.append(button('Открыть рецепт', () => api.open(product.id, recipe.emi), 'btn btnGhost'));
    card.append(header);
    const details = [];
    if (recipe.ticks) details.push((recipe.euPerTick || recipe.category.startsWith('gtceu:') ?
      'Базовое время ' : 'Время ') + format(recipe.ticks) + ' тиков');
    if (recipe.temperature != null) details.push(format(recipe.temperature) + ' °C');
    if (recipe.euPerTick) details.push(format(recipe.euPerTick) + ' EU/т · ' + format(recipe.euPerTick * recipe.ticks) + ' EU');
    if (recipe.circuit != null) details.push('Схема ' + recipe.circuit);
    if (recipe.preservation) details.push('Обработка для хранения');
    if (recipe.category === 'tfc:sealed_barrel' && /alcohol|aging|ferment|cider|mead|beer|wine|whiskey|vodka|sake|rum/.test(recipe.id)) {
      details.push('Ферментация или выдержка');
    }
    if (details.length) card.append(getElement('p', 'small cooking-recipe-meta', details.join(' · ')));
    const columns = getElement('div', 'cooking-recipe-columns');
    for (const [label, parts, output] of [['Ингредиенты', recipe.inputs, false], ['Выход', recipe.outputs, true], ['Посуда для подачи', recipe.serving || [], false],
      ['Инструменты и катализаторы', recipe.catalysts, false]]) {
      if (!parts.length) continue;
      const column = getElement('section');
      column.append(getElement('h5', '', label), ...parts.map(part => ingredientRow(part, output)));
      columns.append(column);
    }
    card.append(columns);
    if (recipe.requires?.length) card.append(getElement('p', 'small', 'Требуется свойство · ' +
      recipe.requires.map(trait => TRAITS[trait] || trait).join(' / ')));
    if (recipe.excludes?.length) card.append(getElement('p', 'small', 'Подходит без свойства · ' +
      recipe.excludes.map(trait => TRAITS[trait] || trait).join(' / ')));
    if (recipe.traits?.length) {
      card.append(getElement('p', 'small', recipe.traits.map(trait => TRAITS[trait] || trait).join(' · ')));
      const delay = shelf(product.nutrition?.decay, [...new Set([...recipe.traits, ...(recipe.requires || [])])]);
      if (delay !== '—') card.append(getElement('p', 'small', 'Срок свежего продукта с этим свойством · ' + delay));
    }
    if (recipe.equipment.includes('grill') && product.nutrition?.decay != null) {
      card.append(getElement('p', 'small', 'Приготовление на гриле · ' +
        shelf(product.nutrition.decay, ['tfc:wood_grilled'])));
    }
    if (recipe.meal && recipe.mealTarget === product.id) {
      const base = recipe.meal;
      const info = ['Состав изменяет питание'];
      if (Number.isFinite(base.hunger)) info.push('голод ' + format(base.hunger));
      if (Number.isFinite(base.decay)) info.push('хранение ' + shelf(base.decay, recipe.traits || []));
      card.append(getElement('p', 'small', info.join(' · ')));
    }
    if (recipe.dynamic) {
      const editor = getElement('details', 'cooking-rule');
      editor.append(getElement('summary', '', 'Правила и расчёт состава'), dynamicPicker(recipe));
      card.append(editor);
    }
    const source = getElement('details', 'cooking-source');
    source.append(getElement('summary', '', 'Источник'), getElement('code', '', recipe.id));
    if (recipe.source) source.append(getElement('p', 'small', recipe.source));
    card.append(source);
    return card;
  }
  function drawDetails() {
    detail.replaceChildren();
    const product = data.products[state.selected];
    if (!product) {
      detail.append(getElement('p', 'cooking-hint', 'Выбери продукт из каталога.'));
      return;
    }
    const head = getElement('header', 'cooking-product');
    const text = getElement('div');
    text.append(getElement('h3', '', name(product.id)),
      getElement('p', 'small', KINDS[product.kind] + ' · ' + api.mod(product.mod)));
    head.append(icon(product.id, 56), text);
    const actions = getElement('div', 'cooking-actions');
    const favorite = button(store.favorites.has(product.id) ? '★' : '☆', () => {
      if (store.favorites.has(product.id)) store.favorites.delete(product.id);
      else store.favorites.add(product.id);
      saveCollections(store);
      draw();
      detail.querySelector('.cooking-favorite')?.focus();
    });
    favorite.classList.add('cooking-favorite');
    favorite.setAttribute('aria-label', 'Избранное');
    favorite.setAttribute('aria-pressed', String(store.favorites.has(product.id)));
    const compare = button(state.comparison.has(product.id) ? 'Убрать из сравнения' : 'Сравнить', () => {
      if (state.comparison.has(product.id)) state.comparison.delete(product.id);
      else if (state.comparison.size < 4) state.comparison.add(product.id);
      comparison.hidden = !state.comparison.size;
      compareButton.setAttribute('aria-expanded', String(!comparison.hidden));
      compareButton.textContent = 'Сравнение · ' + state.comparison.size;
      renderComparison();
      drawDetails();
      detail.querySelector('.cooking-compare-toggle')?.focus();
    });
    compare.classList.add('cooking-compare-toggle');
    compare.disabled = state.comparison.size === 4 && !state.comparison.has(product.id);
    actions.append(favorite, compare, button('В каталог крафтов', () => api.open(product.id)));
    const food = confirmedStats(product);
    detail.append(head, actions, nutritionPanel(food));
    if (food?.decay != null || !product.fluid) {
      const info = getElement('details', 'cooking-storage');
      info.append(getElement('summary', '', 'Хранение · ' + shelf(food?.decay)));
      if (food?.decay != null) {
        const guide = getElement('dl', 'cooking-storage-grid');
        for (const trait of ['tfc:preserved', 'tfg:refrigerating']) {
          const condition = getElement('div');
          condition.append(getElement('dt', '', TRAITS[trait]), getElement('dd', '', shelf(food.decay, [trait])));
          guide.append(condition);
        }
        info.append(getElement('p', 'small', 'Оценка от свежего состояния по настройкам сборки. Указанные условия применимы, если предмет получает соответствующее свойство в игре.'), guide);
      } else {
        info.append(getElement('p', 'small', 'Точный срок зависит от данных предмета или состава блюда.'));
      }
      detail.append(info);
    }
    const recipeHeading = getElement('h3', 'cooking-recipe-title', 'Приготовление');
    detail.append(recipeHeading);
    const recipes = product.recipes.map(id => data.recipes[id]).filter(Boolean);
    if (state.equipment) recipes.sort((a, b) => Number(b.equipment.includes(state.equipment)) - Number(a.equipment.includes(state.equipment)));
    if (!recipes.length) {
      detail.append(getElement('p', 'cooking-hint', 'В кулинарной базе нет способа приготовления для этого продукта.'));
    }
    const recipeList = getElement('div', 'cooking-recipe-list');
    const more = button('Показать ещё рецепты', appendRecipes);
    let shown = 0;
    function appendRecipes() {
      const end = Math.min(shown + recipeBatch, recipes.length);
      for (const recipe of recipes.slice(shown, end)) recipeList.append(recipeCard(recipe, product));
      shown = end;
      more.hidden = shown >= recipes.length;
      more.textContent = 'Показать ещё · ' + (recipes.length - shown);
    }
    appendRecipes();
    detail.append(recipeList, more);
    const provenance = getElement('details', 'cooking-source');
    provenance.append(getElement('summary', '', 'Данные продукта'), getElement('p', '', product.id),
      getElement('p', 'small', product.source));
    detail.append(provenance);
  }
  function renderComparison() {
    comparison.replaceChildren(getElement('h3', '', 'Сравнение продуктов'));
    const grid = getElement('div', 'cooking-compare-grid');
    for (const id of state.comparison) {
      const product = data.products[id];
      if (!product) continue;
      const card = getElement('article', 'cooking-compare-card');
      const header = getElement('div', 'cooking-product');
      const remove = button('×', () => {
        state.comparison.delete(id);
        draw();
      });
      remove.setAttribute('aria-label', 'Убрать ' + name(id));
      header.append(icon(id, 32), getElement('strong', '', name(id)), remove);
      const estimate = state.estimates.get(id);
      const food = estimate || confirmedStats(product);
      card.append(header);
      if (estimate) card.append(getElement('p', 'small', 'По выбранному составу'));
      card.append(nutritionPanel(food), getElement('p', 'small', 'Хранение · ' + shelf(food?.decay)));
      const recipes = product.recipes.map(id => data.recipes[id]).filter(Boolean);
      const methodRows = new Map();
      for (const recipe of recipes) {
        const bounds = countIngredients(recipe.inputs);
        const total = recipe.ticks * recipe.euPerTick;
        const method = recipe.equipment.map(equipmentName).join(' / ');
        const row = methodRows.get(method) || {min: bounds.min, max: bounds.max, energy: [], times: [], count: 0};
        row.min = Math.min(row.min, bounds.min);
        row.max = Math.max(row.max, bounds.max);
        row.count++;
        if (Number.isFinite(total)) row.energy.push(total);
        if (recipe.ticks) row.times.push(recipe.ticks);
        methodRows.set(method, row);
      }
      for (const [method, metrics] of methodRows) {
        const ingredients = metrics.min === metrics.max ? metrics.min : metrics.min + '–' + metrics.max;
        const range = series => {
          const min = Math.min(...series), max = Math.max(...series);
          return format(min) + (min === max ? '' : '–' + format(max));
        };
        const cost = metrics.energy.length ? range(metrics.energy) + ' EU/партия' : '';
        const time = metrics.times.length ? range(metrics.times) + ' тиков' : '';
        card.append(getElement('p', 'small', [method, ingredients + ' шт.', metrics.count + ' вар.', time, cost]
          .filter(Boolean).join(' · ')));
      }
      grid.append(card);
    }
    comparison.append(grid);
    if (!grid.children.length) comparison.append(getElement('p', 'small', 'Добавь до четырёх продуктов из их карточек.'));
  }
  draw();
  return {
    select(id) {
      if (!data.products[id]) return;
      state.selected = id;
      store.recent = [id, ...store.recent.filter(item => item !== id)].slice(0, 40);
      saveCollections(store);
      for (const item of list.querySelectorAll('[data-food]')) {
        item.setAttribute('aria-current', String(item.dataset.food === id));
      }
      drawDetails();
      detail.scrollIntoView({block: 'nearest'});
    }
  };
}
