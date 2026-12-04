// Inputs are calendar projections and confirmed observations in integer kopecks.
const SaldozaAdvisor=(()=>{
 function income(report,wanted){
  if(!report.analysis.complete||report.observedDaily==null||report.unknownCredit||report.utilitiesUnplanned)return null;
  const rows=report.events.rows;
  const total=kind=>rows.filter(kind).reduce((s,r)=>s+(r.grossCents??r.cents),0);
  const receipts=total(r=>r.kind==='income');
  const costs=total(r=>r.kind!=='income')+report.daily*90;
  const monthly=Math.round(receipts/3),cover=Math.ceil(costs/3);
  // Additional net income arrives before spending on days 1, 31 and 61.
  // Optional savings leave after the last daily posting in each block.
  function extra(save){
   let gap=Math.max(0,Math.ceil((costs+3*save-receipts)/3));
   report.days.forEach((d,i)=>{
    const prior=Math.floor(i/30),blocks=prior+1;
    gap=Math.max(gap,Math.ceil((prior*save-d.low)/blocks));
    if((i+1)%30===0)gap=Math.max(gap,Math.ceil((blocks*save-d.balance)/blocks));
   });
   return gap;
  }
  const short=extra(0);
  return {monthly,cover,short,saving:wanted==null?null:Math.max(cover+wanted,monthly+extra(wanted))};
 }
 function priority(report,plan,overdue,strategy){
  const first=report.analysis.first;
  if(overdue&&(!first||first.date>report.today))return {kind:'overdue',row:overdue};
  if(first)return {kind:'risk',date:first.date,amount:first.shortfall,cause:plan?.debtPressure?'debt':plan?.deferred?.length?'purchase':plan?.recurring?'income':plan?.need&&!plan.recurring?'timing':'gap'};
  if(overdue)return {kind:'overdue',row:overdue};
  if(!report.analysis.complete||report.observedDaily==null||report.unknownCredit||report.utilitiesUnplanned||strategy.input.security.error)return {kind:'unknown'};
  const pay=strategy.plan.actual.find(p=>p.uses.length);
  return pay?{kind:'allocate',pay,use:pay.uses[0]}:{kind:'hold'};
 }
 function milestone(strategy){
  const {input,plan,snapshot}=strategy;
  if(input.reserveGap){
   let left=input.reserveGap;
   for(const p of plan.actual){
    for(const u of p.uses)if(u.id==='reserve')left-=u.amount;
    if(left<=0)return {name:'Подушка',left:input.reserveGap,date:p.date};
   }
   return {name:'Подушка',left:input.reserveGap,date:null};
  }
  const g=plan.goals.find(g=>g.id===input.active&&g.gap)||plan.goals.find(g=>g.gap);
  if(g)return {name:g.name,left:g.gap,date:g.end};
  let left=Math.round(snapshot.remaining*100);
  if(!Number.isSafeInteger(left))return null;
  const dated=plan.capital.reduce((s,p)=>({sum:s.sum+p.amount,date:s.date||(s.sum+p.amount>=left?p.date:null)}),{sum:0,date:null});
  return {name:snapshot.settings.name||'Накопления',left,date:left?dated.date:null};
 }
 function goalIncome(report,strategy,required){
  if(!required)return null;
  const g=strategy.plan.goals.find(g=>g.id===strategy.input.active&&g.gap&&g.targetMonth);
  if(!g||strategy.plan.blocked||strategy.input.highDebt)return null;
  const dt=new Date(g.targetMonth+'-01T00:00:00Z'),now=new Date(report.today+'T00:00:00Z');
  const months=(dt.getUTCFullYear()-now.getUTCFullYear())*12+dt.getUTCMonth()-now.getUTCMonth()+1;
  if(!(months>0))return null;
  // The allocator already applied available contributions to the due date.
  return {name:g.name,month:g.targetMonth,amount:Math.max(required.cover,required.monthly)+Math.ceil((g.needAtDeadline+g.behind)/months)};
 }
 function progress(current,previous,change){
  if(!previous||previous.date>=current.date)return null;
  const days=(Date.parse(current.date)-Date.parse(previous.date))/86400000;
  if(!Number.isFinite(days)||days<=0)return null;
  const diff=k=>Number.isSafeInteger(current[k])&&Number.isSafeInteger(previous[k])?change(current[k],previous[k],days):null;
  return {from:previous.date,assets:diff('assets'),debt:diff('debt'),net:diff('net'),savings:diff('savings'),reserve:diff('reserve'),daily:diff('daily')};
 }
 return {income,priority,milestone,goalIncome,progress};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaAdvisor;
