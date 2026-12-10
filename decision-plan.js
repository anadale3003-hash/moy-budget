// Scenario inputs and money outputs are integer kopecks. Forecast rows are never persisted.
const SaldozaDecision=(()=>{
 const amount=n=>Number.isSafeInteger(n)&&n>=0;
 function requireValue(ok,message){if(!ok)throw new Error(message);}
 function replay(engine,base,rows,opening,daily,minimum){
  const events={...base.events,rows:rows.map(r=>({...r}))};
  const days=engine.calendarForecast(base.keys,opening,daily,events);
  const analysis=engine.forecastPlan(days,opening,daily,events.todaySpent,minimum);
  return {...base,events,opening,daily,days,analysis,safeDaily:analysis.limit};
 }
 function obligation(r){return ['bill','mortgage','credit'].includes(r.kind);}
 function monthly(rows){
  const total=rows.reduce((s,r)=>s===null||!Number.isSafeInteger(r.grossCents??r.cents)?null:s+(r.grossCents??r.cents),0);
  return total===null?null:Math.round(total/3);
 }
 function measures(engine,report,capacity,minimum){
  const rows=report.events.rows,income=monthly(rows.filter(r=>r.kind==='income')),bills=monthly(rows.filter(obligation));
  const living=report.daily===null?null:report.daily*30;
  const purchases=monthly(rows.filter(r=>r.kind==='purchase'));
  const complete=report.analysis.complete&&!report.unknownCredit&&!report.utilitiesUnplanned;
  const free=income!==null&&bills!==null&&living!==null&&purchases!==null&&!report.unknownCredit&&!report.utilitiesUnplanned?income-bills-living-purchases:null;
  const knownBills=monthly(rows.filter(r=>obligation(r)&&Number.isSafeInteger(r.grossCents??r.cents)));
  const knownTotal=living===null||purchases===null?null:knownBills+living+purchases;
  const knownFree=income===null||knownTotal===null?null:income-knownTotal;
  const partial=report.unknownCredit||report.utilitiesUnplanned||bills===null;
  const protectedView=complete&&minimum>report.daily?replay(engine,report,rows,report.opening,minimum,minimum):report;
  return {income,bills:report.unknownCredit||report.utilitiesUnplanned?null:bills,living,free,knownBills,knownTotal,knownFree,partial,
   savings:complete&&minimum!==null?capacity(protectedView,Number.MAX_SAFE_INTEGER,0,bills+Math.max(minimum,report.daily)*30,false).repeated:null};
 }
 function run(engine,capacity,base,ctx,actions){
  requireValue(base.keys.length===90,'Нужен прогноз на 90 дней.');
  const baseline=replay(engine,base,base.events.rows,base.opening,ctx.daily,ctx.minimum);
  let rows=baseline.events.rows.map(r=>({...r})),opening=base.opening,daily=ctx.daily;
  let cushion=ctx.reserve,unfunded=0,proceeds=0,immediate=0;
  const payoffs=[],closed=new Set(),month=base.today.slice(0,7);
  const add=(date,kind,name,cents)=>rows.push({date,kind,name,cents});
  function installments(first,count,payment,name){
   requireValue(/^\d{4}-\d{2}-\d{2}$/.test(first)&&first>=base.today&&Number.isInteger(count)&&count>=1&&count<=600&&amount(payment),'Проверь первый срок и платёж по договору.');
   const [y,m,d]=first.split('-').map(Number);
   for(let i=0;i<count;i++){
    const end=new Date(Date.UTC(y,m+i,0));
    end.setUTCDate(Math.min(d,end.getUTCDate()));const key=end.toISOString().slice(0,10);
    if(key>base.keys.at(-1))break;
    add(key,'bill',name,payment);
   }
  }
  // Apply salary changes before shifting dates. Borrowed funds never become wage income.
  const of=kind=>actions.filter(a=>a.kind===kind);
  requireValue(of('salary').length+of('loss').length<=1,'Выбери один вариант изменения зарплаты.');
  requireValue(of('daily').length<=1&&of('delay').length<=1,'Укажи одно значение ежедневных расходов и одну задержку.');
  for(const a of actions){
   if(a.kind==='salary'){
    requireValue(amount(a.base)&&a.base>0,'Укажи новый месячный оклад.');
    rows=rows.map(r=>r.payroll&&!r.received&&r.period>month?{...r,cents:ctx.salary(r,a.base)}:r);
   }else if(a.kind==='loss')rows=rows.filter(r=>!r.payroll||r.received);
   else if(a.kind==='source'){
    requireValue(a.id&&rows.some(r=>r.sourceId===a.id),'Выбери ожидаемый дополнительный доход.');
    rows=rows.filter(r=>r.sourceId!==a.id||r.received);
   }else if(a.kind==='daily'){requireValue(amount(a.amount),'Укажи расходы в день.');daily=a.amount;}
   else if(a.kind==='bonus'){requireValue(amount(a.amount)&&a.amount>0&&base.keys.includes(a.date),'Укажи сумму и дату премии в пределах 90 дней.');add(a.date,'income','Премия',a.amount);}
   else if(a.kind==='purchase'){
    requireValue(amount(a.amount)&&a.amount>0&&base.keys.includes(a.date),'Проверь стоимость и дату покупки.');add(a.date,'purchase',a.name||'Покупка',a.amount);
   }else if(a.kind==='bill'){
    requireValue(amount(a.amount)&&rows.some(r=>r.billId===a.id&&!r.overdue),'Выбери предстоящий регулярный платёж.');
    rows=rows.map(r=>r.billId===a.id&&!r.overdue?{...r,cents:a.amount,grossCents:a.amount}:r);
   }else if(a.kind==='car'||a.kind==='loan'){
    const car=a.kind==='car';
    requireValue(amount(a.amount)&&a.amount>0,'Укажи стоимость или сумму кредита.');
    if(car){
     requireValue(amount(a.down)&&a.down<=a.amount&&amount(a.running),'Проверь первый взнос и расходы на автомобиль.');
     immediate+=a.down;
     installments(base.today,4,a.running,'Расходы на автомобиль');
    }else proceeds+=a.amount;
    const borrowed=car?a.amount-a.down:a.amount;
    if(borrowed){requireValue(a.payment>0&&a.payment*a.term>=borrowed,'Платежи по договору должны покрывать сумму кредита.');installments(a.first,a.term,a.payment,'Платёж по новому кредиту');}
   }
  }
  if(opening!==null)opening+=proceeds-immediate;
  for(const a of of('payoff')){
   const debt=ctx.debts.find(d=>d.id===a.id);
   requireValue(debt&&!closed.has(a.id),'Выбери действующий долг один раз.');
   requireValue(amount(debt.amount)&&amount(debt.held),'Уточни остаток долга и выделенный резерв по выписке.');
   requireValue(opening!==null,'Для погашения нужны фактические остатки.');
   const used=Math.min(debt.amount,debt.held),needed=debt.amount-used;
   if(a.cushion)requireValue(amount(cushion),'Уточни фактическую сумму подушки.');
   const draw=a.cushion?Math.min(cushion,Math.max(0,needed-Math.max(0,opening))):0;
   const gap=Math.max(0,needed-Math.max(0,opening)-draw);
   if(draw)cushion-=draw;
   opening-=needed-draw;unfunded+=gap;closed.add(a.id);
   const removed=rows.filter(r=>r.debtId===a.id);
   rows=rows.filter(r=>r.debtId!==a.id);
   let sum=0,recovered=null;
   for(const date of base.keys){
    sum+=removed.filter(r=>r.date===date).reduce((n,r)=>n+(r.grossCents??r.cents),0);
    if(sum>=debt.amount){recovered=date;break;}
   }
   payoffs.push({name:debt.name,amount:debt.amount,used,draw,gap,recovered,avoided:ctx.unknownDebts?.includes(a.id)?null:monthly(removed)});
  }
  for(const a of of('delay')){
   requireValue(Number.isInteger(a.days)&&a.days>=1&&a.days<=90,'Укажи задержку от 1 до 90 дней.');
   rows=rows.flatMap(r=>{
    if(!r.payroll||r.received)return [r];
    const date=base.keys[base.keys.indexOf(r.date)+a.days];return date?[{...r,date}]:[];
   });
  }
  const after=replay(engine,base,rows,opening,daily,ctx.minimum);
  if(ctx.unknownDebts)after.unknownCredit=ctx.unknownDebts.some(id=>!closed.has(id));
  const hypothetical=unfunded?replay(engine,after,rows,opening+unfunded,daily,ctx.minimum):null;
  let safer=null;
  if(actions.length===1&&actions[0].kind==='purchase'&&baseline.analysis.complete&&!base.unknownCredit&&!base.utilitiesUnplanned){
   const impact=engine.purchaseForecast(baseline.days,actions[0].amount,0);
   if(impact.known&&impact.earliest>actions[0].date&&!baseline.analysis.first)safer=impact.earliest;
  }
  return {baseline,after,hypothetical,payoffs,unfunded,cushion,proceeds,immediate,safer,beforeStats:measures(engine,baseline,capacity,ctx.minimum),afterStats:measures(engine,after,capacity,ctx.minimum),
   conditionalStats:hypothetical?measures(engine,hypothetical,capacity,ctx.minimum):null};
 }
 return {run};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaDecision;
