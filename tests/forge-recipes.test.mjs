import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';
import {compileFunction} from 'node:vm';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const json=path=>JSON.parse(read(path));
const mirror='emi-data/0.13.18/';
const actionTypes=['hit','hit','hit','draw','punch','bend','upset','shrink'];
const deltas=[-3,-6,-9,-15,2,7,13,16];
const A=deltas.map((delta,i)=>['',delta,actionTypes[i]]);
const {catalog,canonicalForgeId,seedTarget,valid,solve,forgeInstructionSteps,forgeInstructionRuns}=compileFunction(
  read('assets/forge/recipes.js')+read('assets/forge/model.js')+read('assets/forge/instruction.js')+
  'return {catalog:forgeCatalogData,canonicalForgeId,seedTarget,valid,solve,forgeInstructionSteps,forgeInstructionRuns}', ['A']
)(A);
const rows=new Map(catalog.rows.map(row=>[row[0],row]));
const copper='tfc:anvil/copper_wire_cutter_head';
const legacyCopper='gtceu:anvil/copper_wire_cutter_head';
const steel='tfc:anvil/steel_wire_cutter_head';
const oarlock='tfg:anvil/alekiships/oarlock/bronze';

test('the forge catalog covers every 0.13.18 anvil recipe with verified provenance and quantities',()=>{
  const ids=new Set();
  const icons=json(mirror+'forge-icons.json');
  const audit=json('docs/forge-recipe-audit.json');
  const anvilTier=new Map(Object.entries({
    copper:1,bronze:2,bismuth_bronze:2,black_bronze:2,wrought_iron:3,steel:4,
    black_steel:5,red_steel:6,blue_steel:6,vanadium_steel:7,stainless_steel:8,tungsten:9
  }));
  for(const file of readdirSync(new URL('../'+mirror+'shards/',import.meta.url))){
    const shard=json(mirror+'shards/'+file);
    for(const [key,recipe] of Object.entries(shard)){
      if(!key.startsWith('recipes/')||recipe.category!=='tfc:anvil')continue;
      const id=recipe.id.replace(/^toomanyrecipeviewers:\//,'').replace('/',':');
      ids.add(id);
      const row=rows.get(id);
      assert.ok(row,id);
      assert.match(audit.sources[id],/^(KubeJS\/server_scripts\/|.+\.jar\/data\/)/,id);
      const icon=icons.recipes[id];
      assert.equal(icon.emi,recipe.id,id);
      const output=recipe.widgets.find(widget=>widget.role==='output').interaction;
      assert.equal(icon.output.split(/[\[{]/)[0],output.id.split(/[\[{]/)[0],id);
      assert.equal(icon.amount,output.amount??1,id);
      const anvil=icon.anvil;
      const metal=anvil.startsWith('tfg:')?anvil.slice(4,-6):anvil.split('/').at(-1);
      const tier=anvil.startsWith('tfc:rock/anvil/')?0:anvilTier.get(metal);
      assert.equal(row[3],tier,id);
    }
  }
  assert.equal(ids.size,769);
  assert.equal(catalog.version,'0.13.18');
  assert.equal(audit.count,ids.size);
  assert.deepEqual(new Set(rows.keys()),ids);
  assert.equal(catalog.rows.length,ids.size);
  for(const [old,id] of Object.entries(catalog.aliases)){
    assert.ok(!ids.has(old)&&ids.has(id),old);
    assert.equal(canonicalForgeId(old),id);
  }
});

test('all 14 wire cutter heads use a double ingot and end with two hits followed by draw',()=>{
  const wireCutters=catalog.rows.filter(([id])=>id.endsWith('_wire_cutter_head'));
  assert.equal(wireCutters.length,14);
  const icons=json(mirror+'forge-icons.json').recipes;
  for(const [id,,,,,,rules] of wireCutters){
    assert.match(id,/^tfc:anvil\//);
    assert.match(icons[id].input,/double_ingot/);
    assert.equal(icons[id].amount,1);
    assert.deepEqual(rules,[['draw','last'],['hit','second'],['hit','third']]);
  }
});

test('accepts the real world-seed target, including the signed long limits and legacy selections',()=>{
  for(const [seed,copperTarget,steelTarget,oarlockTarget] of [
    ['0',86,54,40],['123456',111,112,61],['-1',102,44,106],
    ['-9223372036854775808',59,80,107],['9223372036854775807',74,70,44]
  ]){
    for(const [id,target] of [[copper,copperTarget],[legacyCopper,copperTarget],[steel,steelTarget],[oarlock,oarlockTarget]]){
      assert.equal(seedTarget(seed,id),target,id+' · '+seed);
    }
  }
});

function gameTarget(seed,id){
  const u64=n=>BigInt.asUintN(64,n);
  function mix(value){
    value=u64((value^(value>>30n))*0xbf58476d1ce4e5b9n);
    value=u64((value^(value>>27n))*0x94d049bb133111ebn);
    return value^(value>>31n);
  }
  const rotate=(value,bits)=>u64(value<<bits)|(value>>(64n-bits));
  function* generator(low,high){
    if(low===0n&&high===0n)[low,high]=[0x9e3779b97f4a7c15n,0x6a09e667f3bcc909n];
    while(true){
      yield u64(rotate(u64(low+high),17n)+low);
      const xor=low^high;
      low=rotate(low,49n)^xor^u64(xor<<21n);
      high=rotate(xor,28n);
    }
  }
  const base=u64(BigInt(seed)^0x6a09e667f3bcc909n);
  const position=generator(mix(base),mix(u64(base+0x9e3779b97f4a7c15n)));
  const hash=createHash('md5').update(id).digest();
  for(const sample of generator(position.next().value^hash.readBigUInt64BE(),position.next().value^hash.readBigUInt64BE(8))){
    const product=(sample&0xffffffffn)*74n;
    if(BigInt.asUintN(32,product)>=2n**32n%74n)return Number(product>>32n)+40;
  }
}

function gameMatches(steps,rules){
  const [last,second,third]=steps.slice().reverse();
  return rules.every(([type,order])=>{
    switch(order){
      case 'last':return last===type;
      case 'second':return second===type;
      case 'third':return third===type;
      case 'any':return [last,second,third].includes(type);
      case 'not':return [second,third].includes(type);
    }
  });
}

test('solves every registered recipe at independently calculated targets from multiple world seeds',()=>{
  for(const seed of ['0','123456','-9223372036854775808']){
    for(const [id,,,,,,rules] of catalog.rows){
      const target=gameTarget(seed,id);
      assert.equal(seedTarget(seed,id),target,id);
      const path=solve(0,target,rules,['','','']);
      assert.ok(path?.length,id);
      let position=0;
      const actions=path.map(action=>{
        position+=deltas[action];
        assert.ok(position>=0&&position<=150,id);
        return actionTypes[action];
      });
      assert.equal(position,target,id);
      assert.ok(gameMatches(actions.slice(-3),rules),id);
    }
  }
});

test('overlapping rules can share a step and position 150 is still valid',()=>{
  const constraints=[['draw','second'],['draw','not'],['hit','last']];
  assert.ok(valid(['','draw','hit'],constraints));
  assert.ok(!valid(['draw','','hit'],constraints));
  assert.deepEqual(solve(120,102,constraints,['','','']),[3,0]);
  assert.deepEqual(solve(134,150,[],['','','']),[7]);
  assert.equal(solve(150,151,[],['','','']),null);
  assert.equal(solve(100,100,[['bend','last'],['draw','last']],['','','']),null);
});


test('instructions preserve each numbered position when repeated actions are grouped',()=>{
  const plan={s:0,p:[7,7,7,0,0,3],r:[['hit','third'],['hit','second'],['draw','last']],h:['','','']};
  const steps=forgeInstructionSteps(plan);
  assert.deepEqual(steps.map(step=>step.position),[16,32,48,45,42,27]);
  assert.deepEqual(steps.filter(step=>step.required).map(step=>step.number),[4,5,6]);
  assert.deepEqual(forgeInstructionRuns(steps).map(run=>run.map(step=>step.number)),[[1,2,3],[4,5],[6]]);
});

test('instructions mark shared rules once and leave matching prior actions in the history',()=>{
  const shared={s:35,p:[3,0],h:['','',''],r:[['draw','second'],['draw','not'],['hit','last']]};
  assert.deepEqual(forgeInstructionSteps(shared).map(step=>step.required),[true,true]);
  const resumed={s:35,p:[3],h:['','hit','hit'],r:[['hit','third'],['hit','second'],['draw','last']]};
  assert.deepEqual(forgeInstructionSteps(resumed).map(step=>[step.number,step.position,step.required]),[[1,20,true]]);
});
