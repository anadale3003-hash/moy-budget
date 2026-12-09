const test=require('node:test');
const assert=require('node:assert/strict');
const job=import('../scanner/ocr-job.mjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('OCR timeout stops worker when recognition hangs',async()=>{
 const {recognizeWithWorker}=await job;
 let terminated=0;
 const worker={recognize:()=>new Promise(()=>{}),terminate:()=>{terminated++;}};
 await assert.rejects(recognizeWithWorker(()=>worker,null,{timeoutMs:20}),/Истекло/);
 await tick();
 assert.equal(terminated,1);
});

test('cancelled worker initialization disposes a late worker',async()=>{
 const {recognizeWithWorker}=await job;
 const controller=new AbortController();
 let created,terminated=0;
 const start=recognizeWithWorker(()=>new Promise(resolve=>{created=resolve;}),null,{signal:controller.signal});
 await tick();
 controller.abort();
 await assert.rejects(start,/отменено/);
 created({recognize:()=>assert.fail('cancelled worker must not recognize'),terminate:()=>{terminated++;}});
 await tick();
 assert.equal(terminated,1);
});

test('worker errors during OCR reject and dispose it',async()=>{
 const {recognizeWithWorker}=await job;
 let terminated=0;
 await assert.rejects(recognizeWithWorker(onError=>({
  recognize(){onError('worker crashed');return new Promise(()=>{});},
  terminate(){terminated++;}
 }),null),/worker crashed/);
 await tick();
 assert.equal(terminated,1);
});
