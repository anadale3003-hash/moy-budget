// Inputs are the signed daily cash forecast and integer kopecks. All scenarios
// use the same event ordering and dedicated reserves as the money calendar.
const SaldozaRecovery = (() => {
 function build(engine,report,minimum,reserve,keptPurchases=new Set()){
  const {keys,opening,events,daily,analysis}=report;
  if(!analysis.first)return null;
  const first=analysis.first;
  const result={first,peak:analysis.peak,incomplete:!analysis.complete||report.utilitiesUnplanned||report.unknownCredit};
  if(result.incomplete||minimum===null)return {...result,missingMinimum:minimum===null};
  const simulate=(rows,rate,cash=opening)=>{
   const days=engine.calendarForecast(keys,cash,rate,{...events,rows});
   return {days,plan:engine.forecastPlan(days,cash,rate,events.todaySpent,minimum)};
  };
  const purchases=events.rows.filter(r=>r.kind==='purchase');
  // Delay only purchases whose removal improves a shortfall. Never remove a
  // bill or a purchase the user has marked essential in the scenario.
  let rows=events.rows;
  let essentials=simulate(rows,minimum);
  const deferred=[];
  for(const item of [...purchases].sort((a,b)=>a.date.localeCompare(b.date)||b.cents-a.cents)){
   if(!essentials.plan.first||keptPurchases.has(item)||item.date>essentials.plan.peak.date)continue;
   const candidate=rows.filter(r=>r!==item),trial=simulate(candidate,minimum);
   if(trial.plan.peak?.shortfall===essentials.plan.peak.shortfall&&trial.plan.first?.shortfall===essentials.plan.first.shortfall&&trial.plan.first?.date===essentials.plan.first.date)continue;
   rows=candidate;essentials=trial;deferred.push(item);
  }
  const rate=Math.max(minimum,Math.min(daily,essentials.plan.limit??minimum));
  const baseline=simulate(rows,rate);
  const need=baseline.plan.peak?.shortfall||0;
  // Do not suggest drawing the emergency fund for a purchase assumed deferrable.
  const draw=Math.min(need,Math.max(0,reserve));
  const verified=draw?simulate(rows,rate,opening+draw):baseline;
  const blocks=[];
  for(let i=0;i+30<=keys.length;i+=30){
   const days=essentials.days.slice(i,i+30);
   blocks.push(days.reduce((n,d)=>n+d.cost+d.dayCost-d.income,0));
  }
  const totalGap=blocks.reduce((n,gap)=>n+gap,0);
  const recurring=blocks.filter(gap=>gap>0).length>=2&&totalGap>0;
  // Monthly income target to cover every trough assuming it is available
  // before spending on days 1, 31 and 61. This is a requirement, never income.
  const cashTarget=essentials.days.reduce((n,d,i)=>Math.max(n,Math.ceil(d.shortfall/(1+Math.floor(i/30)))),0);
  const monthlyTarget=Math.max(cashTarget,recurring?Math.ceil(totalGap/blocks.length):0);
  const noDebt=rows.filter(r=>!['mortgage','credit'].includes(r.kind)&&!r.debtType);
  const withoutDebt=simulate(noDebt,minimum);
  const debtPressure=need>0&&noDebt.length<rows.length&&!withoutDebt.plan.first;
  const risks=report.days.filter(d=>d.shortfall>0).flatMap(d=>d.rows.filter(r=>r.kind!=='income'&&r.kind!=='purchase'&&d.threats.includes(r.name)).map(r=>({date:d.date,name:r.name,grace:r.kind==='credit'||r.debtType==='card'})));
  // A return of the draw is safe only if all subsequent intraday lows can
  // withstand that withdrawal. Do not promise recovery on a declining budget.
  let refill=null;
  if(draw&&!recurring&&!verified.plan.first){
   let headroom=Infinity;
   for(let i=verified.days.length-1;i>=0;i--){
    headroom=Math.min(headroom,verified.days[i].low);
    if(headroom>=draw&&verified.days[i].date>baseline.plan.peak.date)refill=keys[i];
   }
  }
  return {...result,minimum,rate,cut:Math.max(0,daily-rate),deferred,purchases,recurring,debtPressure,risks,
   need,needBy:baseline.plan.first,draw,reserveAfter:reserve-draw,refill,monthlyTarget,
   remaining:verified.plan.peak?.shortfall||0,payments:verified.plan.payments.filter(p=>p.hold>0),
   stable:!recurring&&!verified.plan.first?(draw?refill:keys[0]):null};
 }
 return {build};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaRecovery;
