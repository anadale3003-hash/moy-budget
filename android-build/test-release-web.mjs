import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const key='my-budget-v1';
const firstDay='2026-11-26';
const payday='2026-12-01';
const fixture=(overrides={})=>({
 welcomeSeen:true,showCreditTab:true,payFrequency:'once',payDays:{advance:16,salary:1},
 months:{},weights:{family:50,utilities:7.5,savings:7.5,other:7.5},
 debt:0,reserved:0,mortgageMonthly:0,ladder:{reserve:0,included:false},
 expenses:[],expenseTypes:{family:['Продукты']},salaryConfig:{base:100000,mode:'net',taxRate:13},
 startBalances:{date:'2026-11-01',balances:{family:5000}},...overrides
});
const clock=date=>new Date(date+'T12:00:00+03:00');
const browser=await chromium.launch({executablePath:process.env.SALDOZA_CHROMIUM||undefined,args:['--no-sandbox']});

async function context(initial,viewport={width:360,height:800}){
 const session=await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Moscow',viewport});
 await session.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='https://localhost')return route.abort();
  const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
  try{
   const body=await readFile(new URL('./www/'+name,import.meta.url));
   await route.fulfill({body,contentType:name.endsWith('.html')?'text/html; charset=utf-8':/\.m?js$/.test(name)?'text/javascript; charset=utf-8':undefined});
  }catch {await route.abort();}
 });
 if(initial)await session.addInitScript(({key,initial})=>{
  if(location.origin!=='https://localhost')return;
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(initial));
  localStorage.setItem('saldoza-guide-stage','6');
 },{key,initial});
 return session;
}
const budget=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
async function open(session,date=firstDay,locked=false){
 const page=await session.newPage();
 await page.clock.setFixedTime(clock(date));
 await page.goto('https://localhost/');
 await page.locator('#budgetLockDialog').waitFor({state:locked?'visible':'hidden'});
 return page;
}
async function expense(page,amount){
 await page.locator('.tab[data-go=expense]').click();
 await page.locator('[data-ops-action=expense]').click();
 await page.locator('#smartOperationManual').click();
 await page.locator('#expenseAmount').fill(String(amount));
 await page.locator('#expenseDate').fill(firstDay);
 await page.locator('#expenseCategory').selectOption('family');
 await page.locator('#expenseType').selectOption('Продукты');
 await page.locator('#expenseForm button[type=submit]').click();
}
async function restore(page,data,version=1){
 let dialog;
 page.once('dialog',async event=>{
  dialog=event.type();
  await event.accept();
 });
 await page.locator('#importData').setInputFiles({
  name:'saldoza-test.json',mimeType:'application/json',
  buffer:Buffer.from(typeof data==='string'?data:JSON.stringify({version,data}))
 });
 await page.waitForFunction(()=>document.querySelector('#importData').value==='');
 return dialog;
}
const bill=(cents=500000,firstDue=payday)=>({id:'test-bill',name:'Платёж',category:'family',cents,firstDue});

