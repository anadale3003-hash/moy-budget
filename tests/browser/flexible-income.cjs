const assert = require('node:assert/strict');
const { chromium, webkit } = require(process.env.SCENARIO_PLAYWRIGHT || 'playwright');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname,'../..');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json'};
const server = createServer(async (req,res)=>{
 const file = new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 try{
  let body = await readFile(path.join(root,file));
  if(file==='index.html')body=body.toString().replace('setupCompactPanels();initTheme();renderAll();','window.report=prediction;setupCompactPanels();initTheme();renderAll();');
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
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
  page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-01-02T12:00:00+03:00'));
  const legacy={months:{},weights:{family:50,utilities:10,savings:15,other:25},expenses:[],payFrequency:'twice',
   payDays:{advance:16,salary:5},salaryConfig:{base:60000,mode:'net'},startBalances:{date:'2025-12-01',balances:{family:9000},mortgage:0},
   monthlyBills:[{id:'one',category:'family',name:'Связь',firstDue:'2026-01-05',cents:100000}],
   extraIncomes:[{id:'x',date:'2025-12-10',amount:1000,source:'Доход',destination:'family'}]};
  await page.addInitScript(data=>{if(!localStorage.getItem('my-budget-v1'))localStorage.setItem('my-budget-v1',JSON.stringify(data));},legacy);
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('my-budget-v1')));
  const plan=()=>page.evaluate(()=>window.report().events.rows.filter(r=>r.kind==='income'));
  const tab=id=>page.locator('.tab[data-go='+id+']').click();
  const setup=async mode=>{
   await page.locator('#payrollSetup > summary').click();
   await page.locator('#payFrequencySetting').selectOption(mode);
  };
  const save=()=>page.locator('#flexSettings button').click();
  const list=page.locator('#paySchedule');
  await tab('plan');
  await setup('irregular');
  await page.locator('#flexHorizon').fill('10');
  await save();
  assert.equal((await plan()).length,0);
  await tab('home');
  assert.match(await page.locator('#dailySpendingLimit').textContent(),/900,00/);
  await tab('plan');
  await setup('irregular');
  await page.locator('#flexRate').fill('90000');
  await save();
  assert.equal((await plan()).length,0);
  assert.equal(await page.evaluate(()=>window.report().daily),90000);
  await setup('daily');
  await page.locator('#flexRate').fill('100.01');
  await page.locator('#flexStart').fill('2026-01-02');
  await save();
  assert.deepEqual((await plan()).slice(0,2).map(r=>[r.date,r.cents]),[['2026-01-02',10001],['2026-01-05',10001]]);
  const before=await read();
  const sim=await page.evaluate(()=>window.advisorCalendar.calculate([{kind:'delay',days:2},{kind:'bonus',amount:500,date:'2026-01-07'}]));
  assert.equal(sim.after.events.rows.find(r=>r.payroll==='flex').date,'2026-01-04');
  assert.equal(sim.after.days.length,90);
  assert.deepEqual(await read(),before);
  const first=list.locator('details').first();
  await first.locator('summary').click();
  await first.locator('input[type=number]').fill('120.11');
  await first.getByText('Подтвердить поступление').evaluate(b=>{b.click();b.click()});
  assert.equal((await read()).extraIncomes.length,2);
  assert.equal((await plan())[0].date,'2026-01-05');
  assert.equal(await page.evaluate(()=>window.report().opening),1012011);
  await first.locator('summary').click();
  await first.getByText('Пропустить').click();
  assert.equal((await plan())[0].date,'2026-01-06');
  await setup('weekly');
  await page.locator('#flexRate').fill('500');
  await page.locator('#flexWeek').selectOption('5');
  await save();
  assert.deepEqual((await plan()).slice(0,2).map(r=>r.date),['2026-01-02','2026-01-09']);
  await first.locator('summary').click();
  await first.locator('input[type=date]').fill('2026-02-01');
  await first.locator('input[type=number]').fill('600.99');
  await first.getByText('Сохранить план').click();
  assert.equal((await plan()).filter(r=>r.date==='2026-02-01'&&r.cents===60099).length,1);
  assert.equal((await plan())[0].date,'2026-01-09');
  await setup('custom');await save();
  for(const amount of ['10.01','20.02']){
   await first.locator('summary').click();
   await first.locator('input[type=number]').fill(amount);
   await first.locator('button[type=submit]').click();
  }
  assert.deepEqual((await plan()).map(r=>r.cents),[1001,2002]);
  await page.reload({waitUntil:'domcontentloaded'});
  assert.deepEqual((await plan()).map(r=>r.cents),[1001,2002]);
  await tab('plan');await setup('once');
  assert((await plan()).every(r=>r.payroll==='salary'));
  await page.locator('#payFrequencySetting').selectOption('twice');
  assert((await plan()).some(r=>r.payroll==='advance'));
  await page.locator('#payrollSetup > summary').click();
  const advance=list.locator('details').filter({hasText:'Аванс'}).first();
  await advance.locator('summary').click();
  await advance.locator('input[type=date]').fill('2026-01-19');
  await advance.locator('input[type=number]').fill('8500.19');
  await advance.getByText('Сохранить план').click();
  assert((await plan()).some(r=>r.payroll==='advance'&&r.date==='2026-01-19'&&r.cents===850019));
  await advance.locator('summary').click();
  await advance.getByText('Пропустить').click();
  assert(!(await plan()).some(r=>r.payroll==='advance'&&r.period==='2026-01'));
  const final=await read();
  assert.deepEqual(final.payDays,legacy.payDays);
  assert.equal(final.salaryConfig.base,60000);
  assert.deepEqual(final.extraIncomes[0],legacy.extraIncomes[0]);
  assert.deepEqual(errors,[]);
  console.log('Six income modes, changed, moved, skipped and confirmed slots, retained payroll and balance passed');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
