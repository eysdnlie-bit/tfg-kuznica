let worker,sequence=0,idleTimer;
const pending=new Map();
function scheduleIdle(){
  clearTimeout(idleTimer);
  if(worker&&!pending.size)idleTimer=setTimeout(stopCompute,20000);
}
export function stopCompute(){
  clearTimeout(idleTimer);
  worker?.terminate();
  worker=null;
  for(const task of pending.values())task.reject(new DOMException('Запрос отменён','AbortError'));
}
function open(){
  worker=new Worker(new URL('./compute-worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data:{id,result,error}})=>{
    const task=pending.get(id);
    if(!task)return;
    if(error)task.reject(Error(error));
    else task.resolve(result);
  };
  worker.onerror=event=>{
    for(const task of pending.values())task.reject(Error(event.message||'Ошибка фонового расчёта'));
    stopCompute();
  };
  return worker;
}
export function compute(op,value,signal){
  if(signal?.aborted)return Promise.reject(signal.reason);
  const channel=worker||open(),id=++sequence;
  clearTimeout(idleTimer);
  return new Promise((resolve,reject)=>{
    const abort=()=>{
      channel.postMessage({op:'cancel',id});
      pending.get(id)?.reject(signal.reason);
    };
    function release(){
      signal?.removeEventListener('abort',abort);
      pending.delete(id);
      scheduleIdle();
    }
    pending.set(id,{resolve:result=>{release();resolve(result)},reject:error=>{release();reject(error)}});
    signal?.addEventListener('abort',abort,{once:true});
    channel.postMessage({id,op,value});
  });
}
