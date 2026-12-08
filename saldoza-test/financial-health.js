// Inputs are the ordinary forecast, recovery plan and reserve assessment. No storage or clock.
const SaldozaHealth=(()=>{
 const weights={coverage:20,payments:15,debt:10,reserve:15,forecast:25,shock:10,saving:5};
 const stages={unknown:'Недостаточно данных',crisis:'Кризис',stabilizing:'Стабилизация',protection:'Защита',growth:'Рост капитала',independent:'Финансовая независимость'};
 function paymentHistory(report,expenses){
  const from=Date.parse(report.today)-89*86400000;
  const dated=expenses.filter(e=>e.billDue&&e.date<=report.today&&Date.parse(e.billDue)>=from&&e.billDue<=report.today);
  const dates=new Map();
  for(const entry of dated){
   if(entry.creditAccount&&entry.date<=entry.billDue)continue;
   const key=entry.billId+'|'+entry.billDue;
   dates.set(key,dates.get(key)||entry.date>entry.billDue);
  }
  const late=[...dates.values()].filter(Boolean).length;
  const overdue=report.events.rows.find(r=>r.overdue);
  return {overdue,late,count:dates.size};
 }
 // Recorded deposit interest must cover needs in each of six closed months.
 // Require matching scheduled income in each future 30-day interval as well.
 function capitalCovers(report,security,incomes,schedules){
  if(security.error)return false;
  const needs=security.monthlyBills+security.monthlyLiving;
  if(!(needs>0))return false;
  const [year,month]=report.today.split('-').map(Number);
  const history=new Map();
  for(const entry of incomes){
   if(entry.source!=='Проценты по вкладу'||!(entry.amount>0))continue;
   const key=entry.date.slice(0,7);
   history.set(key,(history.get(key)||0)+Math.round(entry.amount*100));
  }
  for(let i=1;i<=6;i++){
   const key=new Date(Date.UTC(year,month-1-i,1)).toISOString().slice(0,7);
   if((history.get(key)||0)<needs)return false;
  }
  const sources=new Set(schedules.filter(s=>s.name==='Проценты по вкладу').map(s=>s.id));
  const periods=[0,0,0];
  for(const row of report.events.rows){
   const day=report.keys.indexOf(row.date);
   if(day>=0&&day<90&&row.kind==='income'&&sources.has(row.sourceId))periods[Math.floor(day/30)]+=row.cents;
  }
  return periods.every(value=>value>=needs);
 }
 function evaluate(report,plan,security,reserve,timing,independent=false){
  const first=report.analysis.first;
  const crisis=!!(timing.overdue||report.opening<0||plan?.recurring||plan?.needBy?.date===report.today);
  const complete=report.days.length===90&&report.analysis.complete&&!security.error;
  const parts=[];
  function part(key,title,fraction,reason){
   parts.push({key,title,max:weights[key],points:fraction==null?null:Math.round(weights[key]*fraction),reason});
  }
  if(complete){
   const {monthlyIncome:income,monthlyBills,monthlyLiving,monthlyDebt,recommended,runway,capacity}=security;
   const needs=monthlyBills+monthlyLiving;
   const coverage=needs?income/needs:Infinity;
   part('coverage','Доходы и необходимые расходы',coverage>=1.2?1:coverage>=1?.75:coverage>=.8?.4:0,
    coverage>=1.2?'Доходы покрывают минимум с запасом.':coverage>=1?'Доходы покрывают минимум с небольшим запасом.':'Доходов не хватает на необходимые расходы.');
   part('payments','Оплата в срок',timing.overdue?0:timing.count?1-timing.late/timing.count:null,
    timing.overdue?'Есть платёж с прошедшим сроком.':timing.count?'Платежей с известным сроком: '+timing.count+', из них позже срока: '+timing.late+'.':'Нет записей, по которым можно проверить срок оплаты.');
   const debt=monthlyDebt?(income?monthlyDebt/income:Infinity):0;
   part('debt','Кредитная нагрузка',debt<=.2?1:debt<=.35?.65:debt<=.5?.3:0,
    income?'На долги уходит около '+Math.round(debt*100)+'% ожидаемого дохода.':monthlyDebt?'Предстоят выплаты по долгам без ожидаемых доходов.':'В прогнозе нет выплат по долгам.');
   part('reserve','Подушка',recommended?Math.min(1,reserve/recommended):1,security.gap?'Подушка ниже расчётного ориентира.':'Расчётный резерв обеспечен.');
   part('forecast','Прогноз на 90 дней',first?(plan?.need?0:.4):1,first?'Есть день с нехваткой денег.':'Прогноз проходит без нехватки.');
   part('shock','Потеря зарплаты',Math.min(1,runway.days/90),'Без зарплаты деньги покрывают '+(runway.atLeast?'не менее ':'')+runway.days+' дн.');
   part('saving','Свободные деньги для накоплений',capacity.repeated>0?1:capacity.accumulated>0?.4:0,
    capacity.repeated?'Во всех трёх периодах есть безопасная сумма.':capacity.accumulated?'Можно отложить только с отдельных выплат.':'Свободные суммы для пополнений пока не видны.');
  }
  const stage=crisis?'crisis':first?'stabilizing':!complete?'unknown':independent&&!security.gap?'independent':security.gap||!security.capacity.repeated?'protection':'growth';
  const low=parts.reduce((sum,p)=>sum+(p.points??0),0);
  const unknown=parts.filter(p=>p.points===null).reduce((sum,p)=>sum+p.max,0);
  const cap=crisis?39:first?59:100;
  const score=complete?[Math.min(low,cap),Math.min(low+unknown,cap)]:null;
  return {stage,title:stages[stage],parts,score,cap,overdue:timing.overdue,
   next:{unknown:'Для оценки нужны реальные остатки, семейный минимум и полный прогноз выплат и платежей.',
    crisis:'Сначала покрой необходимые расходы и платежи с наступившим сроком.',
    stabilizing:'Для перехода к защите нужен прогноз без нехватки на все 90 дней.',
    protection:security.gap?'Для роста капитала нужны полная подушка и свободные деньги с регулярных выплат.':'Для роста капитала нужны устойчивые свободные суммы после обязательных расходов.',
    independent:'Сохраняй покрытие необходимых расходов доходом от капитала при изменении ставок и расходов.',
    growth:'Для подтверждения независимости нужна история устойчивых доходов именно от капитала.'}[stage]};
 }
 return {evaluate,paymentHistory,capitalCovers};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaHealth;
