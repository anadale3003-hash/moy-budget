const assert=require('node:assert/strict');
module.exports=async function family(page,legacy,tab,read){
 const seed={...legacy,showFamilySplit:true,startBalances:{date:'2025-12-01',balances:{family:40696.12,savings:50768,other:-1610.35}},
  monthlyBills:[],extraIncomes:[],wifeBalanceReports:[{date:'2025-12-28',family:30000,total:30000},{date:'2026-01-02',family:13500,total:13500,checkedAt:'2026-01-02T08:00:00.000Z'}],wifeChecked:'2026-01-02'};
 const el=s=>page.locator(s);
 await page.evaluate(b=>localStorage.setItem('my-budget-v1',JSON.stringify(b)),seed);
 await page.reload({waitUntil:'domcontentloaded'});
 const check=async(mine,held,count)=>{
  for(const [id,value] of [['familyMineNow',mine],['familyWifeNow',held]]){
   assert.equal((await el('#'+id).textContent()).replace(/[^0-9]/g,''),String(value));
  }
  assert.equal((await read()).expenses.length,count);
 };
 const open=async()=>{await el('#wifeCheckOpen').click();if(!await el('#familyChecks').evaluate(x=>x.open))await el('#familyChecks > summary').click();};
 const close=()=>el('#opsSheet .ops-sheet-close').click();
 await check(2719612,1350000,0);
 await tab('expense');await open();
 const predecessor=await page.evaluate(()=>localStorage.getItem('my-budget-v1'));
 const repair=el('#lastFamilyCheck').getByText('Восстановить расход');
 page.once('dialog',d=>d.dismiss());await repair.click();await check(2719612,1350000,0);
 page.once('dialog',d=>d.accept());await repair.click();await check(1069612,1350000,1);
 const backup=await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.includes('-before-check-')))));
 assert.equal(backup.data.expenses.length,0);
 // Reproduce a terminated browser retaining the predecessor localStorage write
 // after acknowledging the confirmed command. No manual or ambiguous repair.
 const pending=await read();
 await page.waitForFunction(()=>new Promise(resolve=>{
  const open=indexedDB.open('my-budget-v1-check-commit');
  open.onsuccess=()=>{
   const db=open.result;
   const q=db.transaction('journal').objectStore('journal').get('last');
   q.onsuccess=()=>{db.close();resolve(q.result?.action?.id===JSON.parse(localStorage.getItem('my-budget-v1')).expenses[0].checkId);};
  };
 }));
 await page.evaluate(raw=>localStorage.setItem('my-budget-v1',raw),predecessor);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('my-budget-v1')).expenses.length===1);
 assert.deepEqual((await read()).expenses,pending.expenses);
 await page.reload({waitUntil:'domcontentloaded'});
 await check(1069612,1350000,1);
 // Simulate 1.5.257 recovery, which preserved a backup without a status field.
 await page.evaluate(()=>{
  const d=JSON.parse(localStorage.getItem('my-budget-v1'));delete d.wifeBalanceReports[1].restoredAt;
  localStorage.setItem('my-budget-v1',JSON.stringify(d));
 });
 await page.reload({waitUntil:'domcontentloaded'});await tab('expense');await open();
 assert.match(await el('#lastFamilyCheck').textContent(),/Восстановлена/);
 assert.equal(await repair.count(),0);
 await close();
 await el('#expenseHistoryPanel > summary').click();
 const beforeFailure=await read();
 await page.evaluate(()=>{
  const write=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key==='my-budget-v1'){Storage.prototype.setItem=write;throw new DOMException('Full','QuotaExceededError');}
   return write.call(this,key,value);
  };
 });
 const dialogs=[];
 const accept=d=>{dialogs.push(d.message());return d.accept();};
 page.on('dialog',accept);
 await el('#expenseList [data-del]').click();
 page.off('dialog',accept);
 assert.equal(dialogs.length,2);
 assert.deepEqual(await read(),beforeFailure);
 await check(1069612,1350000,1);
 page.once('dialog',d=>d.accept());await el('#expenseList [data-del]').click();await check(1069612,3000000,0);
 await open();
 page.once('dialog',d=>d.accept());await el('#familyChecks').getByText('Восстановить',{exact:true}).click();
 await check(1069612,1350000,1);await close();
 await el('[data-anal-open=stats]').first().click();await el('#familyReport > summary').click();
 await el('[data-family-range=today]').click();assert.match(await el('#familyStats').textContent(),/3\s300,00/);
 await el('#familyPeriod > summary').click();await el('#familyPeriod #historyFilterDays').waitFor({state:'visible'});
 await el('#historyFilterReset').click();assert.match(await el('#familyStats').textContent(),/6\s600,00/);
 await el('#analyticsSheetClose').click();
 await page.reload();await check(1069612,1350000,1);
 await tab('expense');await open();
 await el('#wifeActualTotal').fill('12000');
 const beforePreview=await read();
 const submit=el('#wifeCheckForm button');
 await submit.click();
 assert.match(await el('#checkPreviewRows').textContent(),/1\s500,00/);
 assert.deepEqual(await read(),beforePreview);
 await el('#checkCancel').click();assert.deepEqual(await read(),beforePreview);
 await submit.click();await el('#checkCommit').evaluate(b=>{b.click();b.click();});
 await check(1069612,1200000,2);
 page.once('dialog',d=>d.accept());await el('#budgetSaveToast button').click();
 await check(1069612,1350000,1);
 await open();await el('#wifeActualTotal').fill('12000');
 await submit.click();await el('#checkCommit').click();
 await check(1069612,1200000,2);
 await open();
 const edit=d=>d.type()==='prompt'?d.accept('12500'):d.accept();
 page.on('dialog',edit);
 await el('#lastFamilyCheck').getByText('Изменить',{exact:true}).click();
 page.off('dialog',edit);
 await check(1069612,1250000,2);
 page.once('dialog',d=>d.accept());
 await el('#familyCheckRows details').first().locator('summary').click();
 await el('#familyCheckRows details').first().getByText('Отменить сверку').click();
 await check(1069612,1350000,1);
 await close();
 await el('[data-anal-open=stats]').first().click();
 await el('#familyReport > summary').click();
 await el('#familyStats > details').filter({hasText:'Супруга / супруг'}).locator(':scope > summary').click();
 await el('#familyStats details details > summary').first().click();
 await el('#familyStats').getByText('Открыть сверку').click();
 await el('#check-1[open]').waitFor({state:'visible'});
 await close();

 const long={...seed,expenses:Array.from({length:60},(_,i)=>({id:'legacy-'+i,date:'2026-01-01',amount:1.01,category:i%2?'other':'family',type:'Кафе'})),
  wifeBalanceReports:Array.from({length:26},(_,i)=>({date:'2025-12-'+String(i+1).padStart(2,'0'),family:30000})),
  regularPayments:[{id:'p',date:'2026-01-01',amount:40000,target:'mortgage',month:'2025-12',reserveUsed:0}],
  earlyRepayments:[{id:'e',date:'2026-01-02',amount:2206,target:'credit'}]};
 await page.evaluate(b=>localStorage.setItem('my-budget-v1',JSON.stringify(b)),long);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.setViewportSize({width:375,height:630});
 const scroll=async(body,head)=>{
  const geometry=()=>el(head).evaluate(x=>x.getBoundingClientRect().top);
  const y=await geometry();
  const bounds=await el(body).evaluate(x=>{
   x.scrollTop=x.scrollHeight;
   return [x.scrollTop,x.scrollHeight-x.clientHeight,getComputedStyle(x).overflowY];
  });
  assert.equal(bounds[2],'auto',body);assert(bounds[0]>30,body+JSON.stringify(bounds));
  assert(Math.abs(bounds[0]-bounds[1])<=2);
  assert(Math.abs(y-await geometry())<=1,head);
  assert.equal(await el('.main').evaluate(x=>getComputedStyle(x).overflowY),'hidden');
  await el(body).evaluate(x=>x.scrollTop=0);
 };
 await tab('expense');await open();
 await scroll('#opsSheet .ops-sheet-body','#opsSheet .ops-sheet-head');await close();
 await el('[data-anal-open=stats]').first().click();await el('#familyReport > summary').click();
 await el('#ownerTools').waitFor({state:'visible'});
 assert.match(await el('#opsModalExpense').textContent(),/42\s266,60/);
 assert.match(await el('#familyStats').textContent(),/42\s266,60/);
 assert.match(await el('#detailComposition').textContent(),/42\s206,00/);
 await el('#ownerTools > summary').click();
 await el('#ownerTools details > summary').first().click();
 await scroll('#analyticsModalStats','.analytics-sheet-head');
 const balances=()=>page.evaluate(()=>({opening:window.report().opening,daily:window.report().daily,mine:document.getElementById('familyMineNow').textContent,held:document.getElementById('familyWifeNow').textContent}));
 const original=await balances();
 const checks=el('#ownerTools details').first().locator('input');
 await checks.nth(1).check();assert.match(await el('#ownerTools p').last().textContent(),/операций: 1/);
 await checks.first().check();assert.match(await el('#ownerTools p').last().textContent(),/операций: 30/);
 await el('#ownerAll').check();await el('#ownerTarget').selectOption('spouse');
 assert.match(await el('#ownerTools p').last().textContent(),/операций: 60/);
 page.once('dialog',d=>d.accept());await el('#ownerTools button').click();
 assert.equal((await read()).expenses.filter(e=>e.analyticsOwner==='spouse').length,60);
 assert.deepEqual(await balances(),original);
 page.once('dialog',d=>d.accept());await el('#familyStats').getByText('Отменить последнее назначение').click();
 assert.deepEqual((await read()).expenses,long.expenses);assert.deepEqual(await balances(),original);
 await el('#analyticsSheetClose').click();await tab('home');
 await el('#homeCalendar').click();await el('#calendarOpenForecast').click();
 await el('#forecastExplanation').evaluate(x=>{for(let p=x;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;});
 await scroll('#moneyCalendarDialog','#moneyCalendarDialog .budget-alerts-top');
 await el('#moneyCalendarClose').click();
 console.log('Mobile scroll, family totals, bulk assignment, preview, immediate undo and history passed');
 console.log('Family reconciliation, backup, undo, reload and calendar passed');
};
