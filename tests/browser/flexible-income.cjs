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
  const errors=[];page.on('pageerror',error=>{console.error(error);errors.push(error.message)});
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
  const save=async()=>{
   const button=page.locator('#savePayroll');
   await button.scrollIntoViewIfNeeded();
   assert(await button.evaluate(el=>{
    const b=el.getBoundingClientRect(),nav=document.querySelector('.tab[data-go=plan]').getBoundingClientRect();
    return b.top>=0&&b.bottom<=nav.top&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
   }),'Save must be above the bottom navigation and tappable');
   await button.click();
   assert(await button.isHidden());
   assert(await page.locator('#planTable table').isVisible());
  };
  const list=page.locator('#paySchedule');
  await tab('plan');
  assert.match(await page.locator('#monthName').textContent(),/2025/);
  await setup('irregular');
  assert.equal((await read()).payFrequency,'twice');
  await page.locator('#flexHorizon').fill('10');
  await save();
  assert.match(await page.locator('#monthName').textContent(),/2026/);
  assert.match(await page.locator('#planTable').textContent(),/ФактПлан.*Зачислений нет/);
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
  const first=list.locator('.pay-slot').first();
  await page.locator('#postScheduled').click();
  await page.locator('#paySplitAmount').fill('120.11');
  await page.locator('#paySplitForm button[type=submit]').evaluate(b=>{b.click();b.click()});
  assert.equal((await read()).extraIncomes.length,2);
  assert.equal((await plan())[0].date,'2026-01-05');
  // A legacy budget with no explicit mortgage setting defaults to 55,000.
  assert.equal((await read()).extraIncomes.at(-1).amounts.mortgage,120.11);
  assert.equal(await page.evaluate(()=>window.report().opening),1000000);
  assert.equal(await page.evaluate(()=>window.report().events.mortgageReserve),12011);
  assert.match(await page.locator('#heroAll').textContent(),/10\s120,11/);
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
  await tab('plan');await setup('once');await save();
  assert((await plan()).every(r=>r.payroll==='salary'));
  await setup('twice');await save();
  assert((await plan()).some(r=>r.payroll==='advance'));
  const advance=list.locator('.pay-slot').filter({hasText:'Аванс'}).first();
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
  // An irregular receipt is independent of the estimate and of the previous
  // monthly pay mode. One actual row drives the history and both forecasts.
  await setup('irregular');await save();
  assert.match(await page.locator('#postedIncome').textContent(),/Получено за месяц.*0,00/);
  const split=page.locator('#paySplit'),post=split.locator('button[type=submit]');
  const part=id=>split.locator('[data-bucket="'+id+'"]');
  await page.locator('#postIrregular').click();
  await split.locator('#paySplitAmount').fill('5000');
  assert.equal(await split.locator('#splitRisk').textContent(),'');
  assert(await split.locator('#splitEarly').isVisible());
  await split.locator('#splitEarly').click();
  assert.equal(Number(await part('mortgage').inputValue()),5000);
  await part('mortgage').fill('1000');
  await post.click();
  assert.equal((await read()).extraIncomes.length,2);
  await part('family').fill('4000');
  await post.click();
  assert.equal((await read()).extraIncomes.length,3);
  assert.equal(await page.evaluate(()=>window.report().opening),1400000);
  assert.equal(await page.evaluate(()=>window.report().events.mortgageReserve),112011);
  assert.match(await page.locator('#postedIncome').textContent(),/5\s000,00/);
  assert.match(await page.locator('#planTable').textContent(),/4\s000,00.*1\s000,00.*5\s000,00/);
  await page.locator('#postIrregular').click();
  await split.locator('#paySplitAmount').fill('2000');
  // 55,000 / 30 days, rounded up to kopecks, less 120.11 daily and 1,000 irregular already funded.
  assert.equal(await part('mortgage').inputValue(),'713.23');
  await page.locator('#paySplitClose').click();
  const paidId=(await read()).extraIncomes.at(-1).id;
  const posted=page.locator('#payHistory');
  const closeHistory=()=>posted.locator('form button').first().click();
  await page.locator('#flexCard .card-history').click();
  await page.locator('#payMonth').fill('2025-12');
  assert.equal(await posted.locator('.pay-cover').count(),0);
  await page.locator('#payPeriod summary').click();
  await page.locator('#payPeriod [data-history-quick]').first().click();
  await page.locator('#historyFilterApply').click();
  assert.match(await posted.textContent(),/4\s000,00/);
  const irregular=posted.locator('.pay-cover').filter({hasText:'Нерегулярный доход'});
  await irregular.locator('.pay-edit').click();
  await part('mortgage').fill('2000');await part('family').fill('3000');
  page.once('dialog',d=>d.accept());await post.click();
  assert.equal((await read()).extraIncomes.at(-1).id,paidId);
  assert.equal(await page.evaluate(()=>window.report().opening),1300000);
  assert.equal(await page.evaluate(()=>window.report().events.mortgageReserve),212011);
  const scenario=await page.evaluate(()=>window.advisorCalendar.calculate([]));
  assert.equal(scenario.baseline.opening,1300000);

  page.once('dialog',d=>d.dismiss());
  await irregular.locator('.pay-undo').click();
  assert.equal((await read()).extraIncomes.length,3);
  page.once('dialog',d=>d.accept());
  await irregular.locator('.pay-undo').click();
  assert.equal((await read()).extraIncomes.length,2);
  assert.equal(await page.evaluate(()=>window.report().opening),1000000);
  assert.equal(await page.evaluate(()=>window.report().events.mortgageReserve),12011);
  await closeHistory();await tab('plan');
  await setup('once');await save();
  await page.locator('#receiveSalary').click();
  await page.locator('#receiptEntryAmount').fill('60000');
  const payroll=page.locator('#salaryParts input');
  assert.equal(await payroll.evaluateAll(fields=>fields.reduce((n,f)=>n+Math.round(f.value*100),0)),6000000);
  await page.locator('#receiptEntryForm button[type=submit]').click();
  const salary=(await read()).receipts.at(-1);
  assert.equal(salary.type,'salary');
  assert.equal(Object.values(salary.amounts).reduce((s,v)=>s+Math.round(v*100),0),6000000);
  await page.locator('#salaryReceiptNote').click();
  await posted.locator('.pay-edit').click();
  await split.locator('#paySplitAmount').fill('61000.01');
  page.once('dialog',d=>d.accept());await post.click();
  assert.equal((await read()).receipts.at(-1).amount,61000.01);
  assert.equal((await read()).receipts.length,1);
  page.once('dialog',d=>d.accept());
  await posted.locator('.pay-cover').filter({hasText:'Зарплата'}).locator('.pay-undo').click();
  assert.equal((await read()).receipts.length,0);await closeHistory();
  await setup('daily');await save();
  await page.locator('#flexCard .card-history').click();
  page.once('dialog',d=>d.accept());
  await posted.locator('.pay-cover').filter({hasText:'Дневной доход'}).locator('.pay-undo').click();
  assert.equal((await read()).extraIncomes.length,1);
  assert.equal((await plan()).filter(row=>row.date==='2026-01-02').length,1);
  assert.equal(await page.evaluate(()=>window.report().events.mortgageReserve),0);
  await closeHistory();
  await setup('twice');
  await page.locator('#baseSalary').fill('250000');
  page.once('dialog',d=>d.dismiss());
  await page.locator('#payrollSetup > summary').click();
  assert(await page.locator('#savePayroll').isVisible());
  page.once('dialog',d=>d.accept());
  await page.locator('#payrollSetup > summary').click();
  assert.equal((await read()).salaryConfig.base,60000);
  assert.equal((await read()).payFrequency,'daily');
  // Start without a salary. Neither reopening the view nor another edit may
  // be required to refresh the cards after the first Save.
  await page.evaluate(b=>localStorage.setItem('my-budget-v1',JSON.stringify(b)),{
   ...legacy,salaryConfig:{base:0,mode:'gross'},payDays:{advance:16,salary:25},theme:'Orchid Gold'
  });
  await page.setViewportSize({width:375,height:667});
  await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
  assert.match(await page.locator('#salaryReceiptNote').textContent(),/Укажи оклад/);
  await setup('twice');
  for(const [id,value] of Object.entries({baseSalary:250000,salaryTaxRate:15,manualDaysTotal:20,manualDaysFirst:10}))
   await page.locator('#'+id).fill(String(value));
  assert.equal((await read()).salaryConfig.base,0);
  await save();
  for(const type of ['advance','salary'])assert.match(await page.locator('#'+type+'ReceiptNote').textContent(),/106\s250,00/);
  assert.equal((await page.locator('#planTable tr').last().textContent()).match(/106\s250,00/g).length,2);
  assert.equal(await list.locator('.pay-slot summary').filter({hasText:/106\s250,00/}).count(),2);
  assert.deepEqual((await plan()).filter(r=>r.period==='2026-01').map(r=>r.cents),[10625000,10625000]);
  const payrollRules=(await read()).categoryRules;
  await setup('irregular');await save();
  const preferences=page.locator('details').filter({has:page.locator('#categoryRules')}).last();
  await preferences.locator('summary').first().click();
  for(const [id,pct] of [['family',60],['savings',40]]){
   await page.locator('[data-rule="'+id+'"]').click();
   await page.locator('#ruleValue').fill(String(pct));
   await page.locator('#ruleForm button[type=submit]').click();
  }
  await preferences.locator('summary').first().click();
  assert.deepEqual((await read()).categoryRules,payrollRules);
  await page.locator('#postIrregular').click();
  await split.locator('#paySplitAmount').fill('2833.34');
  assert.equal(await part('mortgage').inputValue(),'1833.34');
  assert.equal(await part('family').inputValue(),'600.00');
  assert.equal(await part('savings').inputValue(),'400.00');
  await post.click();
  await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
  assert.equal((await read()).flexPay.rules.savings.value,40);
  assert.match(await page.locator('#planTable').textContent(),/400,00/);
  console.log('Explicit save, discard, mobile clearance, salary cards, table, schedule and forecast passed');
  console.log('Cancellation restores slots, reserves and monthly history');
  console.log('Manual allocation, excess, invalid sum, edit, deletion and payroll preview passed');
  assert.deepEqual(errors,[]);
  console.log('Six income modes, changed, moved, skipped and confirmed slots, retained payroll and balance passed');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
