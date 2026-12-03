const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../saldoza-test/financial-engine.js');
const {build}=require('../saldoza-test/recovery-plan.js');
const keys=Array.from({length:90},(_,i)=>new Date(Date.UTC(2026,11,1+i)).toISOString().slice(0,10));
const event=(day,kind,cents,name=kind,extra={})=>({date:keys[day],kind,cents,name,...extra});
function fixture(opening,daily,rows,options={}){
 const events={rows,todaySpent:0,creditReserve:0,mortgageReserve:0,...options};
 const days=engine.calendarForecast(keys,opening,daily,events);
 return {keys,opening,daily,events,days,analysis:engine.forecastPlan(days,opening,daily,0)};
}
test('stable budget has no crisis panel',()=>assert.equal(build(engine,fixture(9000,100,[]),50,100),null));
test('temporary timing gap is bridged and emergency cash can be returned',()=>{
 const r=build(engine,fixture(0,0,[event(1,'bill',800),event(2,'income',800)]),0,1000);
 assert.equal(r.need,800);assert.equal(r.draw,800);assert.equal(r.reserveAfter,200);assert.equal(r.recurring,false);
 assert.equal(r.refill,keys[3]);assert.equal(r.stable,r.refill);
});
test('recurring essential outflow requires income and prevents a recovery promise',()=>{
 const r=build(engine,fixture(0,100,[0,30,60].map(i=>event(i,'income',2000))),100,9000);
 assert.equal(r.recurring,true);assert.ok(r.monthlyTarget>=1000);assert.equal(r.refill,null);assert.equal(r.stable,null);
});
test('debt burden matters when the essentials-only counterfactual is solvent',()=>{
 const r=build(engine,fixture(9010,100,[event(15,'bill',4000,'Автокредит',{debtType:'loan'})]),100,0);
 assert.equal(r.debtPressure,true);assert.equal(r.remaining,3990);
});
test('mortgage risk respects partial payment and dedicated reserve',()=>{
 const r=build(engine,fixture(100,0,[event(10,'mortgage',900,'Ипотека')],{mortgageReserve:300}),0,500);
 assert.equal(r.draw,500);assert.deepEqual(r.risks,[{date:keys[10],name:'Ипотека',grace:false}]);
});
test('card grace deadline remains visible in the original diagnostic',()=>{
 const r=build(engine,fixture(100,0,[event(7,'bill',300,'Карта',{debtType:'card'})]),0,0);
 assert.equal(r.risks[0].grace,true);assert.equal(r.risks[0].date,keys[7]);
});
test('cut daily spending only as far as required',()=>{
 const r=build(engine,fixture(3000,110,[event(29,'income',3000),event(59,'income',3000)]),95,5000);
 assert.equal(r.rate,100);assert.equal(r.cut,10);assert.equal(r.draw,0);assert.equal(r.stable,keys[0]);
});
test('protected family minimum can leave unavoidable and uncovered shortage',()=>{
 const r=build(engine,fixture(8900,110,[]),100,40);
 assert.equal(r.rate,100);assert.equal(r.need,100);assert.equal(r.remaining,60);assert.equal(r.stable,null);
});
test('no reserve means no withdrawal recommendation',()=>{
 const r=build(engine,fixture(0,0,[event(4,'bill',1234)]),0,0);
 assert.equal(r.draw,0);assert.equal(r.remaining,1234);assert.equal(r.needBy.date,keys[4]);
});
test('postponement is hypothetical, essential purchases can be retained',()=>{
 const p=event(2,'purchase',120,'Шкаф'),report=fixture(100,0,[p]);
 const before=JSON.stringify(report);
 assert.equal(build(engine,report,0,50).draw,0);
 assert.deepEqual(build(engine,report,0,50).deferred,[p]);
 assert.equal(build(engine,report,0,50,new Set([p])).draw,20);
 assert.equal(JSON.stringify(report),before);
});
test('missing minimum and incomplete forecasts never authorize taking money from reserve',()=>{
 const report=fixture(0,2,[]);
 assert.equal(build(engine,report,null,50).draw,undefined);
 assert.equal(build(engine,{...report,unknownCredit:true},0,50).draw,undefined);
});
test('kept payroll and suggested draw suffice when replayed at the recommended rate',()=>{
 const rows=[event(1,'income',50),event(4,'income',20),event(5,'mortgage',75)];
 const report=fixture(12,1,rows),r=build(engine,report,1,1000);
 const days=engine.calendarForecast(keys,report.opening+r.draw,r.rate,report.events);
 assert.ok(days.every(d=>d.low>=0));
 assert.ok(engine.calendarForecast(keys,report.opening+r.draw-1,r.rate,report.events).some(d=>d.low<0));
 assert.ok(r.payments.length);assert.equal(r.remaining,0);
});
test('advisor hides a resolved plan and renders forecast amounts for a mortgage crisis',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const html=fs.readFileSync(path.join(__dirname,'../saldoza-test/index.html'),'utf8');
 const nodes=new Map();
 function element(){return {children:[],parentElement:{},replaceChildren(){this.children=[]},append(el){this.children.push(el)}}}
 function lookup(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)}
 const scope={document:{createElement:element},$:lookup,data:{forecastMinimum:0},purchaseCents:n=>Math.round(n*100),
  SaldozaRecovery:{build},SaldozaFinance:engine,actualReserve:()=>3,formatBudgetDate:String,rub:n=>n+' ₽'};
 for(const name of ['recoveryFor','recoveryAction','renderRecovery']){
  vm.runInNewContext(html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0],scope);
 }
 scope.renderRecovery(fixture(100,0,[event(5,'mortgage',400,'Ипотека')]));
 assert.equal(lookup('recoveryPlan').hidden,false);
 assert.ok(lookup('recoverySteps').children.some(n=>n.textContent.includes('Из подушки потребуется 3 ₽')));
 scope.renderRecovery(fixture(10000,0,[]));
 assert.equal(lookup('recoveryPlan').hidden,true);
});
