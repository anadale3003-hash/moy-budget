const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const engine=require('../financial-engine');
const security=require('../security-plan');
const recovery=require('../recovery-plan');
const health=require('../financial-health');
const keys=Array.from({length:90},(_,i)=>new Date(Date.UTC(2026,11,i+1)).toISOString().slice(0,10));
const timely=[{billId:'a',billDue:'2026-11-29',date:'2026-11-29'}];
const row=(i,kind,cents,extra)=>({date:keys[i],kind,cents,name:kind,...extra});
function calculate({opening=5000,reserve=5000,minimum=10,daily=10,salary=2000,bills=[],expenses=timely,interest=[],schedules=[],extraRows=[]}={}){
 const rows=[...bills,...extraRows,...[2,32,62].map(i=>row(i,'income',salary,{payroll:'salary'}))];
 const events={rows,todaySpent:0,creditReserve:0,mortgageReserve:0};
 const days=engine.calendarForecast(keys,opening,daily,events);
 const report={opening,events,days,keys,today:keys[0],daily,analysis:engine.forecastPlan(days,opening,daily,0,minimum)};
 const profile={reserve,minimum},plan=recovery.build(engine,report,minimum,reserve);
 const info=security.assess(engine,recovery,report,profile);
 const timing=health.paymentHistory(report,expenses);
 const independent=health.capitalCovers(report,info,interest,schedules);
 return {result:health.evaluate(report,plan,info,reserve,timing,independent),plan,info,report};
}
test('current essential shortfall takes priority over assets',()=>{
 const {result}=calculate({opening:2});assert.equal(result.stage,'crisis');assert.ok(result.score[1]<=39);
});
test('recoverable future shortfall is stabilization',()=>{
 const {result}=calculate({opening:15});assert.equal(result.stage,'stabilizing');assert.ok(result.score[1]<=59);
});
test('high debt lowers its own factor even with cash to cover it',()=>{
 const {result}=calculate({bills:[10,40,70].map(i=>row(i,'mortgage',1200))});
 assert.equal(result.parts.find(p=>p.key==='debt').points,0);
});
test('stable budget without reserve is protection',()=>{
 const {result,info}=calculate({reserve:0});assert.equal(result.stage,'protection');assert.ok(info.gap>0);
});
test('funded reserve alone is insufficient for capital growth',()=>{
 const {result,info}=calculate({salary:0});assert.equal(info.gap,0);assert.equal(result.stage,'protection');
});
test('capacity for regular saving is measured even after reserve is full',()=>{
 const {result,info}=calculate();assert.equal(result.stage,'growth');assert.ok(info.capacity.repeated>0);assert.equal(info.savings.accumulated,0);
});
test('loss and restoration of reserve change the score in both directions',()=>{
 const full=calculate().result.score[0],low=calculate({reserve:20}).result.score[0];
 assert.ok(low<full);assert.equal(calculate().result.score[0],full);
});
test('unknowns give a range or no score',()=>{
 assert.equal(calculate({minimum:null}).result.score,null);
 const {result}=calculate({expenses:[]});assert.equal(result.score[1]-result.score[0],15);
});
test('known arrears cap a high raw score even without forecast deficit',()=>{
 const {result}=calculate({bills:[row(0,'bill',10,{overdue:true})]});
 assert.equal(result.stage,'crisis');assert.ok(result.parts.reduce((n,p)=>n+p.points,0)>75);assert.equal(result.score[1],39);
});
test('late partial repayments count once per due date',()=>{
 const expenses=['2026-11-29','2026-11-30'].map(date=>({date,billDue:'2026-11-28',billId:'card',creditAccount:'card'}));
 assert.deepEqual(health.paymentHistory({today:keys[0],events:{rows:[]}},expenses),{count:1,late:1,overdue:undefined});
});
test('independence requires six closed months and three projected periods of identified capital income',()=>{
 const interest=Array.from({length:6},(_,i)=>({source:'Проценты по вкладу',amount:10,date:new Date(Date.UTC(2026,5+i,15)).toISOString().slice(0,10)}));
 const schedules=[{id:'bank',name:'Проценты по вкладу'}];
 const extraRows=[4,34,64].map(i=>row(i,'income',1000,{sourceId:'bank'}));
 assert.equal(calculate({interest,schedules,extraRows}).result.stage,'independent');
 assert.notEqual(calculate({interest:interest.slice(1),schedules,extraRows}).result.stage,'independent');
 assert.notEqual(calculate({interest,schedules,extraRows:extraRows.slice(1)}).result.stage,'independent');
});
test('advisor renders one action; simulation stays in calendar, reserve in savings',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../saldoza-test/index.html'),'utf8');
 assert.equal(html.split('id="scenarioPanel"').length,2);
 assert.doesNotMatch(html,/id="(?:purchaseCheckOpen|securityAdvisor|securitySavings)"/);
 assert.ok(html.indexOf('id="scenarioReserve"')<html.indexOf('id="moneyCalendarDialog"'));
 const {report,info}=calculate();
 const nodes=new Map();
 function el(){return {hidden:false,closest:()=>null,children:[],replaceChildren(){this.children=[];},append(x){this.children.push(x);}};}
 const get=id=>{assert.ok(html.includes('id="'+id+'"'));if(!nodes.has(id))nodes.set(id,el());return nodes.get(id);};
 const context={$:get,prediction:()=>report,securityProfile:()=>({reserve:5000}),recoveryFor:()=>null,
  SaldozaAdvisor:require('../saldoza-test/advisor-plan'),purchaseCents:Number,advisorObservation:()=>({date:report.today}),SaldozaCapital:{},
  capitalStrategy:()=>({liabilities:{debts:[],cards:[]},input:{security:info,reserveGap:100},plan:{goals:[],actual:[{date:report.today,uses:[{id:"goal",name:"Цель",amount:100}]}]}}),
  document:{createElement:el},SaldozaSecurity:{assess:()=>info},SaldozaHealth:health,SaldozaFinance:engine,SaldozaRecovery:recovery,
  data:{expenses:timely,salaryConfig:{base:0}},rub:String,formatBudgetDate:String,renderRecovery(){}};
 report.observedDaily=report.daily;
 vm.runInNewContext(html.match(/^function renderPersonalAdvice\([^]*?^\}/m)[0],context);
 vm.runInNewContext(html.match(/^function capitalAction\([^]*?^\}/m)[0],context);
 vm.runInNewContext(html.match(/^function renderEarlyAlerts\([^]*?^\}/m)[0],context);
 context.renderEarlyAlerts();context.renderEarlyAlerts();
 assert.match(get('adviceOpening').textContent,/С выплаты/);assert.equal(get('healthStage').textContent,'Рост капитала');
 assert.equal(get('healthFactors').children.length,7);assert.ok(get('healthFactors').children.every(p=>!p.textContent.includes('С выплаты')));
});
