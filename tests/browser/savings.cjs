const assert=require('node:assert/strict');

module.exports=async function savings(page,legacy,tab,read){
 const seed={...legacy,theme:'Orchid Gold',monthlyBills:[],mortgageMonthly:0,payFrequency:'irregular',
  flexPay:{horizon:10,irregular:{cents:10000000}},closedLegacy:{mortgage:true,credit:true},
  startBalances:{...legacy.startBalances,balances:{family:9000,savings:10000}},
  confirmedSavings:{base:9000,entries:[{date:'2025-12-01',amount:1000}]},
  ladder:{reserve:2000,included:true,includedAmount:2000,reserveTarget:0,targetAmount:1000000},
  purposes:[{id:'home',name:'Дом',target:10000,start:3000,targetMonth:'2026-07'}],activePurpose:'home'};
 await page.setViewportSize({width:390,height:844});
 await page.evaluate(b=>localStorage.setItem('my-budget-v1',JSON.stringify(b)),seed);
 await page.reload({waitUntil:'domcontentloaded'});
 const el=s=>page.locator(s);
 const state=()=>page.evaluate(()=>window.savingState());
 const check=async(total,reserve,free,shares,available=10000)=>{
  const s=await state();
  assert.deepEqual([s.total,s.reserve,s.free,s.goals.map(g=>g.saved)],[total,reserve,free,shares]);
  assert.equal(s.cash.available,available);
  assert.equal(s.cash.total,available+total);
  assert.equal(s.opening,available*100);
  assert.equal(s.scenario,s.opening);
 };
 await tab('analytics');
 await check(10000,2000,5000,[3000]);
 assert.equal((await state()).goal,10000);
 const card=id=>el('[data-goal="'+id+'"]');
 const edit=el('#purposeEditor'),submit=edit.locator('[type=submit]');
 await card('reserve').getByText('Настроить').click();
 assert.equal(await el('#editGoalTarget').inputValue(),'');
 await el('#editGoalTarget').fill('8000');
 await el('#editGoalMonth').fill('2026-06');
 assert.match(await el('#monthlyGoalPreview').textContent(),/1\s000,00/);
 await submit.click();
 await el('#addPurpose').click();
 await el('#editGoalName').fill('Поездка');
 await el('#editGoalTarget').fill('12000');
 await el('#editGoalMonth').fill('2026-12');
 await page.setViewportSize({width:375,height:345});
 await submit.scrollIntoViewIfNeeded();
 assert(await edit.evaluate(d=>d.querySelector('#monthlyGoalPreview').getBoundingClientRect().bottom<=d.querySelector('[type=submit]').getBoundingClientRect().top));
 await submit.click();
 await page.setViewportSize({width:390,height:844});
 const trip=(await read()).purposes[1].id;
 const move=async(id,source,value)=>{
  await card(id).getByText('Пополнить').click();
  await el('#fundFrom').selectOption(source);
  await el('#fundAmount').fill(String(value));
  page.once('dialog',d=>d.accept());await el('#fundForm [type=submit]').click();
  assert(await el('#fundDialog').isHidden());
 };
 await move('reserve','savings',1000);
 await move(trip,'savings',2500);
 await move(trip,'goal:home',500);
 await check(10000,3000,1500,[2500,3000]);
 assert.equal((await state()).goal,30000);
 assert.equal((await state()).funded,8500);
 await move('home','family',500);
 await check(10500,3000,1500,[3000,3000],9500);
 await tab('plan');
 await el('#payGoals').getByText('Поездка').click();
 assert.equal(await el('#editGoalName').inputValue(),'Поездка');
 await el('#editGoalName').fill('Отпуск');
 await submit.click();
 assert.match(await el('#payGoals').textContent(),/Отпуск.*25%/);
 await tab('analytics');
 await card(trip).getByText('Настроить').click();
 page.once('dialog',d=>d.dismiss());await el('#deleteEditedGoal').click();
 assert(await edit.isVisible());
 page.once('dialog',d=>d.accept());await el('#deleteEditedGoal').click();
 await check(10500,3000,4500,[3000],9500);
 assert.equal((await state()).goal,18000);
 assert.equal((await state()).funded,6000);
 await el('#adjustSavings').click();
 assert.equal(await el('#confirmedSavingsBalanceInput').inputValue(),'10500');
 await el('#confirmedSavingsBalanceInput').fill('11000.25');
 page.once('dialog',d=>d.accept());await el('#balanceForm button').click();
 await page.reload({waitUntil:'domcontentloaded'});await tab('analytics');
 await check(11000.25,3000,5000.25,[3000],9500);
 assert.equal((await state()).funded,6000);
 const result=await read();
 assert.deepEqual(result.confirmedSavings.entries,seed.confirmedSavings.entries);
 assert.deepEqual(result.startBalances,seed.startBalances);
 assert.deepEqual(result.extraIncomes,seed.extraIncomes);
 assert.equal(result.transfers.length,4);assert.equal(result.expenses.length,0);
 assert.equal(result.ladder.reserveMonth,'2026-06');
 assert.equal(result.ladder.reserveTarget,8000);
 assert.equal((await page.evaluate(()=>window.report().events.rows.filter(r=>r.kind==='income'))).length,0);
 console.log('Savings: legacy balances, reserve, goals, internal transfers, deletion, reconciliation and forecast passed');
};
