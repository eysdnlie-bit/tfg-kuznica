import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sections,sectionFromHash,sectionHash} from '../assets/ui/navigation.mjs';
import {appearanceDefaults,normalizeAppearance,readAppearance,bindAppearance} from '../assets/ui/preferences.mjs';
import {normalizeQuery,rankEntries,moveSelection} from '../assets/ui/search.mjs';

test('section routes round-trip and leave existing item and multiblock links to the legacy router',()=>{
  for(const [section] of sections)assert.equal(sectionFromHash(sectionHash(section)),section);
  for(const hash of ['#item=gtceu%3Acopper_plate','#multi=electric_blast_furnace','#section=progression','#section=__proto__',''])assert.equal(sectionFromHash(hash),null);
  assert.equal(sectionHash('unknown'),'');
});

test('appearance restores defaults for unsupported settings and unavailable storage',()=>{
  assert.deepEqual(normalizeAppearance({density:'compact',sidebar:'broken',motion:'reduced'}),
    {density:'compact',sidebar:'expanded',motion:'reduced'});
  assert.deepEqual(readAppearance({getItem(){throw Error()}}),appearanceDefaults);
  assert.deepEqual(readAppearance({getItem:()=>'{'}),appearanceDefaults);
});

test('appearance changes survive a new instance and update the CSS and form state',()=>{
  const values=new Map();
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  function mount(){
    const root={dataset:{}};
    const controls=Object.fromEntries(Object.keys(appearanceDefaults).map(field=>[field,new EventTarget()]));
    return {root,controls,appearance:bindAppearance(root,controls,storage)};
  }
  const first=mount();
  first.appearance.set('sidebar','collapsed');
  first.controls.density.value='compact';
  first.controls.density.dispatchEvent(new Event('change'));
  const next=mount();
  assert.equal(next.controls.sidebar.value,'collapsed');
  assert.equal(next.appearance.get('density'),'compact');
  assert.equal(next.root.dataset.density,'compact');
});

test('global search ranks exact IDs and whole product words above partial names and accepts alternate languages',()=>{
  const plate={id:'gtceu:copper_plate',label:'Медь (Пластина)',aliases:['Copper Plate','Медный лист']};
  const chestplate={id:'tfc:copper_chestplate',label:'Медный нагрудник',aliases:['Copper Chestplate']};
  const lead={id:'gtceu:lead_plate',label:'Свинец (Пластина)',aliases:['Lead Plate']};
  const rows=[chestplate,lead,plate];
  assert.equal(rankEntries(normalizeQuery(' PLATE '),rows)[0],plate);
  assert.deepEqual(rankEntries('copper plate',rows),[plate,chestplate]);
  assert.deepEqual(rankEntries('медный лист',rows),[plate]);
  assert.deepEqual(rankEntries('gtceu:lead_plate',rows),[lead]);
  assert.equal(normalizeQuery('ЖЁЛТАЯ'), 'желтая');
});

test('keyboard selection wraps in both directions and tolerates empty results',()=>{
  assert.equal(moveSelection(-1,3,1),0);
  assert.equal(moveSelection(-1,3,-1),2);
  assert.equal(moveSelection(0,3,-1),2);
  assert.equal(moveSelection(2,3,1),0);
  assert.equal(moveSelection(1,0,1),-1);
});
