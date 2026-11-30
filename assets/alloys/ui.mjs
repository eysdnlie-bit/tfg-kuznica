import {identifyMixture} from './optimizer.mjs';

const number = new Intl.NumberFormat('ru-RU');
const plurals = new Intl.PluralRules('ru-RU');
const decimal = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});
const colors = ['#ca915e', '#9bbeb8', '#e1bf76', '#a699c1', '#92b79b', '#d92272', '#91a4bd'];
const mb = amount => number.format(amount) + ' мБ';
const percent = amount => decimal.format(amount) + '%';
const normalize = value => String(value).toLowerCase().replaceAll('ё', 'е').trim();
const validNumber = (n, min = 0) => Number.isSafeInteger(n) && n >= min && n <= 1_000_000;
const savedKey = 'tfg-alloy-plans';
const listLimit = 20;

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function button(label, action) {
  const el = node('button', 'btn btnGhost', label);
  el.type = 'button';
  el.onclick = action;
  return el;
}
function icon(recipe) {
  const el = node('span', 'alloy-icon');
  el.style.setProperty('--alloy-icon', recipe.icon);
  el.setAttribute('aria-hidden', 'true');
  return el;
}
function loadSaved() {
  try {
    const result = JSON.parse(localStorage.getItem(savedKey));
    return Array.isArray(result) ? result.filter(plan => plan && typeof plan.name === 'string' && plan.config).slice(0, listLimit) : [];
  } catch {
    return [];
  }
}

let alloyData;
export function loadAlloyData() {
  if (!alloyData) alloyData = fetch(new URL('./data.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('Не удалось открыть данные сплавов.');
    const data = await response.json();
    if (data.version !== '0.13.18') throw new Error('Версия данных сплавов не совпала со сборкой.');
    return data;
  }).catch(error => { alloyData = null; throw error; });
  return alloyData;
}

