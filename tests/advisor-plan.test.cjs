const test=require('node:test');
const assert=require('node:assert/strict');
const advice=require('../saldoza-test/advisor-plan');
const finance=require('../saldoza-test/financial-engine');
const capital=require('../saldoza-test/capital-plan');
const keys=Array.from({length:90},(_,i)=>new Date(Date.UTC(2026,11,i+1)).toISOString().slice(0,10));
function budget(opening,wage,daily=10){
 const rows=[14,44,74].map(i=>({date:keys[i],kind:'income',cents:wage,payroll:'salary'}));
 const events={rows,todaySpent:0,mortgageReserve:0,creditReserve:0};
 const days=finance.calendarForecast(keys,opening,daily,events);
 return {opening,today:keys[0],daily,observedDaily:daily,days,events,analysis:finance.forecastPlan(days,opening,daily,0)};
}
const strategy={input:{security:{},reserveGap:100},plan:{actual:[{date:keys[14],uses:[{id:'reserve',amount:60},{id:'goal',amount:20}]},{date:keys[44],uses:[{id:'reserve',amount:40}]}],goals:[]}};
test('an immediate shortage for living expenses precedes discretionary saving',()=>{
 const r=budget(0,300);assert.equal(advice.priority(r,{need:150},null,strategy).kind,'risk');
 assert.equal(advice.priority(r,{need:150},null,strategy).amount,10);
});
test('a late bill requires action today even if the next shortfall is weeks away',()=>{
 const r=budget(80,100);assert.equal(advice.priority(r,{}, {date:keys[0]},strategy).kind,'overdue');
});
test('distinguishes sustained losses, credit pressure and a temporary gap',()=>{
 const r=budget(0,100);
 for(const [plan,cause] of [[{recurring:true},'income'],[{debtPressure:true},'debt'],[{need:150},'timing'],[{deferred:[{}]},'purchase']])assert.equal(advice.priority(r,plan,null,strategy).cause,cause);
});
test('income covers every daily low including spending before payday, to a kopeck',()=>{
 const r=budget(0,300);const s=advice.income(r,50);assert.equal(s.monthly,300);assert.equal(s.cover,300);assert.equal(s.short,150);assert.equal(s.saving,450);
 const extra=s.saving-s.monthly;
 for(const [i,d] of r.days.entries()){const block=Math.floor(i/30);assert.ok(d.low+(block+1)*extra-block*50>=0);}
});
test('steady-state income target cannot be masked by a large opening balance',()=>{
 assert.equal(advice.income(budget(10000,100),50).saving,350);
 assert.equal(advice.income({...budget(10000,100),observedDaily:null},50),null);
});
test('only contributions assigned to the reserve count toward its confirmed completion date',()=>{
 const before=JSON.stringify(strategy);assert.deepEqual(advice.milestone(strategy),{name:'Подушка',left:100,date:keys[44]});
 assert.equal(JSON.stringify(strategy),before);
});
test('goal income uses the residual gap after already allocated payments',()=>{
 const r=budget(900,300),s={plan:{goals:[{id:'x',name:'Цель',gap:640,targetMonth:'2027-01',needAtDeadline:120,behind:40}]},input:{active:'x'}};
 assert.equal(advice.goalIncome(r,s,advice.income(r,0)).amount,380);
});
test('a transfer to the reserve does not produce growth in net wealth; missing history stays unknown',()=>{
 const old={date:keys[0],assets:700,debt:300,net:400,reserve:100},now={...old,date:keys[30],reserve:140};
 const p=advice.progress(now,old,capital.change);assert.equal(p.net.monthly,0);assert.equal(p.assets.delta,0);assert.equal(p.reserve.delta,40);assert.equal(p.savings,null);assert.equal(advice.progress(now,null,capital.change),null);
});
