const assert=require('node:assert/strict');
module.exports=async function payments(page,legacy,tab,read){
 await page.setViewportSize({width:390,height:844});
 await page.clock.setFixedTime(new Date('2026-12-16T12:00:00+03:00'));
 // Salaried household with two debts and a recurring charge.
 const seed={...legacy,payFrequency:'twice',payChanges:{'2026-12-advance':{id:'2026-12-advance',date:'2026-12-16',cents:10200000}},
  salaryConfig:{base:204000,mode:'net'},monthlyBills:[{id:'rent',category:'utilities',name:'ЖКХ',firstDue:'2026-12-16',cents:1200000}],
  debt:10325.64,deadline:'2026-12-22',mortgageMonthly:54716,
  startBalances:{date:'2026-12-01',balances:{family:9000,utilities:15000},mortgage:28000},
  extraIncomes:[],expenses:[{id:'old',date:'2026-12-15',type:'ЖКХ',amount:4000,category:'utilities'}]};
 await page.evaluate(d=>localStorage.setItem('my-budget-v1',JSON.stringify(d)),seed);
 await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
 const loc=s=>page.locator(s),click=s=>loc(s).click();
 const geometry=()=>loc('.payment-receipt:visible').evaluateAll(cards=>cards.map(c=>[c.offsetHeight,...['strong','.receipt-button','.card-history'].map(s=>c.querySelector(s).getBoundingClientRect().top-c.getBoundingClientRect().top)]));
 await click('#receiveAdvance');
 assert.equal(await loc('#receiptEntryAmount').inputValue(),'102000');
 assert.equal(await loc('#receiptEntryTitle').innerText(),'Аванс поступил');
 assert.equal(await page.evaluate(()=>document.activeElement.tagName),'BUTTON');
 await loc('#receiptEntryAmount').fill('102000.37');
 const fields=loc('#salaryParts input');
 assert.equal(await fields.evaluateAll(fs=>fs.reduce((s,f)=>s+Math.round(100*f.value),0)),10200037);
 assert.equal(await fields.count(),6);
 await click('#receiptEntryForm [data-manual]');
 await page.evaluate(()=>{
  Object.defineProperties(visualViewport,{height:{configurable:true,value:323},offsetTop:{configurable:true,value:23}});
  visualViewport.dispatchEvent(new Event('resize'));
 });
 for(const input of await fields.all()){
  await input.focus();
  await page.waitForFunction(()=>{const box=document.activeElement.getBoundingClientRect();return box.top>=23&&box.bottom<=346},null,{timeout:2500});
 }
 await page.evaluate(()=>{delete visualViewport.height;delete visualViewport.offsetTop;visualViewport.dispatchEvent(new Event('resize'))});
 await loc('#receiptEntryForm [type=submit]').evaluate(b=>{b.click();b.click()});
 assert.equal((await read()).receipts.length,1);
 assert.equal((await read()).receipts[0].amount,102000.37);
 const [first,second]=await geometry();assert.deepEqual(first,second);
 await click('#receiveSalary');assert.equal(await loc('#receiptEntryTitle').innerText(),'Зарплата поступила');
 await click('#receiptEntryClose');
 const row=loc('#paySchedule .pay-cover').filter({hasText:'ЖКХ'}).filter({hasText:'16.12.2026'});
 const pay=()=>row.getByText(/^(Другой|Внести) платёж$/).click();
 const submit=()=>loc('#dueForm [type=submit]').evaluate(b=>{b.click();b.click()});
 await pay();assert.equal(await loc('#dueAmount').inputValue(),'12000');
 await loc('#dueMatch').selectOption('0');await submit();
 assert.equal((await read()).expenses.length,1);
 assert.equal((await read()).expenses[0].billId,'rent');
 await pay();assert.equal(await loc('#dueAmount').inputValue(),'8000');
 await loc('#dueAmount').fill('3000.12');await submit();
 await row.locator('summary').click();await row.getByText('Изменить').last().click();
 await loc('#dueAmount').fill('3000.13');await submit();
 await pay();assert.equal(await loc('#dueAmount').inputValue(),'4999.87');await submit();
 assert.equal((await read()).expenses.length,3);
 assert.match(await row.textContent(),/✓ Оплачено/);
 await row.locator('summary').click();page.once('dialog',d=>d.accept());await row.getByText('Отменить').last().click();
 assert.equal((await read()).expenses.length,2);
 await pay();assert.equal(await loc('#dueAmount').inputValue(),'4999.87');await click('#dueClose');
 console.log('260: income preview, all keyboard fields, alignment, existing expense, partial payments, edit and undo passed');
 // A budget estimate is not a second purchase. An already paid invoice may cost less.
 const actual={...seed,months:{},payChanges:{},payDays:{advance:20,salary:5},mortgageMonthly:0,debt:0,
  startBalances:{date:'2026-12-01',balances:{family:20000,utilities:11600}},
  expenses:[{id:'utility',date:'2026-12-16',type:'ЖКХ',category:'utilities',amount:11600}],
  monthlyBills:[{...seed.monthlyBills[0],name:'Коммуналка',category:'family'}]};
 await page.evaluate(d=>localStorage.setItem('my-budget-v1',JSON.stringify(d)),actual);
 await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
 const daily=()=>loc('#dailySpendingLimit').textContent();
 const before=await daily();
 const pending=()=>page.evaluate(()=>window.report().events.rows.filter(e=>e.billId==='rent'&&e.date<'2027-01-01').map(e=>e.cents));
 assert.deepEqual(await pending(),[1200000]);
 assert.match(await loc('#nextPaymentDate').textContent(),/Коммуналка/);
 const utilities=loc('#paySchedule .pay-cover').filter({hasText:'Коммуналка'}).locator('.pay-occurrence').filter({hasText:'16.12.2026'});
 await utilities.getByText('Другой платёж').click();await loc('#dueMatch').selectOption('0');
 assert.equal(await loc('#dueAmount').inputValue(),'11600');
 await loc('#dueResult').selectOption('full');
 const opening=()=>page.evaluate(()=>window.report().opening);
 const cash=await opening();
 await submit();
 assert.equal(await opening(),cash);
 assert.deepEqual(await pending(),[]);
 assert.doesNotMatch(await loc('#nextPaymentDate').textContent(),/Коммуналка/);
 assert.notEqual(await daily(),before);
 assert.match(await utilities.textContent(),/Экономия относительно плана 400/);
 const ledger=await read();
 assert.equal(ledger.expenses.length,1);assert.equal(ledger.expenses[0].id,'utility');
 assert.equal(ledger.expenses[0].amount,11600);assert.equal(ledger.extraIncomes.length,0);
 await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
 assert.deepEqual(await pending(),[]);
 await utilities.locator('summary').click();page.once('dialog',d=>d.accept());await utilities.getByText('Отвязать').click();
 assert.deepEqual(await pending(),[1200000]);assert.equal(await opening(),cash);
 assert.deepEqual((await read()).expenses,actual.expenses);
 console.log('260: 11600 settles planned 12000 with 400 savings, no duplicate, reload and unlink passed');
 // The December payment and January reserve share a card, never their totals.
 await page.evaluate(d=>localStorage.setItem('my-budget-v1',JSON.stringify(d)),{
  ...actual,mortgageMonthly:54716,startBalances:{...actual.startBalances,mortgage:82716},
  regularPayments:[{id:'m1',date:'2026-12-01',target:'mortgage',month:'2026-11',amount:54716,reserveUsed:54716}]
 });
 await page.reload({waitUntil:'domcontentloaded'});await tab('home');
 const shortcut=loc('#homeBillMatch button');
 assert.match(await shortcut.innerText(),/11\s600/);
 await shortcut.click();
 assert.equal(await loc('#dueResult').inputValue(),'full');
 await click('#dueClose');
 assert.deepEqual(await pending(),[1200000]);
 await tab('plan');
 const mortgage=loc('#paySchedule .pay-cover').filter({hasText:'Ипотека'});
 assert.equal(await mortgage.count(),1);
 assert.equal(await mortgage.locator('.pay-occurrence').count(),2);
 assert.match(await mortgage.innerText(),/26\s716/);
 assert.match(await mortgage.innerText(),/✓ Оплачено 01.12.2026/);
 await utilities.locator('.bill-match').click();
 assert.equal(await loc('#dueAmount').inputValue(),'11600');
 await submit();
 assert.equal((await read()).expenses.length,1);
 assert.deepEqual(await pending(),[]);
 assert.equal(await shortcut.count(),0);
 assert.doesNotMatch(await loc('#nextPaymentDate').textContent(),/Коммуналка/);
 console.log('261: home and payout matches, cancel, settlement and grouped mortgage passed');
 // A card payment spends its reserve, not another purchase. A loan advances one cycle.
 const accounts=['card','loan'].map((kind,i)=>({kind,name:i?'Банк Б':'Банк А',id:kind,baseCents:i?300000:100000,
  due:'2026-12-20',...(i?{dueDay:20,monthlyCents:100000,interestCents:10000}:{graceDue:'2026-12-20'}),
  reserveAdjustments:[{date:'2026-12-01',cents:100000}]}));
 const statements=accounts.map((a,i)=>({id:'due-'+a.id,name:a.name,firstDue:a.due,category:'family',creditAccount:a.id,
  cents:100000,totalCents:100000,principalCents:i?90000:100000}));
 await page.evaluate(d=>localStorage.setItem('my-budget-v1',JSON.stringify(d)),{...actual,expenses:[],creditAccounts:accounts,monthlyBills:statements});
 await page.reload({waitUntil:'domcontentloaded'});await tab('plan');
 for(const a of accounts){
  const card=loc('#paySchedule .pay-cover').filter({hasText:a.name}).filter({hasText:'20.12.2026'});
  await card.getByText('Внести платёж').click();
  assert.equal(await loc('#dueAmount').inputValue(),'1000');
  await submit();
  const data=await read();
  assert.equal(data.expenses.length,1);assert.equal(data.expenses[0].creditAccount,a.id);
  if(a.kind==='card'){
   assert.equal(data.expenses[0].purchasesRecorded,true);
   assert.equal(data.expenses[0].principalCents,100000);
  }else{
   assert.equal(data.expenses[0].principalCents,90000);
   assert.equal(data.monthlyBills[1].firstDue,'2027-01-20');
  }
  assert.match(await card.textContent(),/✓ Оплачено/);
  await card.locator('summary').click();page.once('dialog',d=>d.accept());await card.getByText('Отменить').click();
  const undone=await read();
  assert.equal(undone.expenses.length,0);assert.equal(undone.monthlyBills[1].firstDue,'2026-12-20');
 }
 console.log('260: card settlement, loan principal, following statement and reversal passed');
};
