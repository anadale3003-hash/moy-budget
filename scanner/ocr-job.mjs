export async function recognizeWithWorker(createWorker, canvas, {signal, timeoutMs=75000}={}) {
  let worker, timer, finished=false;
  let rejectJob;
  const interruption=new Promise((_,reject)=>{rejectJob=reject;});
  const abort=()=>rejectJob(new Error('Распознавание отменено.'));
  const terminate=instance=>{void Promise.resolve().then(()=>instance.terminate()).catch(()=>{});};
  if(signal?.aborted)throw new Error('Распознавание отменено.');
  signal?.addEventListener('abort',abort,{once:true});
  timer=setTimeout(()=>rejectJob(new Error('Истекло время распознавания.')),timeoutMs);
  try{
    const recognition=Promise.resolve().then(()=>createWorker(error=>rejectJob(new Error(String(error)))))
      .then(instance=>{
        if(finished){terminate(instance);return;}
        worker=instance;
        return worker.recognize(canvas);
      });
    return await Promise.race([recognition,interruption]);
  }finally{
    finished=true;
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    if(worker)terminate(worker);
  }
}
