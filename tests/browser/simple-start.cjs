const assert = require('node:assert/strict');
const { chromium } = require(process.env.SCENARIO_PLAYWRIGHT || 'playwright');

const origin = process.env.TEST_ORIGIN || 'http://127.0.0.1:8762';
const budgetKey = 'my-budget-v1';
const readBudget = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), budgetKey);
const go = (page, tab) => page.locator('.tab[data-go="'+tab+'"]').click();

async function run(){
 const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || undefined});
 try{
  const page = await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  const faults = [];
  page.on('pageerror', error => faults.push(error.message));
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00+03:00'));
  const load = () => page.goto(origin,{waitUntil:'domcontentloaded'});
  await load();
  const home = page.locator('#v-home');
  const limit = page.locator('#dailySpendingLimit');
  const start = page.getByRole('button',{name:'Указать текущий остаток'});
  assert(await home.isVisible());
  assert.equal(await page.locator('dialog[open]').count(),0);
  assert.match(await page.locator('#homeBalanceToggle').textContent(),/0,00/);
  assert(await page.locator('#homeRisk').isHidden());
  assert(await limit.isHidden());
  const empty = await readBudget(page);
  assert.equal(empty.startBalances,null);
  for(const key of ['expenses','extraIncomes','receipts','monthlyBills','creditAccounts']){
   assert.equal(empty[key]?.length||0,0,key);
  }
  await start.click();
  const opening = page.locator('#openingBalanceForm');
  await opening.getByLabel('Семейные нужды').fill('12000.25');
  await opening.getByLabel('Накопления').fill('500.75');
  assert.match(await opening.locator('output').textContent(),/12\s501,00/);
  await opening.getByRole('button',{name:'Сохранить остатки'}).click();
  assert(await start.isHidden());
  assert.deepEqual((await readBudget(page)).startBalances.balances,{family:12000.25,utilities:0,savings:500.75,other:0});
  assert.deepEqual((await readBudget(page)).extraIncomes,[]);
  await page.reload({waitUntil:'domcontentloaded'});
  assert.match(await page.locator('#homeBalanceToggle').textContent(),/12\s501,00/);
  const fromEnvelope = async (id,kind) => {
   await page.locator('#envelopes [data-envelope="'+id+'"]').click();
   await page.locator('#envelopeOperations [data-kind="'+kind+'"]').click();
  };
  await fromEnvelope('utilities','income');
  assert.equal(await page.locator('#incomeDestination').inputValue(),'utilities');
  await page.locator('#incomeAmount').fill('300');
  await page.locator('#incomeForm button[type=submit]').click();
  await page.locator('#opsSheet .ops-sheet-close').click();
  await fromEnvelope('family','expense');
  assert.equal(await page.locator('#expenseCategory').inputValue(),'family');
  await page.locator('#expenseAmount').fill('100');
  await page.locator('#expenseType').selectOption({label:'Продукты'});
  await page.locator('#expenseForm button[type=submit]').click();
  await fromEnvelope('family','transfer');
  assert.equal(await page.locator('#transferFrom').inputValue(),'family');
  await page.locator('#transferTo').selectOption('other');
  await page.locator('#transferAmount').fill('200');
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#transferForm button[type=submit]').click();
  if(await page.locator('#opsSheet').isVisible())await page.locator('#opsSheet .ops-sheet-close').click();
  const recorded=await readBudget(page);
  assert.equal(recorded.expenses[0].category,'family');
  assert.equal(recorded.extraIncomes[0].destination,'utilities');
  assert.equal(recorded.transfers[0].to,'other');
  assert.match(await page.locator('#homeBalanceToggle').textContent(),/12\s701,00/);
  await page.locator('#homePayrollHint button').click();
  assert(await page.locator('#v-plan #baseSalary').isVisible());
  await page.locator('#payFrequencySetting').selectOption('once');
  await page.locator('#salaryDaySetting').fill('20');
  await page.locator('#salaryDaySetting').press('Tab');
  await page.locator('#baseSalary').fill('60000');
  await page.locator('#payrollSetup > summary').click();
  await go(page,'home');
  assert(await home.isVisible());
  assert(await limit.isVisible());
  assert.match(await limit.textContent(),/₽ в день/);
  assert(await page.locator('#homePayrollHint').isHidden());
  assert.equal((await readBudget(page)).payDays.salary,20);
  const saved = await readBudget(page);
  const legacyPage = await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  legacyPage.on('pageerror',error=>faults.push(error.message));
  await legacyPage.clock.setFixedTime(new Date('2026-12-08T12:00:00+03:00'));
  const legacyBudget = {...saved,welcomeSeen:false,theme:'Midnight Blue',showFamilySplit:true};
  await legacyPage.addInitScript(({key,budget})=>{
   localStorage.setItem('saldoza-guide-stage','2');
   if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify(budget));
  },{key:budgetKey,budget:legacyBudget});
  await legacyPage.goto(origin,{waitUntil:'domcontentloaded'});
  assert(await legacyPage.locator('#v-home').isVisible());
  assert.equal(await legacyPage.locator('dialog[open]').count(),0);
  const upgraded=await readBudget(legacyPage);
  for(const key of ['startBalances','expenses','extraIncomes','receipts','transfers','salaryConfig','payDays','theme','showFamilySplit','ladder']){
   assert.deepEqual(upgraded[key],legacyBudget[key],key);
  }
  const firstOperation=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Europe/Moscow'});
  firstOperation.on('pageerror',error=>faults.push(error.message));
  await firstOperation.goto(origin,{waitUntil:'domcontentloaded'});
  await firstOperation.locator('#envelopes [data-envelope="other"]').click();
  await firstOperation.locator('#envelopeOperations [data-kind="income"]').click();
  await firstOperation.locator('#incomeAmount').fill('50');
  await firstOperation.locator('#incomeForm button[type=submit]').click();
  const afterIncome=await readBudget(firstOperation);
  assert.deepEqual(afterIncome.startBalances.balances,{});
  assert.equal(afterIncome.extraIncomes[0].destination,'other');
  assert.match(await firstOperation.locator('#homeBalanceToggle').textContent(),/50,00/);
  assert.deepEqual(faults,[]);
  console.log('Clean startup, partial opening balance, reload, envelope operations and payroll passed');
 }finally{
  await browser.close();
 }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
