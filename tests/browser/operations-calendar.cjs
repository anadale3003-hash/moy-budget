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
  const body = await readFile(path.join(root,file));
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
  res.end(body);
 }catch{res.writeHead(404);res.end();}
});
const expense=(id,date,amount)=>({id,date,amount,category:'family',type:'Продукты',note:id});
const fixture={
 welcomeSeen:true,theme:'Midnight Blue',showFamilySplit:false,showCreditTab:true,
 months:{},weights:{family:50,utilities:10,savings:15,other:25},expenseTypes:{family:['Продукты']},startBalances:{date:'2025-12-01',balances:{family:9000},mortgage:0},
 expenses:[expense('До диапазона','2025-12-30',777),expense('Первый день','2025-12-31',10.19),
  expense('Второй день','2026-01-01',20.11),expense('Третий день','2026-01-02',30.32),expense('После диапазона','2026-01-03',999)],
 extraIncomes:[{id:'cashback',date:'2026-01-01',amount:1.55,source:'Кэшбэк',destination:'family'}],
 receipts:[{id:'2025-12-salary',date:'2025-12-31',month:'2025-12',amount:100.01,type:'salary',amounts:{family:100.01}}],
 transfers:[{id:'transfer1',date:'2026-01-02',from:'family',to:'other',amount:45.22},
  {id:'transfer-linked',date:'2026-01-01',from:'other',to:'family',amount:11.44,wifeMoveId:'wife1'}],
 wifeMoves:[{id:'wife1',date:'2026-01-01',source:'other',amount:11.44}]
};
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
  await page.addInitScript(data=>{
   if(!localStorage.getItem('my-budget-v1'))localStorage.setItem('my-budget-v1',JSON.stringify(data));
  },fixture);
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  const readBudget=()=>page.evaluate(()=>localStorage.getItem('my-budget-v1'));
  const original=await readBudget();
  // 9000 + 101.56 - 777 - 60.62. Tomorrow's purchase is outside the actual balance.
  assert.match(await page.locator('#heroAll').textContent(),/8\s263,94/);
  assert.match(await page.locator('#analyticsTotal').textContent(),/1\s049,43/);
  assert.match(await page.locator('#analyticsIncomeTotal').textContent(),/1,55/);
  await page.locator('.tab[data-go=expense]').click();
  const expenses=page.locator('#expenseHistoryPanel');
  await expenses.locator(':scope > summary').click();
  const opener=page.locator('#historyPeriodMenu > summary');
  // Wait for the native details toggle handler to initialize the calendar.
  // On reopen the previous day's buttons can already be visible before toggle.
  const openPeriod=async()=>{
   await opener.evaluate(el=>{
    window.periodReady=new Promise(resolve=>{
     const menu=el.parentElement;
     const ready=()=>{if(menu.open){menu.removeEventListener('toggle',ready);resolve(true);}};
     menu.addEventListener('toggle',ready);
    });
   });
   await opener.click();
   await page.waitForFunction(()=>window.periodReady);
  };
  const calendar=page.getByRole('group',{name:'Период истории'});
  assert.equal(await page.locator('#historyFilterOpen').count(),0);
  const apply=()=>calendar.getByRole('button',{name:'Применить'}).click();
  const day=date=>calendar.locator('[data-day="'+date+'"]');
  const summary=page.locator('#historyFilterSummary');
  const totals=async (range,expense,income,count)=>{
   assert.equal(await opener.textContent(),range);
   assert.match(await summary.locator('#historyFilterExpenses').textContent(),new RegExp(expense+'\\s*₽'));
   assert.match(await summary.locator('#historyFilterIncome').textContent(),new RegExp(income+'\\s*₽'));
   assert.equal(await summary.locator('#historyFilterCount').textContent(),'Операций '+count);
  };
  await openPeriod();
  await page.locator('#historyPeriodMenu #historyDatePicker').waitFor({state:'visible'});
  assert(await calendar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await day('2026-01-02').click();
  await apply();
  await totals('02.01.2026','30,32','0,00',2);
  await openPeriod();
  await calendar.getByRole('button',{name:'Предыдущий месяц'}).click();
  await day('2025-12-31').click();
  await calendar.getByRole('button',{name:'Следующий месяц'}).click();
  await day('2026-01-02').click();
  for(const date of ['2026-01-01','2026-01-02'])assert.equal(await day(date).getAttribute('aria-pressed'),'true');
  await calendar.getByRole('button',{name:'Предыдущий месяц'}).click();
  assert.equal(await day('2025-12-31').getAttribute('aria-pressed'),'true');
  assert.equal(await day('2025-12-30').getAttribute('aria-pressed'),'false');
  await apply();
  await totals('31.12.2025 — 02.01.2026','60,62','101,56',7);
  assert.equal(await page.locator('#expenseList .transaction').count(),3);
  assert.equal(await page.locator('#transferList .transaction').count(),2);
  assert.equal(await page.locator('#incomeList .transaction').count(),2);
  assert.equal(await readBudget(),original);
  const statistics=await page.locator('#operationsMonthName').textContent();
  await page.locator('#operationsMonthPrev').click();
  assert.notEqual(await page.locator('#operationsMonthName').textContent(),statistics);
  await totals('31.12.2025 — 02.01.2026','60,62','101,56',7);
  assert.deepEqual(JSON.parse(await readBudget()).expenses,fixture.expenses);
  await openPeriod();
  await calendar.getByLabel('Год').fill('2024');
  await calendar.getByLabel('Год').press('Tab');
  await calendar.getByLabel('Месяц',{exact:true}).selectOption('1');
  await day('2024-02-29').click();
  await apply();
  await totals('29.02.2024','0,00','0,00',0);
  assert.match(await page.locator('#expenseList').textContent(),/Нет расходов/);
  const quick=[['Вчера','01.01.2026'],['Текущая неделя','29.12.2025 — 04.01.2026'],['Текущий месяц','01.01.2026 — 31.01.2026'],['Сегодня','02.01.2026']];
  for(const [label,range] of quick){
   await openPeriod();await calendar.getByRole('button',{name:label}).click();await apply();
   assert.equal(await opener.textContent(),range);
  }
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('budget:manual-operation-open',{detail:'expense'})));
  await page.locator('#expenseAmount').fill('0.08');
  await page.locator('#expenseCategory').selectOption('family');
  await page.locator('#expenseType').selectOption({label:'Продукты'});
  await page.locator('#expenseForm button[type=submit]').click();
  await totals('02.01.2026','30,40','0,00',3);
  const stored=JSON.parse(await readBudget()).expenses.at(-1);
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#expenseList [data-del="'+stored.id+'"]').click();
  await totals('02.01.2026','30,32','0,00',2);
  assert.deepEqual(JSON.parse(await readBudget()).expenses,fixture.expenses);
  await openPeriod();
  await calendar.getByRole('button',{name:'Сбросить'}).click();
  assert(await summary.isHidden());
  assert.equal(await page.locator('#expenseList .transaction').count(),5);
  for(const id of ['incomeHistoryPanel','transferHistoryPanel']){
   const panel=page.locator('#'+id);
   await panel.locator(':scope > summary').click();
   await page.locator('#historyPeriodMenu > summary').click();
   await page.locator('#historyPeriodMenu #historyDatePicker').waitFor({state:'visible'});
   await panel.getByLabel('Порядок сортировки').selectOption('asc');
   await page.locator('#historyPeriodMenu > summary').click();
  }
  const savings=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  savings.on('pageerror',error=>errors.push(error.message));
  await savings.clock.setFixedTime(new Date('2026-01-02T12:00:00+03:00'));
  await savings.addInitScript(data=>localStorage.setItem('my-budget-v1',JSON.stringify(data)),{
   ...fixture,receipts:[],wifeMoves:[],extraIncomes:[],showFamilySplit:true,
   startBalances:{date:'2025-12-01',balances:{family:100,savings:29}},
   ladder:{reserve:0,included:false},purposes:[{id:'g',name:'Цель',start:29,target:100}],
   expenses:[expense('one','2025-12-01',1.29),expense('two','2026-01-01',1)],
   transfers:[{id:'r',from:'family',to:'reserve',date:'2026-01-01',amount:10}]
  });
  await savings.goto(origin,{waitUntil:'domcontentloaded'});
  assert.match(await savings.locator('#heroAll').textContent(),/126,71/);
  assert.match(await savings.locator('#heroTotal').textContent(),/87,71/);
  assert.match(await savings.locator('#goalBalances').textContent(),/29%/);
  savings.once('dialog',dialog=>dialog.accept());
  await savings.evaluate(()=>{
   document.getElementById('wifeTransferSource').value='family';
   document.getElementById('wifeTransferAmount').value='0.29';
   document.getElementById('wifeTransferForm').requestSubmit();
  });
  assert.equal(await savings.evaluate(()=>JSON.parse(localStorage.getItem('my-budget-v1')).wifeMoves.at(-1).amount),0.29);
  assert.match(await savings.locator('#heroAll').textContent(),/126,71/);
  assert.deepEqual(errors,[]);
  console.log('History calendar: inclusive range, cross-year navigation, quick periods, live totals, reset and read-only filtering passed');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.close());