export async function setupAlloys(root, localization) {
  const $ = id => root.querySelector('#' + id);
  const message = $('alloyLoad');
  const data = await loadAlloyData();

  const {alloys, equipment, metals, ingotVolume} = data;
  const itemIndex = new Map(data.items.map(item => [item.id, item]));
  const alloyIndex = new Map(alloys.map(recipe => [recipe.id, recipe]));
  const inventory = new Map(), mixture = new Map();
  const itemName = item => localization.resource(item.id, {labels: [item.name, item.en]}) || item.id;
  const metalName = (id, fallback = metals[id]?.name || id) =>
    localization.resource(id, {kind: 'fluid', labels: [fallback]}) || id;
  const alloyName = alloy => metalName(alloy.result, alloy.name);
  const knownColors = {copper: '#c9955f', tin: '#aeb8bf', zinc: '#b8c5c6', bismuth: '#aaa0c4',
    gold: '#ddbb6c', silver: '#c3cfd5', iron: '#a8a39a', nickel: '#8fa99b', lead: '#8992a7'};
  const metalColor = (id, index) => knownColors[id.split(':').at(-1)] || colors[index % colors.length];
  const metalOptions = Object.keys(metals).sort((a, b) => metalName(a).localeCompare(metalName(b), 'ru'));
  let recipe = alloys[0], solutions = [], selected = 0, requestWorker = null, reverse = false;
  let saved = loadSaved();
  message.hidden = true;
  $('alloyLayout').hidden = false;
  $('alloyMixMetal').replaceChildren(...metalOptions.map(id => new Option(metalName(id), id)));

  const device = () => equipment[$('alloyEquipment').value];
  const isVessel = () => $('alloyEquipment').value === 'vessel';
  const isComponent = id => recipe.components.some(part => part.metal === id);
  const totalExisting = () => [...mixture.values()].filter(volume => volume > 0).reduce((a, b) => a + b, 0);
  const mixtureObject = () => Object.fromEntries(mixture);
  const eligible = item => !isVessel() || Boolean(item.vessel && item.temperature <= device().temperature);
  const useLiquid = () => reverse && $('alloyAdditionKind').value === 'liquid';
  const units = () => $('alloyUnit').value === 'ingots' ? ingotVolume : 1;
  const status = content => { $('alloyStatus').textContent = content; };

  function stop() {
    requestWorker?.terminate();
    requestWorker = null;
    $('alloyCancel').hidden = true;
    $('alloyRun').disabled = false;
  }
  function invalidate() {
    stop();
    solutions = [];
    selected = 0;
    $('alloyResults').hidden = true;
    status('');
    $('alloyFeedback').textContent = '';
  }

  function renderCatalog(focus) {
    const query = normalize($('alloySearch').value);
    const choices = alloys.filter(item => normalize(alloyName(item) + ' ' + item.name + ' ' + localization.english(item.result) + ' ' + item.id + ' ' + item.result).includes(query));
    const buttons = choices.map(item => {
      const el = button('', () => selectRecipe(item, true));
      el.classList.add('alloy-catalog-item');
      el.dataset.recipe = item.id;
      el.setAttribute('aria-pressed', String(item.id === recipe.id));
      el.append(icon(item), node('span', '', alloyName(item)));
      return el;
    });
    if (!buttons.length) buttons.push(node('p', 'alloy-hint', 'Сплав не найден.'));
    $('alloyCatalog').replaceChildren(...buttons);
    if (focus) buttons.find(el => el.dataset.recipe === recipe.id)?.focus({preventScroll: true});
  }

  function renderControls() {
    const max = $('alloyMode').value === 'max';
    $('alloyTargetLabel').hidden = $('alloyUnitLabel').hidden = max;
    $('alloyExpensiveLabel').hidden = $('alloyMode').value !== 'economy';
    $('alloyUnit').options[0].disabled = !recipe.ingot;
    if (!recipe.ingot && $('alloyUnit').value === 'ingots') {
      $('alloyTarget').value = Number($('alloyTarget').value) * ingotVolume;
      $('alloyUnit').value = 'mb';
    }
    const current = device();
    $('alloyCapacity').textContent = isVessel()
      ? mb(current.capacity) + ' · 4 ячейки по 16 · ямная печь до ' + number.format(current.temperature) + ' °C'
      : mb(current.capacity) + ' · 9 входных ячеек, по одному предмету · можно загружать порциями';
    if (!recipe.ingot) $('alloyCapacity').textContent += ' · Для этого сплава доступен ввод в мБ.';
    const objective = {
      waste: 'Из партий, достигающих цели, выбирает партию с наименьшим излишком.',
      economy: 'Сначала проверяет, можно ли достичь цели, затем минимизирует добавку выбранного металла.',
      items: useLiquid() ? 'Жидкие добавки измеряются в мБ. Для сравнения по числу предметов выбери подбор из запасов.'
        : 'Из партий, достигающих цели, выбирает партию с наименьшим числом предметов.',
    }[$('alloyMode').value];
    $('alloyObjective').textContent = objective || '';
    $('alloyObjective').hidden = !objective;
    $('alloyRun').textContent = reverse ? 'Рассчитать добавки' : 'Подобрать состав';
    $('alloyAdditionKindPanel').hidden = !reverse;
    $('alloyStockPanel').hidden = useLiquid();
  }

  function fillComponents() {
    const options = recipe.components.map(part => part.metal);
    const old = $('alloyExpensive').value;
    $('alloyExpensive').replaceChildren(...options.map(id => new Option(metalName(id), id)));
    if (options.includes(old)) $('alloyExpensive').value = old;
    const previous = $('alloyStockMetal').value;
    $('alloyStockMetal').replaceChildren(new Option('Все компоненты сплава', ''),
      ...options.map(id => new Option(metalName(id), id)));
    if (options.includes(previous)) $('alloyStockMetal').value = previous;
  }

  function selectRecipe(item, focus = false) {
    recipe = item;
    invalidate();
    if (focus) {
      $('alloyItemSearch').value = '';
      $('alloyStockMetal').value = '';
    }
    $('alloySelectedIcon').replaceChildren(icon(recipe));
    $('alloySelected').textContent = alloyName(recipe);
    $('alloyRatios').replaceChildren(...recipe.components.map(({metal, min, max}, index) => {
      const row = node('span', 'alloy-ratio', metalName(metal) + ' ' + decimal.format(min / 100) + '–' + percent(max / 100));
      const track = node('i', 'alloy-ratio-track');
      track.setAttribute('aria-hidden', 'true');
      track.style.setProperty('--metal-color', metalColor(metal, index));
      track.style.setProperty('--range-start', min / 100 + '%');
      track.style.setProperty('--range-size', (max - min) / 100 + '%');
      row.append(track);
      return row;
    }));
    fillComponents();
    renderControls();
    renderCatalog(focus);
    renderPicker();
    renderStock();
    renderMixtureReport();
  }

  function renderPicker() {
    const selectedMetal = $('alloyStockMetal').value;
    const query = normalize($('alloyItemSearch').value).split(/\s+/).filter(Boolean);
    const options = data.items.filter(item => isComponent(item.metal) &&
      (!selectedMetal || item.metal === selectedMetal) && !inventory.has(item.id) && eligible(item) &&
      query.every(word => normalize(itemName(item) + ' ' + item.name + ' ' + localization.english(item.id, item.en) + ' ' + item.en + ' ' + item.id).includes(word)));
    const select = $('alloyStockItem');
    const old = select.value;
    select.replaceChildren(...options.map(item =>
      new Option(itemName(item) + ' · ' + mb(item.volume) + ' · ' + metalName(item.metal), item.id)));
    if (options.some(item => item.id === old)) select.value = old;
    if (!options.length) select.add(new Option('Подходящих предметов нет', ''));
    select.disabled = $('alloyAddStock').disabled = !options.length;
  }

  function editableRow({name, metadata, count, label, blocked, change, remove}) {
    const row = node('div', 'alloy-row');
    row.dataset.blocked = String(Boolean(blocked));
    const title = node('div');
    title.append(node('strong', '', name));
    if (metadata) title.append(node('small', '', metadata));
    const input = node('input', 'control');
    input.type = 'number';
    input.min = '0';
    input.max = '1000000';
    input.step = '1';
    input.inputMode = 'numeric';
    input.value = count;
    input.setAttribute('aria-label', label + ' · ' + name);
    input.oninput = () => { invalidate(); change(input.value === '' ? 0 : input.valueAsNumber); };
    const deleteButton = button('×', remove);
    deleteButton.setAttribute('aria-label', 'Убрать ' + name);
    row.append(title, input, deleteButton);
    return row;
  }

  function renderStock(focusId) {
    const rows = [...inventory].map(([id, count]) => {
      const item = itemIndex.get(id), allowed = eligible(item);
      const parts = [metalName(item.metal), mb(item.volume) + '/шт.'];
      if (!isComponent(item.metal)) parts.push('для другого сплава');
      else if (!allowed) parts.push('вне условий ямной печи');
      const row = editableRow({
        name: itemName(item), metadata: parts.join(' · '), count, label: 'Запас, шт.',
        blocked: !allowed && isComponent(item.metal), change: n => inventory.set(id, n),
        remove: () => { inventory.delete(id); invalidate(); renderStock(); renderPicker(); $('alloyStockItem').focus(); },
      });
      row.dataset.item = id;
      return row;
    });
    $('alloyStockRows').replaceChildren(...rows);
    if (focusId) rows.find(row => row.dataset.item === focusId)?.querySelector('input').select();
    $('alloyStockHint').textContent = isVessel()
      ? 'В списке только предметы с подтверждённым размером для сосуда и подходящей температурой плавки.'
      : 'Объём плавки указан для предметов без износа. Нагрей тигель до температуры плавки выбранных материалов.';
  }

  function renderMixture(focusId) {
    const rows = [...mixture].map(([id, volume]) => {
      const row = editableRow({
        name: metalName(id), metadata: '', count: volume, label: 'Расплав, мБ',
        change: n => { mixture.set(id, n); renderMixtureReport(); },
        remove: () => { mixture.delete(id); invalidate(); renderMixture(); $('alloyMixMetal').focus(); },
      });
      row.dataset.metal = id;
      return row;
    });
    $('alloyMixRows').replaceChildren(...rows);
    if (focusId) rows.find(row => row.dataset.metal === focusId)?.querySelector('input').select();
    renderMixtureReport();
  }

  function composition(parts) {
    const values = Object.entries(parts).filter(([, volume]) => volume > 0);
    const total = values.reduce((sum, [, volume]) => sum + volume, 0);
    const wrapper = node('div');
    if (!total) return wrapper;
    const bar = node('div', 'alloy-bar');
    bar.setAttribute('aria-hidden', 'true');
    const legend = node('div', 'alloy-legend');
    for (const [index, [id, volume]] of values.entries()) {
      const share = volume / total * 100, color = metalColor(id, index);
      const segment = node('span');
      segment.style.setProperty('--metal-share', share + '%');
      segment.style.setProperty('--metal-color', color);
      bar.append(segment);
      const line = node('span');
      const dot = node('i');
      dot.style.setProperty('--metal-color', color);
      const facts = node('span', 'alloy-share-facts', metalName(id) + ' · ' + mb(volume) + ' · ' + percent(share));
      const range = recipe.components.find(component => component.metal === id);
      if (range) facts.append(node('small', '', 'Допуск ' + decimal.format(range.min / 100) + '–' + percent(range.max / 100)));
      line.append(dot, facts);
      legend.append(line);
    }
    wrapper.append(bar, legend);
    return wrapper;
  }

  function renderMixtureReport() {
    const total = totalExisting(), report = $('alloyMixReport');
    $('alloyMixVolume').textContent = total ? mb(total) : '';
    report.replaceChildren();
    if (!reverse) return;
    if ([...mixture.values()].some(value => !validNumber(value))) {
      report.append(node('p', 'alloy-note', 'Введи целый объём каждого металла в мБ.'));
      return;
    }
    if (total > device().capacity) {
      report.append(node('p', 'alloy-note', 'Смесь превышает вместимость на ' + mb(total - device().capacity) + '.'));
      return;
    }
    const result = identifyMixture(alloys, mixtureObject());
    const description = result.kind === 'empty' ? 'Добавь металлы, чтобы проверить состав.'
      : result.kind === 'pure' ? 'Сейчас получится: ' + metalName(result.result) + '.'
      : result.kind === 'alloy' ? 'Сейчас получится: ' + result.matches.map(alloyName).join(' / ') + '.'
      : 'По правилам TFC из этой смеси получится неизвестный металл.';
    report.append(node('p', 'alloy-note', description));
    if (result.kind !== 'empty') report.append(composition(mixtureObject()));
    if (total && isVessel() && !useLiquid()) report.append(node('p', 'alloy-note', 'Для добавления твёрдых предметов к готовому расплаву выбери тигель.'));
  }

  function switchMode(mix) {
    reverse = mix;
    invalidate();
    $('alloyPlanTab').setAttribute('aria-pressed', String(!mix));
    $('alloyMixTab').setAttribute('aria-pressed', String(mix));
    if (mix) $('alloyMixture').open = true;
    renderControls();
    renderMixtureReport();
  }

  function renderLists(parent, name, values, format, empty) {
    parent.append(node('h4', 'alloy-subtitle', name));
    if (!values.length) { parent.append(node('p', 'alloy-hint', empty)); return; }
    const list = node('div', 'alloy-list');
    for (const row of values) {
      const line = node('div', 'alloy-result-row');
      line.append(node('span', '', itemIndex.has(row.id) ? itemName(itemIndex.get(row.id)) : metalName(row.id)), node('strong', '', format(row)));
      list.append(line);
    }
    parent.append(list);
  }

  function gapText(solution) {
    if ($('alloyMode').value === 'max') return '';
    if (!solution.gap) return 'Точный объём';
    return solution.gap > 0 ? 'Излишек ' + mb(solution.gap) : 'Не хватает ' + mb(-solution.gap) + ' до цели';
  }

  function renderSolution() {
    const solution = solutions[selected];
    const buttons = solutions.map((option, index) => {
      const el = button(number.format(option.total) + ' мБ · ' + number.format(option.items) + ' шт.', () => {
        selected = index;
        $('alloyFeedback').textContent = '';
        renderSolution();
        $('alloyOptions').children[index].focus({preventScroll: true});
      });
      el.setAttribute('aria-pressed', String(index === selected));
      el.setAttribute('aria-label', 'Вариант ' + (index + 1) + ' · ' + mb(option.total) + ' · ' + option.items + ' предметов');
      return el;
    });
    $('alloyOptions').replaceChildren(...buttons);
    const body = $('alloyResultBody');
    const summary = [gapText(solution)];
    if (recipe.ingot) {
      const whole = Math.floor(solution.total / ingotVolume), rest = solution.total % ingotVolume;
      const label = {one: 'полный слиток', few: 'полных слитка', many: 'полных слитков'}[plurals.select(whole)];
      summary.push(number.format(whole) + ' ' + label + (rest ? ' · остаток ' + mb(rest) : ''));
    }
    if (isVessel()) summary.push(solution.slots + ' из ' + device().slots + ' ячеек');
    if ($('alloyMode').value === 'economy') {
      const chosen = $('alloyExpensive').value;
      summary.push(metalName(chosen) + ' · добавить ' + mb((solution.parts[chosen] || 0) - (mixture.get(chosen) || 0)));
    }
    body.replaceChildren(node('p', 'alloy-volume', mb(solution.total)),
      node('p', 'alloy-note', summary.filter(Boolean).join(' · ')), composition(solution.parts));
    if (mixture.get(recipe.result) > 0) {
      body.append(node('p', 'alloy-note', 'Готовый сплав входит в общий объём. Допустимые доли рассчитаны по остальным компонентам.'));
    }
    if (useLiquid()) {
      renderLists(body, 'Добавить расплава', solution.additions, row => mb(row.volume), 'Добавлять расплав не требуется.');
    } else {
      renderLists(body, 'Переплавить', solution.additions, row => '×' + number.format(row.count) + ' · ' + mb(row.volume),
        'Добавлять предметы не требуется.');
      renderLists(body, 'Останется в запасах', solution.leftover, row => number.format(row.count) + ' шт.', 'Запасы не указаны.');
    }
  }

  function showResult(result, preferred) {
    const explain = {
      overflow: () => 'В оборудовании уже ' + mb(result.details.fixed) + ' при вместимости ' + mb(result.details.capacity) + '.',
      foreign: () => 'Из этой смеси нельзя получить выбранный сплав добавлением. В расплаве есть посторонние компоненты: ' +
        result.details.foreign.map(metalName).join(', ') + '.',
      temperature: () => 'Выбранный сплав плавится при ' + number.format(result.details.resultTemperature) +
        ' °C. Ямная печь достигает ' + number.format(result.details.temperature) + ' °C.',
      missing: () => 'Не хватает компонентов: ' + result.details.metals.map(metalName).join(', ') + '. Добавь их в запасы или расплав.',
      constraints: () => 'Из этих запасов нельзя составить партию, которая одновременно укладывается в интервалы долей и вместимость оборудования.',
    };
    const hints = {
      'target-over-capacity': 'Цель больше вместимости одной партии. Показаны доступные партии в пределах ёмкости.',
      'liquid-vessel': 'В сосуде уже есть расплав. Для добавления твёрдых предметов выбери тигель.',
      excluded: 'Часть предметов не подходит для загрузки в сосуд при выбранных условиях.',
    };
    $('alloyResultNotes').replaceChildren(...(result.notes || []).map(note => node('p', 'alloy-note', hints[note])));
    solutions = result.solutions;
    selected = Math.min(preferred || 0, solutions.length - 1);
    if (!solutions.length) {
      status([explain[result.reason]?.() || 'Допустимая смесь не найдена.', ...(result.notes || []).map(note => hints[note])].filter(Boolean).join(' '));
      return;
    }
    status('Расчёт завершён.');
    $('alloyResults').hidden = false;
    renderSolution();
  }

  function run(preferred = 0) {
    invalidate();
    const max = $('alloyMode').value === 'max';
    const target = max ? 1 : $('alloyTarget').valueAsNumber * units();
    if (!validNumber(target, 1) || [...mixture.values(), ...inventory.values()].some(value => !validNumber(value))) {
      status('Введи целые значения от 0 до 1 000 000. Целевой объём должен быть больше нуля.');
      return;
    }
    try {
      const worker = new Worker(new URL('./worker.mjs', import.meta.url), {type: 'module'});
      requestWorker = worker;
      $('alloyRun').disabled = true;
      $('alloyCancel').hidden = false;
      status('Подбираю допустимые варианты…');
      worker.onmessage = ({data: reply}) => {
        if (requestWorker !== worker) return;
        stop();
        if (reply.error) { status(reply.error); return; }
        showResult(reply.result, preferred);
      };
      worker.onerror = () => {
        if (requestWorker !== worker) return;
        stop();
        status('Модуль расчёта недоступен. Обнови страницу.');
      };
      worker.postMessage({recipe, equipment: device(), request: {
        existing: mixtureObject(),
        stock: useLiquid() ? recipe.components.map(({metal}) =>
          ({id: metal, metal, count: device().capacity, volume: 1, liquid: true}))
          : [...inventory].map(([id, count]) => ({...itemIndex.get(id), count})),
        mode: $('alloyMode').value, target, expensive: $('alloyExpensive').value,
        resultTemperature: metals[recipe.result]?.temperature,
      }});
    } catch {
      stop();
      status('Браузер не смог запустить модуль расчёта.');
    }
  }

  function config() {
    return {recipe: recipe.id, equipment: $('alloyEquipment').value, mode: $('alloyMode').value,
      target: $('alloyTarget').valueAsNumber || 1, unit: $('alloyUnit').value, expensive: $('alloyExpensive').value,
      mixture: [...mixture], inventory: [...inventory], reverse, addition: $('alloyAdditionKind').value, option: selected};
  }
  function persist(next) {
    try {
      localStorage.setItem(savedKey, JSON.stringify(next));
      saved = next;
      renderSaved();
      return true;
    } catch {
      $('alloyFeedback').textContent = 'Браузер не сохранил расчёт.';
      return false;
    }
  }
  function renderSaved() {
    $('alloySavedCount').textContent = saved.length;
    $('alloySaved').replaceChildren(...saved.map((plan, index) => {
      const row = node('div', 'alloy-result-row');
      const actions = node('div', 'alloy-actions');
      const deleteButton = button('×', () => persist(saved.filter((_, i) => i !== index)));
      deleteButton.setAttribute('aria-label', 'Удалить расчёт ' + plan.name);
      actions.append(button('Открыть', () => restore(plan.config)), deleteButton);
      row.append(node('span', '', plan.name), actions);
      return row;
    }));
    if (!saved.length) $('alloySaved').append(node('p', 'alloy-hint', 'Здесь появятся сохранённые расчёты.'));
  }
  function restore(state) {
    const item = alloyIndex.get(state.recipe);
    if (!item || !Object.hasOwn(equipment, state.equipment)) return;
    inventory.clear();
    mixture.clear();
    for (const [id, value] of Array.isArray(state.inventory) ? state.inventory : []) {
      if (itemIndex.has(id) && validNumber(value)) inventory.set(id, value);
    }
    for (const [id, value] of Array.isArray(state.mixture) ? state.mixture : []) {
      if (Object.hasOwn(metals, id) && validNumber(value)) mixture.set(id, value);
    }
    $('alloyEquipment').value = state.equipment;
    $('alloyMode').value = state.mode;
    $('alloyUnit').value = state.unit;
    $('alloyTarget').value = state.target;
    $('alloyAdditionKind').value = state.addition === 'stock' ? 'stock' : 'liquid';
    switchMode(state.reverse);
    selectRecipe(item);
    $('alloyExpensive').value = state.expensive;
    renderMixture();
    if (mixture.size) $('alloyMixture').open = true;
    run(state.option);
  }

  $('alloySearch').oninput = () => renderCatalog();
  $('alloyPlanTab').onclick = () => switchMode(false);
  $('alloyMixTab').onclick = () => switchMode(true);
  $('alloyAdditionKind').onchange = () => { invalidate(); renderControls(); renderMixtureReport(); };
  $('alloyMode').onchange = () => { invalidate(); renderControls(); };
  $('alloyEquipment').onchange = () => { invalidate(); renderControls(); renderPicker(); renderStock(); renderMixtureReport(); };
  $('alloyUnit').onchange = $('alloyExpensive').onchange = $('alloyTarget').oninput = invalidate;
  $('alloyStockMetal').onchange = $('alloyItemSearch').oninput = renderPicker;
  $('alloyMixAdd').onclick = () => {
    const id = $('alloyMixMetal').value;
    if (!mixture.has(id)) { mixture.set(id, 0); invalidate(); }
    renderMixture(id);
  };
  $('alloyAddStock').onclick = () => {
    const id = $('alloyStockItem').value;
    if (!itemIndex.has(id) || inventory.has(id)) return;
    inventory.set(id, 0);
    invalidate();
    renderStock(id);
    renderPicker();
  };
  $('alloyForm').onsubmit = event => { event.preventDefault(); run(); };
  $('alloyCancel').onclick = () => { stop(); status('Расчёт остановлен.'); };
  $('alloySave').onclick = () => {
    const solution = solutions[selected];
    if (!solution) return;
    const next = [{name: alloyName(recipe) + ' · ' + mb(solution.total), time: Date.now(), config: config()}, ...saved].slice(0, listLimit);
    if (persist(next)) $('alloyFeedback').textContent = 'Расчёт сохранён.';
  };
  $('alloyCopy').onclick = async () => {
    const solution = solutions[selected];
    if (!solution) return;
    const text = [alloyName(recipe) + ' · ' + mb(solution.total), gapText(solution),
      ...Object.entries(solution.parts).filter(([, volume]) => volume > 0).map(([id, volume]) => metalName(id) + ' — ' + mb(volume)),
      useLiquid() ? 'Добавить расплава' : 'Переплавить',
      ...solution.additions.map(row => row.liquid ? metalName(row.id) + ' — ' + mb(row.volume) : itemName(itemIndex.get(row.id)) + ' ×' + row.count),
      'Остаток', ...solution.leftover.map(row => itemName(itemIndex.get(row.id)) + ' ×' + row.count),
    ].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      $('alloyFeedback').textContent = 'Расчёт скопирован.';
    } catch {
      window.prompt('Скопируй расчёт', text);
    }
  };

  selectRecipe(recipe);
  renderMixture();
  renderSaved();
  return {
    select(id) {
      const item = alloyIndex.get(id);
      if (item) { $('alloySearch').value = ''; selectRecipe(item); }
    },
    restore
  };
}
