const assert=require('node:assert/strict');
const { chromium,webkit }=require(process.env.SCENARIO_PLAYWRIGHT||'playwright');
const { createServer }=require('node:http');
const { readFile }=require('node:fs/promises');
const { execFileSync }=require('node:child_process');
const path=require('node:path');

const source=path.resolve(__dirname,'../..');
const root=process.env.SCENARIO_ROOT||source;
const previousRef=process.env.SCENARIO_PREVIOUS_REF;
const previous=new Map(previousRef?['index.html','sw.js','decision-plan.js','version.json'].map(name=>
 [name,execFileSync('git',['show',previousRef+':'+name],{cwd:source,maxBuffer:8*1024*1024})]):[]);
let usePrevious=!!previousRef;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json'};
const server=createServer(async(req,res)=>{
 const filename=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 try{
  const body=(usePrevious&&previous.get(filename))||await readFile(path.join(root,filename));
  res.writeHead(200,{'Content-Type':types[path.extname(filename)]||'application/octet-stream','Cache-Control':'no-store'});
  res.end(body);
 }catch{res.writeHead(404);res.end();}
});
const future=(n)=>new Date(Date.UTC(2026,11,8+n)).toISOString().slice(0,10);
const budgetKey='my-budget-v1';
const fixture={
 welcomeSeen:true,theme:'Orchid Gold',showFamilySplit:false,showCreditTab:true,
 months:{},weights:{family:50,utilities:10,savings:15,other:25},expenses:[],
 startBalances:{date:'2026-11-01',balances:{family:70000,other:25000,savings:40000},mortgage:2000},
 payDays:{advance:16,salary:1},payFrequency:'once',salaryConfig:{base:100000,mode:'net',taxRate:13},
 expenseTypes:{family:['Продукты']},forecastMinimum:350,ladder:{reserve:10000,included:false},
 debt:10000,reserved:1000,deadline:future(135),mortgageMonthly:0,
 closedLegacy:{mortgage:true,credit:false},
 monthlyBills:[{id:'bill',category:'family',name:'Интернет',cents:100000,firstDue:future(5)},
  {id:'late-bill',category:'family',name:'Дальний платёж',cents:9000000,firstDue:future(90)}],
 incomeSchedules:[{id:'extra',category:'family',name:'Подработка',cents:500000,date:future(7)},
  {id:'late-income',category:'family',name:'Дальний доход',cents:9000000,date:future(90)}],
 calendarPurchases:[{id:'edge',name:'Покупка на 90-й день',date:future(89),cents:123400},
  {id:'late',name:'Покупка после горизонта',date:future(90),cents:999900}]
};
async function run(){
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 const engine=process.env.SCENARIO_BROWSER==='webkit'?webkit:chromium;
 const browser=await engine.launch({executablePath:engine===chromium?process.env.CHROME_BIN:undefined});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  const faults=[];page.on('pageerror',error=>faults.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00+03:00'));
  await page.addInitScript(({key,fixture})=>{
   localStorage.setItem('saldoza-guide-stage','6');
   if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(fixture));
  },{key:budgetKey,fixture});
  await page.goto(origin);
  const readBudget=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),budgetKey);
  const simulate=actions=>page.evaluate(actions=>window.advisorCalendar.calculate(actions),actions);
  if(previousRef){
   await assert.rejects(simulate([]),/Нужен прогноз на 90 дней/);
   await page.evaluate(()=>navigator.serviceWorker.ready);
   await page.waitForFunction(()=>navigator.serviceWorker.controller);
   const before=await readBudget();
   usePrevious=false;
   await page.evaluate(async()=>{
    const reg=await navigator.serviceWorker.getRegistration();
    await reg.update();
   });
   await page.waitForFunction(async()=> (await caches.keys()).some(key=>key.includes('1-5-237-scenario-forecast'))&&
    !(await caches.keys()).some(key=>key.includes('1-5-236-bank-scanner')));
   await page.reload({waitUntil:'domcontentloaded'});
   assert.deepEqual(await readBudget(),before);
  }

  const before=await readBudget();
  const baseline=(await simulate([])).baseline;
  assert.equal(baseline.keys.length,90);
  assert.equal(baseline.keys.at(-1),future(89));
  assert(baseline.events.rows.some(row=>row.name==='Покупка на 90-й день'));
  assert(!baseline.events.rows.some(row=>row.date>=future(90)||row.name.startsWith('Дальний')));
  const stats=(await simulate([])).beforeStats;
  const monthly=kind=>Math.round(baseline.events.rows.filter(r=>kind.includes(r.kind)).reduce((n,r)=>n+(r.grossCents??r.cents),0)/3);
  assert.equal(stats.income,monthly(['income']));
  assert.equal(stats.bills,monthly(['bill','mortgage','credit']));
  assert.equal(stats.living,baseline.daily*30);
  assert.equal(stats.free,stats.income-stats.bills-stats.living-monthly(['purchase']));
  assert(Number.isSafeInteger(stats.savings));

  for(const action of [
   {kind:'salary',base:12000000},{kind:'salary',base:8000000},{kind:'loss'},
   {kind:'source',id:'extra'},{kind:'delay',days:15},{kind:'bonus',amount:120000,date:future(10)},
   {kind:'daily',amount:34000},{kind:'bill',id:'bill',amount:110000},
   {kind:'purchase',amount:42000,date:future(89)},{kind:'payoff',id:'legacy-card',cushion:true},
   {kind:'loan',amount:100000,term:3,payment:35000,first:future(12)},
   {kind:'car',amount:200000,down:100000,running:12000,term:3,payment:35000,first:future(12)}
  ]) assert.equal((await simulate([action])).after.days.length,90,action.kind);
  await assert.rejects(simulate([{kind:'purchase',amount:42000,date:future(90)}]),/Проверь стоимость и дату/);
  // The last-day purchase must affect the closing balance exactly once.
  const purchase=await simulate([{kind:'purchase',amount:42000,date:future(89)}]);
  assert(Number.isSafeInteger(baseline.days.at(-1).balance));
  assert.equal(purchase.after.days.at(-1).balance,baseline.days.at(-1).balance-42000);
  const combined=await simulate([{kind:'delay',days:15},{kind:'source',id:'extra'},{kind:'bill',id:'bill',amount:110000},{kind:'daily',amount:34000}]);
  assert(!combined.after.events.rows.some(row=>row.sourceId==='extra'||row.date>=future(90)));
  assert(combined.after.events.rows.filter(row=>row.billId==='bill').every(row=>row.cents===110000));
  assert.equal(combined.afterStats.living,34000*30);
  assert.deepEqual(await readBudget(),before);

  await page.locator('#homeCalendar').click();
  await page.locator('#calendarOpenForecast').click();
  const days=page.locator('#moneyCalendarDays .calendar-day');
  assert.equal(await days.count(),180);
  await page.locator('#calendarBack').click();
  await page.locator('#calendarOpenScenario').click();
  const host=page.locator('#decisionHost');
  await host.getByRole('button',{name:'Потерять работу',exact:true}).click();
  await host.getByRole('button',{name:'Рассчитать',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#moneyCalendarDays').children.length===90);
  assert(await page.locator('[data-horizon="180"]').isDisabled());
  assert.equal(await page.locator('[data-horizon="90"]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await readBudget(),before);
  await page.locator('#calendarBack').click();
  await page.locator('#calendarOpenForecast').click();
  await page.getByText('Настроить прогноз',{exact:true}).click();
  await page.locator('#calendarPurchaseEditor summary').click();
  await page.locator('#calendarPurchaseName').fill('Новая плановая покупка');
  await page.locator('#calendarPurchaseDate').fill(future(2));
  await page.locator('#calendarPurchaseAmount').fill('321.45');
  await page.locator('#calendarPurchaseForm button[type=submit]').click();
  let current=await readBudget();
  const planned=current.calendarPurchases.find(row=>row.name==='Новая плановая покупка');
  assert.equal(planned.cents,32145);
  assert.deepEqual(current.expenses,before.expenses);
  assert.equal(await days.count(),180);
  assert.equal((await simulate([])).baseline.events.rows.filter(r=>r.name===planned.name).length,1);
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('.calendar-plan-row').filter({hasText:planned.name}).getByRole('button',{name:'Записать расход'}).click();
  current=await readBudget();
  assert(!current.calendarPurchases.some(row=>row.id===planned.id));
  assert.equal(current.expenses.filter(row=>row.id==='purchase-'+planned.id).length,1);
  assert.equal(current.expenses.find(row=>row.id==='purchase-'+planned.id).amount,321.45);
  assert(!(await simulate([])).baseline.events.rows.some(r=>r.name===planned.name));
  await page.reload({waitUntil:'domcontentloaded'});
  assert.equal((await readBudget()).expenses.filter(row=>row.id==='purchase-'+planned.id).length,1);
  assert.deepEqual(faults,[]);
  console.log('180/90-day scenario, monthly stats, combined actions, budget integrity and purchase booking passed'+(previousRef?' after PWA cache upgrade':''));
 }finally{
  await browser.close();
 }
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
