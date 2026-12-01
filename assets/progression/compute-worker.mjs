import {loadGraph} from './data.mjs';
import {stateOf} from './graph.mjs';
import {planGoalAsync} from './planner.mjs';
import {searchBook} from './search-index.mjs';
const running=new Set();
self.onmessage=async({data:{id,op,value}})=>{
  if(op==='cancel'){running.delete(id);return}
  running.add(id);
  try{
    let result;
    if(op==='search')result=await searchBook(value.query,()=>!running.has(id));
    else if(op==='route'){
      const graph=await loadGraph();
      if(!running.has(id))return;
      result=await planGoalAsync(graph,stateOf(graph,value.profile),value.goal,()=>!running.has(id));
    }else throw Error('Неизвестный запрос');
    if(running.has(id))self.postMessage({id,result});
  }catch(error){
    if(running.has(id))self.postMessage({id,error:error.message});
  }finally{running.delete(id)}
};
