function forgeInstructionSteps({s,p,r,h}){
  let position=s;
  const steps=p.map((action,index)=>{
    const [name,delta,type]=A[action];
    position+=delta;
    return {number:index+1,action,name,delta,type,position,required:false};
  });
  const tail=[...h.map(type=>({type})),...steps].slice(-3);
  const conditions=r.slice().sort((a,b)=>FORGE_RULE_SLOTS[a[1]].length-FORGE_RULE_SLOTS[b[1]].length);
  for(const [type,order] of conditions){
    const matches=FORGE_RULE_SLOTS[order].map(index=>tail[index]).filter(step=>step?.type===type);
    const step=matches.find(step=>step.required)||matches.at(-1);
    if(step?.number)step.required=true;
  }
  return steps;
}

function forgeInstructionRuns(steps){
  const runs=[];
  for(const step of steps){
    const previous=runs.at(-1);
    if(previous?.[0].action===step.action&&previous[0].required===step.required)previous.push(step);
    else runs.push([step]);
  }
  return runs;
}

function forgeSignedDelta(delta){
  return delta>0?'+'+delta:String(delta);
}

function forgeInstructionText(title,plan){
  const heading=[title,'Позиция '+plan.s+' → '+plan.t,'Всего действий: '+plan.p.length];
  const steps=forgeInstructionSteps(plan).map(({number,name,delta,position,required})=>
    number+'. '+name+' ('+forgeSignedDelta(delta)+') → '+position+(required?' · обязательное':''));
  return [...heading,...steps].join('\n');
}
