const assert = require('node:assert/strict');
const { chromium, webkit } = require(process.env.SCENARIO_PLAYWRIGHT || 'playwright');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname,'../..');
const base = process.env.BANK_PREVIOUS_REF;
const previous = new Map(base ? ['index.html','sw.js','version.json'].map(name=>
 [name,execFileSync('git',['show',base+':'+name],{cwd:root,maxBuffer:8*1024*1024})]) : []);
let usePrevious = !!base, mockOcr=true;

const text = 'Сегодня\nДобросвязь −400\nДобросвязь −1 ₽\nSPAR −664,60 ₽ +6 ₽\nMS402000 Q STORE −2 3902 +23 ₽';
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.png':'image/png'};
const server = createServer(async (req,res)=>{
 const url = new URL(req.url,'http://localhost');
 const file = url.pathname.slice(1)||'index.html';
 try{
  // Exercise the real upload and save flow with a deterministic OCR transcript.
  const body = mockOcr&&url.pathname==='/scanner/vendor/tesseract.min.js'
   ? 'window.Tesseract={createWorker:async()=>({recognize:async()=>({data:{text:'+JSON.stringify(text)+'}}),terminate:async()=>{}})};'
   : (usePrevious&&previous.get(file))||await readFile(path.join(root,file));
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
  res.end(body);
 }catch{res.writeHead(404);res.end();}
});
async function run(){
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const engine=process.env.SCENARIO_BROWSER==='webkit'?webkit:chromium;
 const browser=await engine.launch({executablePath:engine===chromium?process.env.CHROME_BIN:undefined});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  const faults=[];page.on('pageerror',error=>faults.push(error.message));
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-12-11T12:00:00+03:00'));
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const budget=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('my-budget-v1')));
  const opening=page.locator('#openingBalanceForm');
  await page.locator('#firstBudget').click();
  await opening.getByLabel('Семейные нужды').fill('14000');
  await opening.getByRole('button',{name:'Сохранить остатки'}).click();
  if(base){
   await page.waitForFunction(()=>navigator.serviceWorker.controller);
   const before=await budget();
   usePrevious=false;
   await page.evaluate(async()=>{
    const old=navigator.serviceWorker.controller;
    const reg=await navigator.serviceWorker.getRegistration();
    await reg.update();
    if(navigator.serviceWorker.controller===old)
     await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('New service worker did not claim the page')),20000);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});
     });
   });
   const cache=(await readFile(path.join(root,'sw.js'),'utf8')).match(/const CACHE='([^']+)'/)[1];
   await page.waitForFunction(async name=> (await caches.keys()).includes(name)&&
    !(await caches.keys()).some(key=>key.startsWith('family-budget-')&&key!==name),cache);
   await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
   await page.reload({waitUntil:'domcontentloaded',timeout:30000});
   assert.deepEqual(await budget(),before);
  }
  await page.locator('.tab[data-go=expense]').click();
  const picture=await page.evaluate(()=>{
   const c=document.createElement('canvas');c.width=12;c.height=12;
   return c.toDataURL('image/png').split(',')[1];
  });
  const modal=page.getByRole('dialog',{name:'Расходы со скриншота'});
  const upload=async()=>{
   await page.evaluate(()=>document.dispatchEvent(new CustomEvent('budget:manual-operation-open',{detail:'expense'})));
   await page.locator('#scanBankExpense').click();
   await modal.locator('input[type=file]').setInputFiles({name:'bank.png',mimeType:'image/png',buffer:Buffer.from(picture,'base64')});
   await modal.locator('fieldset').nth(3).waitFor();
  };
  await upload();
  const rows=modal.locator('fieldset'), save=modal.getByRole('button',{name:'Сохранить расходы'});
  assert.equal(await rows.count(),4);
  const last=rows.nth(3);
  assert.match(await last.getByRole('alert').textContent(),/Сверь сумму/);
  const first=rows.first(), date=first.getByLabel('Дата'), amount=first.getByLabel('Сумма, ₽');
  await date.fill('');
  await amount.fill('');
  await first.locator('select').selectOption('');
  assert.match(await first.getByRole('alert').textContent(),/Укажи дату.*Введи сумму.*Выбери конверт/);
  await save.click();
  assert(await date.evaluate(el=>document.activeElement===el));
  await date.fill('2026-12-11');
  await amount.fill('400');
  await first.getByRole('checkbox',{name:/Сверил/}).check();
  for(const row of await rows.all())await row.locator('select').selectOption({index:1});
  await save.click();
  assert.equal((await budget()).expenses.length,0);
  const disputed=last.getByLabel('Сумма, ₽');
  await disputed.fill('2390');
  assert(await last.getByText('Сверил сумму со скриншотом').isHidden());
  await disputed.fill('23902');
  assert(await last.getByText('Сверил сумму со скриншотом').isVisible());
  await last.getByRole('button',{name:/Указать 2\s390,00/}).click();
  assert(await last.getByText('Сверил сумму со скриншотом').isHidden());
  assert.equal(await first.getByRole('alert',{includeHidden:true}).textContent(),'');
  assert.match(await modal.getByRole('status').textContent(),/4 · 3\s455,60/);
  await save.evaluate(button=>{button.click();button.click();});
  await modal.waitFor({state:'hidden'});
  assert.deepEqual((await budget()).expenses.map(e=>e.amount),[400,1,664.6,2390]);
  await upload();
  await rows.first().locator('select').selectOption({index:1});
  assert.match(await rows.first().getByRole('alert').textContent(),/уже сохранена/);
  assert(await rows.first().getByText('Это другая покупка').isHidden());
  await rows.first().getByRole('button',{name:'Убрать расход'}).click();
  assert.equal(await rows.count(),3);
  await modal.getByRole('button',{name:'Закрыть'}).click();
  assert.equal((await budget()).expenses.length,4);
  const saved=(await budget()).expenses;
  assert(saved.every(entry=>entry.category==='family'&&entry.type));
  await page.locator('#opsSheet .ops-sheet-close').click();
  const history=page.locator('#expenseHistoryPanel');
  if(!await history.evaluate(el=>el.open))await history.locator('summary').first().click();
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#expenseList [data-del="'+saved.at(-1).id+'"]').click();
  assert.deepEqual((await budget()).expenses.map(entry=>entry.amount),[400,1,664.6]);
  await page.locator('.tab[data-go=analytics]').click();
  assert(await page.locator('#savingsOverview').isVisible());
  assert.deepEqual(faults,[]);
  console.log('Bank review: all validation, corrected total, focus, double-click and same-image duplicate passed');
  mockOcr=false;
  const real=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  real.on('pageerror',error=>faults.push(error.message));
  await real.goto(origin,{waitUntil:'domcontentloaded'});
  await real.locator('.tab[data-go=expense]').click();
  const realModal=real.getByRole('dialog',{name:'Расходы со скриншота'});
  for(const dark of [false,true]){
   // Fixed pixels across platforms: SPAR -664,60 ₽, Q STORE -2 392 ₽,
   // Q STORE -2 390₽ ②. The last line reproduced "-2 3902 П" in Chromium.
   const png=await readFile(path.join(__dirname,'bank-'+(dark?'dark':'light')+'.png'));
   await real.evaluate(()=>document.dispatchEvent(new CustomEvent('budget:manual-operation-open',{detail:'expense'})));
   await real.locator('#scanBankExpense').click();
   await realModal.locator('input[type=file]').setInputFiles({name:'contrast.png',mimeType:'image/png',buffer:png});
   await realModal.locator('fieldset').nth(1).waitFor({timeout:45000});
   assert.equal(await realModal.locator('fieldset').count(),3);
   const third=realModal.locator('fieldset').nth(2);
   const thirdAmount=third.getByLabel('Сумма, ₽');
   if(await thirdAmount.inputValue()!=='2390.00'){
    assert.match(await third.getByRole('alert').textContent(),/сумму/);
    await third.getByRole('button',{name:/Указать 2\s390,00/}).click();
   }
   assert.deepEqual(await realModal.getByLabel('Сумма, ₽').evaluateAll(fields=>fields.map(field=>Number(field.value))),[664.6,2392,2390]);
   await realModal.getByRole('button',{name:'Закрыть'}).click();
  }
  assert.deepEqual(faults,[]);
  console.log('Bundled Tesseract recognized synthetic light and dark images, including genuine trailing 2');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
