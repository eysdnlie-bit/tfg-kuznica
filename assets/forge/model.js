const FORGE_LIMIT=150;
const FORGE_RULE_SLOTS={any:[0,1,2],not:[0,1],last:[2],second:[1],third:[0]};

function canonicalForgeId(id){
  return Object.hasOwn(forgeCatalogData.aliases,id)?forgeCatalogData.aliases[id]:id;
}

function valid(history,rules){
  // Each TFC rule independently checks the last three steps.
  return rules.every(([action,order])=>FORGE_RULE_SLOTS[order]?.some(slot=>history[slot]===action));
}

function solve(start,target,rules,history){
  // The position and last three action types fully determine the search state.
  const types=['',...new Set(A.map(([, ,type])=>type))];
  const base=types.length,tailSize=base**2,historyCount=base**3;
  const encode=steps=>steps.reduce((code,type)=>code*base+types.indexOf(type),0);
  const decode=code=>[types[Math.floor(code/tailSize)],types[Math.floor(code/base)%base],types[code%base]];
  const steps=A.map(([,delta,type])=>[delta,types.indexOf(type)]);
  const initial=start*historyCount+encode(history);
  const parents=new Int32Array((FORGE_LIMIT+1)*historyCount).fill(-1);
  const actions=new Uint8Array(parents.length);
  const queue=new Int32Array(parents.length);
  queue[0]=initial;
  parents[initial]=initial;
  let count=1;
  // Breadth-first order makes the first valid match the shortest plan.
  for(let index=0;index<count;index++){
    const state=queue[index];
    const position=Math.floor(state/historyCount),recent=state%historyCount;
    if(position===target&&valid(decode(recent),rules)){
      const path=[];
      for(let step=state;step!==initial;step=parents[step])path.push(actions[step]);
      return path.reverse();
    }
    for(let action=0;action<steps.length;action++){
      const [delta,type]=steps[action];
      const nextPosition=position+delta;
      if(nextPosition<0||nextPosition>FORGE_LIMIT)continue;
      const next=nextPosition*historyCount+(recent%tailSize)*base+type;
      if(parents[next]!==-1)continue;
      parents[next]=state;
      actions[next]=action;
      queue[count++]=next;
    }
  }
  return null;
}

function planReachesTarget(start,target,rules,history,path){
  if(!Number.isInteger(start)||start<0||start>FORGE_LIMIT)return false;
  let position=start;
  let lastSteps=history.slice();
  for(const action of path){
    if(!A[action])return false;
    const [,delta,type]=A[action];
    position+=delta;
    if(position<0||position>FORGE_LIMIT)return false;
    lastSteps=[lastSteps[1],lastSteps[2],type];
  }
  return position===target&&valid(lastSteps,rules);
}

function md5Seed(text){
  const bytes=new TextEncoder().encode(text);
  const padded=new Uint8Array(Math.ceil((bytes.length+9)/64)*64);
  const buffer=new DataView(padded.buffer);
  padded.set(bytes);
  padded[bytes.length]=128;
  buffer.setBigUint64(padded.length-8,BigInt(bytes.length)*8n,true);
  let hash=[0x67452301,0xefcdab89,0x98badcfe,0x10325476];
  const shifts=[[7,12,17,22],[5,9,14,20],[4,11,16,23],[6,10,15,21]];
  for(let offset=0;offset<padded.length;offset+=64){
    let [a,b,c,d]=hash;
    for(let i=0;i<64;i++){
      const round=i>>4;
      const word=[i,(5*i+1)%16,(3*i+5)%16,(7*i)%16][round];
      const value=[(b&c)|(~b&d),(d&b)|(~d&c),b^c^d,c^(b|~d)][round];
      const step=(a+value+Math.floor(Math.abs(Math.sin(i+1))*2**32)+buffer.getUint32(offset+4*word,true))|0;
      const shift=shifts[round][i%4];
      [a,b,c,d]=[d,(b+((step<<shift)|(step>>>(32-shift))))|0,b,c];
    }
    const updated=[a,b,c,d];
    hash=hash.map((value,i)=>(value+updated[i])|0);
  }
  const digest=new DataView(new ArrayBuffer(16));
  hash.forEach((value,i)=>digest.setUint32(i*4,value,true));
  return [digest.getBigUint64(0),digest.getBigUint64(8)];
}

const uint64=value=>BigInt.asUintN(64,value);
const rotateLeft=(value,bits)=>uint64((value<<bits)|(value>>(64n-bits)));

function mix64(value){
  value=uint64((value^(value>>30n))*0xbf58476d1ce4e5b9n);
  value=uint64((value^(value>>27n))*0x94d049bb133111ebn);
  return value^(value>>31n);
}

function xoroshiro(a,b){
  if(!(a|b)){
    a=0x9e3779b97f4a7c15n;
    b=0x6a09e667f3bcc909n;
  }
  return ()=>{
    const result=uint64(rotateLeft(uint64(a+b),17n)+a);
    const mixed=a^b;
    a=uint64(rotateLeft(a,49n)^mixed^(mixed<<21n));
    b=rotateLeft(mixed,28n);
    return result;
  };
}

function seedTarget(seed,id){
  // AnvilRecipe.computeTarget uses Minecraft's forkPositional().fromHashOf(id).
  const seedBits=uint64(BigInt(seed)^0x6a09e667f3bcc909n);
  const worldRandom=xoroshiro(mix64(seedBits),mix64(uint64(seedBits+0x9e3779b97f4a7c15n)));
  const [a,b]=md5Seed(canonicalForgeId(id));
  const recipeRandom=xoroshiro(a^worldRandom(),b^worldRandom());
  const range=74n;
  const threshold=(1n<<32n)%range;
  let product;
  do{
    product=(recipeRandom()&0xffffffffn)*range;
  }while((product&0xffffffffn)<threshold);
  return 40+Number(product>>32n);
}
