const assert=require('node:assert/strict');
module.exports=async function family(page,legacy,tab,read){
 const seed={...legacy,showFamilySplit:true,startBalances:{date:'2025-12-01',balances:{family:40696.12,savings:50768,other:-1610.35}},
  monthlyBills:[],extraIncomes:[],wifeBalanceReports:[{date:'2025-12-28',family:30000,total:30000},{date:'2026-01-02',family:13500,total:13500}],wifeChecked:'2026-01-02'};
 const el=s=>page.locator(s);
 await page.evaluate(b=>localStorage.setItem('my-budget-v1',JSON.stringify(b)),seed);
 await page.reload({waitUntil:'domcontentloaded'});
 const check=async(mine,held,count)=>{
  for(const [id,value] of [['familyMineNow',mine],['familyWifeNow',held]]){
   assert.equal((await el('#'+id).textContent()).replace(/[^0-9]/g,''),String(value));
  }
  assert.equal((await read()).expenses.length,count);
 };
 const open=async()=>{await el('#wifeCheckOpen').click();if(!await el('#familyChecks').evaluate(x=>x.open))await el('#familyChecks summary').click();};
 const close=()=>el('#opsSheet .ops-sheet-close').click();
 await check(2719612,1350000,0);
 await tab('expense');await open();
 const repair=el('#familyChecks').getByText('Восстановить расход');
 page.once('dialog',d=>d.dismiss());await repair.click();await check(2719612,1350000,0);
 page.once('dialog',d=>d.accept());await repair.click();await check(1069612,1350000,1);
 const backup=await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.includes('-before-check-')))));
 assert.equal(backup.data.expenses.length,0);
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
 page.once('dialog',d=>d.accept());await el('#wifeCheckForm button').click();
 await check(1069612,1200000,2);
 console.log('Family reconciliation, backup, undo, reload and calendar passed');
};
