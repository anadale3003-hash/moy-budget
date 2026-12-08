// Inputs and outputs are integer kopecks. Scenarios only transform forecast rows.
const SaldozaSecurity=(()=>{
 function simulate(engine,report,rows,daily,opening=report.opening){
  const events={...report.events,rows};
  const days=engine.calendarForecast(report.keys,opening,daily,events);
  const analysis=engine.forecastPlan(days,opening,daily,events.todaySpent);
  return {...report,opening,events,days,daily,analysis};
 }
 function changedRows(report,shock){
  const rows=[];
  for(const entry of report.events.rows){
   const row={...entry};
   if(row.kind==='income'){
    if(shock.lostSource&&row.sourceId===shock.lostSource)continue;
    if(row.payroll&&!row.received){
     if(shock.payCut===100)continue;
     row.cents=row.cents===null?null:Math.round(row.cents*(100-shock.payCut)/100);
    }
    if(!row.received&&shock.delay&&(row.payroll||shock.delayAll)){
     const shifted=report.keys[report.keys.indexOf(row.date)+shock.delay];
     if(!shifted)continue;
     row.date=shifted;
    }
   }
   rows.push(row);
  }
  if(shock.expense)rows.push({kind:'bill',date:shock.date,name:'Непредвиденный расход',cents:shock.expense});
  if(shock.other)rows.push({kind:'bill',date:report.today,name:'Другие разовые расходы',cents:shock.other});
  return rows;
 }
 function runway(report,cash){
  const i=report.days.findIndex(day=>day.low+cash<0);
  return {days:i<0?report.days.length:i,atLeast:i<0};
 }
 function stress(engine,recovery,base,profile,options={}){
  const shock={payCut:0,delay:0,rise:0,expense:0,date:base.today,...options};
  if(![0,20,30,50,100].includes(shock.payCut)||(!Number.isInteger(shock.delay)||shock.delay<0||shock.delay>90)||![0,10,20,30].includes(shock.rise)||
    !Number.isSafeInteger(shock.expense)||shock.expense<0||(shock.expense&&!base.keys.includes(shock.date)))return {error:'Проверь сумму и дату расхода в пределах прогноза.'};
  const extra=Math.round((profile.minimum??0)*shock.rise/100);
  if(shock.rise&&profile.minimum==null)return {error:'Укажи необходимые расходы семьи для расчёта их роста.'};
  const minimum=profile.minimum==null?null:profile.minimum+extra;
  const daily=shock.daily??base.daily;
  const rows=changedRows(base,shock);
  const rate=daily===null?null:Math.max(daily+extra,minimum??0);
  const beforePurchase=simulate(engine,base,rows,rate);
  const modeled=shock.price?simulate(engine,base,[{kind:'purchase',date:base.today,name:shock.name||'Проверяемая покупка',cents:shock.price},...rows],rate):beforePurchase;
  const missing=[];
  if(!Number.isSafeInteger(base.opening))missing.push('фактический остаток');
  if(!Number.isSafeInteger(minimum)||minimum<0)missing.push('необходимые расходы семьи в день');
  if(!Number.isSafeInteger(profile.reserve)||profile.reserve<0)missing.push('фактическую сумму подушки');
  if(base.unknownCredit||base.utilitiesUnplanned)missing.push('суммы и даты обязательных платежей');
  if(missing.length||!modeled.analysis.complete)return {modeled,beforePurchase,error:'Уточни '+(missing.join(', ')||'суммы поступлений и расходов на все 90 дней')+'.'};
  const plan=recovery.build(engine,modeled,minimum,profile.reserve,new Set(modeled.events.rows.filter(r=>r.kind==='purchase')));
  const essential=simulate(engine,base,modeled.events.rows,minimum);
  const needed=essential.analysis.peak?.shortfall||0;
  const threats=modeled.days.flatMap(d=>d.rows.filter(r=>r.kind!=='purchase'&&r.kind!=='income'&&d.threats.includes(r.name)).map(r=>({date:d.date,name:r.name})));
  return {modeled,beforePurchase,plan,minimum,needed,draw:Math.min(profile.reserve,needed),gap:Math.max(0,needed-profile.reserve),
   first:modeled.analysis.first,threats,runway:runway(essential,profile.reserve),essential};
 }
 function savingsPlan(base,target,reserve,buffer,otherGoal){
  const payments=[];
  let accumulated=0,reached=target<=reserve?base.today:null;
  // Only money left after the existing payday plan is eligible. Every
  // contribution must survive all later troughs and a final 30-day buffer.
  const holds=base.analysis.payments;
  let suffix=base.days.at(-1).balance-buffer;
  const room=[];
  for(let i=base.days.length-1;i>=0;i--){
   room[i]=Math.min(base.days[i].balance,suffix);
   suffix=Math.min(suffix,base.days[i].low);
  }
  if(!base.analysis.first&&!otherGoal){
   for(const [i,d] of base.days.entries()){
    if(!d.rows.some(r=>r.payroll&&!r.received))continue;
    const wage=d.rows.filter(r=>r.payroll&&!r.received).reduce((s,r)=>s+r.cents,0);
    const held=holds.filter(p=>p.date===d.date).reduce((s,p)=>s+p.hold,0);
    const amount=Math.max(0,Math.min(wage-held,room[i]-accumulated,target-reserve-accumulated));
    payments.push({date:d.date,amount});accumulated+=amount;
    if(!reached&&accumulated+reserve>=target)reached=d.date;
   }
  }
  // Extrapolate only a repeated contribution seen in every 30-day block.
  const blocks=[0,0,0];
  for(const pay of payments)blocks[Math.floor(base.keys.indexOf(pay.date)/30)]+=pay.amount;
  const repeated=Math.min(...blocks);
  const extraMonths=!reached&&repeated>0?Math.ceil((target-reserve-accumulated)/repeated):null;
  return {payments,accumulated,reached,repeated,extraMonths};
 }
 function assess(engine,recovery,base,profile,months){
  const checked=stress(engine,recovery,base,profile,{payCut:100});
  if(checked.error)return checked;
  const monthsInView=base.keys.length/30;
  const mandatory=base.events.rows.filter(r=>!['income','purchase'].includes(r.kind));
  const gross=r=>r.grossCents??r.cents;
  const monthlyBills=Math.round(mandatory.reduce((s,r)=>s+gross(r),0)/monthsInView);
  const monthlyLiving=profile.minimum*30;
  const monthlyDebt=mandatory.filter(r=>r.kind==='mortgage'||r.kind==='credit'||r.debtType).reduce((s,r)=>s+gross(r),0)/monthsInView;
  const incomes=base.events.rows.filter(r=>r.kind==='income');
  const sourceCount=new Set(incomes.filter(r=>r.cents>0).map(r=>r.payroll?'payroll':r.sourceId||r.name)).size;
  const monthlyIncome=incomes.reduce((s,r)=>s+r.cents,0)/monthsInView;
  const recommendedMonths=months??(sourceCount<=1||monthlyDebt>Math.max(0,monthlyIncome-monthlyLiving)/2?6:3);
  // Size the stand-alone reserve with no opening spending cash. Only known
  // mandatory bills and surviving income are included. Dedicated reserves
  // already offset their own bills in calendarForecast.
  const required=simulate(engine,base,checked.essential.events.rows.filter(r=>r.kind!=='purchase'),profile.minimum,0);
  const peak=n=>Math.max(0,...required.days.slice(0,n).map(d=>-d.low));
  const minTarget=peak(30);
  const ongoing=Math.max(0,Math.ceil(-required.days.at(-1).balance/monthsInView));
  const recommended=Math.max(minTarget,peak(30*recommendedMonths)+Math.max(0,recommendedMonths-monthsInView)*ongoing);
  const gap=Math.max(0,recommended-profile.reserve);
  const savings=savingsPlan(base,recommended,profile.reserve,monthlyBills+monthlyLiving,profile.otherGoal);
  const capacity=savingsPlan(base,Number.MAX_SAFE_INTEGER,profile.reserve,monthlyBills+monthlyLiving,false);
  return {monthlyIncome,monthlyDebt,capacity,monthlyBills,monthlyLiving,sourceCount,recommendedMonths,minTarget,recommended,gap,savings,
   runway:runway(required,profile.reserve+base.opening),improved:runway(required,Math.max(profile.reserve,recommended)+base.opening)};
 }
 return {stress,assess,savingsPlan};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaSecurity;