try{
 // Construct an artificial 1.0 budget. Never commit an exported budget here.
 const migrationDay='2026-12-09';
 const savedV1=fixture({
  payFrequency:'twice',payDays:{advance:15,salary:30},
  salaryConfig:{base:3000,mode:'net',taxRate:13},
  months:{'2026-12':{manualDaysTotal:'20',manualDaysFirst:'10'}},
  usualDailyBudget:50,theme:'Office Light',showFamilySplit:true,
  startBalances:{date:migrationDay,balances:{family:2000,utilities:0,savings:300,other:100}},
  expenseTypes:{family:['Тестовая категория'],utilities:[],savings:[],other:[]},
  expenses:[{id:'sample-expense',date:migrationDay,amount:100,category:'family',type:'Тестовая категория'}],
  extraIncomes:[{id:'sample-income',date:migrationDay,amount:200,source:'Тест',destination:'family'}],
  creditAccounts:[{id:'sample-loan',kind:'loan',name:'Тестовый кредит',icon:'💰',funding:'auto',
   due:'2026-12-20',baseCents:100000,monthlyCents:15000,interestCents:1000,dueDay:20,
   reserveAdjustments:[{date:migrationDay,cents:5000}]}],
  monthlyBills:[{id:'sample-bill',creditAccount:'sample-loan',name:'Тестовый кредит',category:'family',
   cents:15000,totalCents:15000,firstDue:'2026-12-20',principalCents:14000}]
 });
 const upgraded=await context(savedV1);
 const assertMigrated=async page=>{
  const saved=await budget(page);
  for(const field of ['usualDailyBudget','expenses','extraIncomes','startBalances','expenseTypes','creditAccounts','payDays','salaryConfig','theme'])
   assert.deepEqual(saved[field],savedV1[field],field);
  await page.locator('#homeCalendar').click();
  await page.locator('#calendarOpenForecast').click();
  await page.locator('[data-horizon="30"]').click();
  assert.equal(await page.locator('#forecastMinimum').inputValue(),'50');
  // 2200 opening + 3000 payroll - 100 uncovered loan payment - 30 × 50.
  assert.match(await page.locator('#calendarForecastSummary').innerText(),/07\.01\.2027\s+3\s600,00/);
 };
 let upgradePage=await open(upgraded,migrationDay);
 await assertMigrated(upgradePage);
 await upgradePage.close();
 upgradePage=await open(upgraded,migrationDay);
 await assertMigrated(upgradePage);
 await upgraded.close();
 console.log('PASS saved 1.0.0 forecast and budget after upgrade and restart');

 const incomplete=await context({...savedV1,monthlyBills:[]});
 const missingPaymentPage=await open(incomplete,migrationDay);
 await missingPaymentPage.locator('#homeCalendar').click();
 await missingPaymentPage.locator('#calendarOpenForecast').click();
 assert.match(await missingPaymentPage.locator('#moneyCalendarSummary').textContent(),/Укажи срок и сумму платежа/);
 await incomplete.close();

 let session=await context(fixture());
 let page=await open(session);
 const waiting=await open(session,firstDay,true);
 await expense(page,11);
 assert.deepEqual((await budget(waiting)).expenses.map(row=>row.amount),[11]);
 assert.match(await waiting.locator('#budgetLockDialog').textContent(),/в другом окне/);
 await page.close();
 await waiting.locator('#budgetLockDialog').waitFor({state:'hidden'});
 await expense(waiting,22);
 await waiting.reload();
 await waiting.locator('#budgetLockDialog').waitFor({state:'hidden'});
 assert.deepEqual((await budget(waiting)).expenses.map(row=>row.amount),[11,22]);
 await session.close();
 console.log('PASS exclusive editing, automatic handover and durable writes');

 session=await context(fixture({forecastMinimum:0,monthlyBills:[bill(600000,'2026-11-30')]}));
 page=await open(session);
 assert.match(await page.locator('#dailySpendingLimit').textContent(),/0,00/);
 assert.match(await page.locator('#forecastHomeWarning').textContent(),/не хватит.*1\s000,00/);
 await page.close();
 page=await open(session,payday);
 assert.match(await page.locator('#dailySpendingNote').textContent(),/дождись фактического зачисления/);
 await page.locator('.tab[data-go=plan]').click();
 await page.locator('#receiveSalary').click();
 await page.locator('#receiptEntryAmount').fill('100000');
 await page.locator('#receiptEntryForm button[type=submit]').click();
 assert.ok((await budget(page)).receipts.some(receipt=>receipt.amount===100000));
 await page.locator('.tab[data-go=home]').click();
 assert.doesNotMatch(await page.locator('#dailySpendingNote').textContent(),/дождись фактического зачисления/);
 await session.close();
 console.log('PASS payday obligations before receipt, cash deficit and actual salary');

 session=await context(fixture({mortgageMonthly:120000}));
 page=await open(session);
 await page.locator('.tab[data-go=plan]').click();
 assert.match(await page.locator('#planWarnings').textContent(),/Не хватает 20\s000,00.*на ипотеку/);
 assert.match(await page.locator('#planTable tbody tr').last().textContent(),/100\s000,00/);
 await session.close();
 console.log('PASS mortgage deficit visible without over-allocating income');

 session=await context();
 page=await open(session);
 await page.waitForFunction(key=>localStorage.getItem(key),key);
 let current=await budget(page);
 assert.equal(current.categoryRules.utilities.value,0);
 assert.equal(current.ladder.reserve,0);
 assert.equal(current.months['2026-11'].mortgage,0);
 assert.equal(current.expenses.length,0);
 await session.close();

 session=await context(fixture());
 page=await open(session);
 const legacy=fixture({payDays:{advance:15,salary:30}});
 delete legacy.mortgageMonthly;
 delete legacy.ladder;
 assert.equal(await restore(page,legacy),'confirm');
 current=await budget(page);
 assert.equal(current.categoryRules.utilities.value,0);
 assert.equal(current.ladder.reserve,0);
 assert.equal(current.months['2026-11'].mortgage,0);
 assert.deepEqual(current.payDays,{advance:15,salary:30});

 const valid=fixture({mortgageMonthly:55000,ladder:{reserve:150000,included:true},
  startBalances:{date:'2026-11-01',balances:{family:5000},mortgage:5000}});
 assert.equal(await restore(page,valid),'confirm');
 const baseline=await budget(page);
 assert.equal(baseline.mortgageMonthly,55000);
 assert.equal(baseline.ladder.reserve,150000);
 await page.locator('.tab[data-go=card]').click();
 const creditLayout=()=>page.evaluate(()=>['#creditAdd','.credit-history-disclosure'].map(selector=>{
  const el=document.querySelector(selector),r=el.getBoundingClientRect();
  return [r.x,r.y,r.width,r.height].map(value=>Math.round(value*10)/10);
 }));
 await page.waitForTimeout(250);
 const stableLayout=await creditLayout();
 for(let sample=0;sample<6;sample++){
  await page.waitForTimeout(100);
  assert.deepEqual(await creditLayout(),stableLayout,'Credit add button and history must not oscillate');
 }
 await page.locator('.payment-confirm').filter({has:page.locator('#confirmMortgagePayment')}).locator('.credit-wide-button').click();
 await page.locator('#paymentEntryAmount').fill('400');
 await page.locator('#paymentEntryForm button[type=submit]').click();
 await page.reload();
 await page.locator('#budgetLockDialog').waitFor({state:'hidden'});
 assert.deepEqual((await budget(page)).regularPayments.map(row=>row.amount),[400]);
 await page.locator('.tab[data-go=settings]').click();
 await page.locator('details').filter({has:page.locator('#exportData')}).locator('summary').first().click();
 const download=page.waitForEvent('download');
 await page.locator('#exportData').click();
 const exported=await readFile(await (await download).path(),'utf8');
 assert.equal(await restore(page,exported),'confirm');
 const beforeInvalid=await budget(page);
 for(const bad of [
  fixture({startBalances:{date:'2026-11-01',balances:{family:-100}}}),
  fixture({startBalances:{date:'2026-11-01',balances:{family:true}}}),
  fixture({receipts:[{id:'a',date:firstDay,month:'2026-11',amount:11,type:'salary',amounts:{family:-11}}]}),
  fixture({expenses:[1,2].map(amount=>({id:'dupe',date:firstDay,amount,category:'family'}))}),
  fixture({confirmedSavings:{base:0,entries:['bad']}}),
  '{"version":1,"data":{"__proto__":{}}}'
 ]){
  assert.equal(await restore(page,bad),'alert');
  assert.deepEqual(await budget(page),beforeInvalid);
 }
 assert.equal(await restore(page,valid,999),'alert');
 assert.deepEqual(await budget(page),beforeInvalid);
 await session.close();
 console.log('PASS clean and legacy defaults, mortgage reload, backup round-trip and rejection');

 session=await context(fixture());
 page=await open(session);
 await page.evaluate(()=>{
  const setItem=Storage.prototype.setItem;
  window.restoreBudgetWrites=()=>{Storage.prototype.setItem=setItem;};
  Storage.prototype.setItem=function(key,value){
   if(key==='my-budget-v1')throw new DOMException('Test quota','QuotaExceededError');
   return setItem.call(this,key,value);
  };
 });
 const rejectedDialog=page.waitForEvent('dialog').then(dialog=>dialog.accept());
 await expense(page,33);
 await rejectedDialog;
 assert.equal(await page.locator('#expenseAmount').inputValue(),'33');
 assert.equal((await budget(page)).expenses.length,0);
 await page.evaluate(()=>window.restoreBudgetWrites());
 await page.locator('#expenseAmount').fill('44');
 await page.locator('#expenseForm button[type=submit]').click();
 assert.deepEqual((await budget(page)).expenses.map(row=>row.amount),[44]);
 await session.close();
 console.log('PASS failed write retains expense draft, with no phantom expense on retry');

 const existing=fixture({
  gender:'female',theme:'Orchid Gold',showFamilySplit:false,showCreditTab:false,
  payDays:{advance:15,salary:30},
  expenses:[{id:'legacy-expense',date:firstDay,category:'family',type:'Продукты',amount:123.45}],
  transfers:[{id:'legacy-transfer',date:firstDay,from:'family',to:'savings',amount:20}]
 });
 session=await context(existing);
 page=await open(session);
 const migrated=await budget(page);
 for(const field of ['gender','theme','showFamilySplit','showCreditTab','payDays','expenses','transfers','startBalances']){
  assert.deepEqual(migrated[field],existing[field],field);
 }
 await session.close();
 console.log('PASS existing history, migration and preferences');

 const malformed=fixture({expenses:[null]});
 session=await context(malformed);
 page=await open(session,firstDay,true);
 assert.deepEqual(await budget(page),malformed);
 await session.close();
 console.log('PASS malformed stored budget is preserved');

 for(const [width,height,theme] of [[320,640,'Orchid Gold'],[360,800,'Office Light'],[412,915,'Outlook Dusk'],[800,1000,'Office Light']]){
  const count=width===412?10000:1;
  const expenses=Array.from({length:count},(_,i)=>({id:'r'+i,date:firstDay,category:'family',type:'Продукты',amount:0.03}));
  session=await context(fixture({theme,expenses}),{width,height});
  const started=Date.now();
  page=await open(session);
  assert.equal(await page.locator('#themeSelect').inputValue(),theme);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.locator('.tab[data-go=expense]').click();
  if(count>100){
   assert.equal(await page.locator('#expenseCount').textContent(),String(count));
   assert.equal(await page.locator('#expenseList .transaction').count(),100);
   await page.locator('#expenseHistoryPanel').evaluate(el=>{el.open=true;});
   await page.locator('[data-more-expenses]').click();
   assert.equal(await page.locator('#expenseList .transaction').count(),200);
  }
  await page.locator('[data-ops-action=expense]').click();
  const smart=page.locator('#smartOperationDialog');
  await smart.waitFor();
  const smartRect=await smart.boundingBox();
  assert(smartRect.x>=-1&&smartRect.x+smartRect.width<=width+1);
  await page.locator('#smartBankScan').click();
  const scanner=page.getByRole('dialog',{name:'Расходы со скриншота'});
  await scanner.waitFor();
  const scanRect=await scanner.boundingBox();
  assert(scanRect.x>=-1&&scanRect.x+scanRect.width<=width+1);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${width} × ${height} / ${theme} / ${count} expenses: ${Date.now()-started} ms to open bank import`);
  await session.close();
 }
}finally{
 await browser.close();
}
