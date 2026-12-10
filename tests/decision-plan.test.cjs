const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../financial-engine');
const {savingsPlan}=require('../security-plan');
const {run}=require('../decision-plan');
const keys=Array.from({length:90},(_,i)=>new Date(Date.UTC(2026,11,i+1)).toISOString().slice(0,10));
const row=(i,kind,cents,extra={})=>({date:keys[i],name:kind,kind,cents,...extra});
const wage=(i,n)=>row(i,'income',n,{payroll:'salary',period:keys[i].slice(0,7)});
function simulate(actions,{rows=[],opening=20000,daily=10,debts=[],reserve=1000,ctx={},events={}}={}){
 const b={today:keys[0],opening,daily:999,keys,events:{rows,todaySpent:0,creditReserve:0,mortgageReserve:0,...events}};
 const c={debts,daily,reserve,minimum:0,...ctx},original=JSON.stringify([b,c,actions]);
 const r=run(engine,savingsPlan,b,c,actions);assert.equal(JSON.stringify([b,c,actions]),original);return r;
}
for(const [id,kind] of [['legacy-card','credit'],['consumer','bill'],['legacy-mortgage','mortgage']]){
 test('full payoff removes only the selected schedule: '+id,()=>{
  const r=simulate([{kind:'payoff',id}],{debts:[{id,name:id,amount:3100,held:0}],rows:[
   row(10,kind,1500,{debtId:id}),row(40,kind,1600,{debtId:id}),row(10,kind,200,{debtId:'other'})]});
  assert.equal(r.after.opening,16900);assert.equal(r.after.days[10].cost,200);assert.equal(r.after.days[40].cost,0);
  assert.equal(r.payoffs[0].recovered,keys[40]);assert.equal(r.baseline.days[89].balance,r.after.days[89].balance);
 });
}
test('partial principal already posted, funded instalment and ordinary cash counted once',()=>{
 const r=simulate([{kind:'payoff',id:'a'}],{debts:[{id:'a',amount:7001,held:1201}],rows:[row(4,'bill',5800,{debtId:'a',grossCents:7001})]});
 assert.equal(r.after.opening,14200);assert.equal(r.payoffs[0].used,1201);assert.equal(r.after.days[4].balance,r.baseline.days[4].balance);
});
test('payoff never spends the emergency reserve implicitly and preserves negative forecast',()=>{
 const p={opening:200,debts:[{id:'a',amount:1201,held:100}]};
 const r=simulate([{kind:'payoff',id:'a'}],p);
 assert.equal(r.unfunded,901);assert.equal(r.after.opening,-901);assert.equal(r.cushion,1000);assert.equal(r.hypothetical.opening,0);
 const explicit=simulate([{kind:'payoff',id:'a',cushion:true}],p);
 assert.equal(explicit.unfunded,0);assert.equal(explicit.cushion,99);assert.equal(explicit.hypothetical,null);
});
test('two payoffs cannot spend the same reserve twice',()=>{
 const r=simulate(['a','b'].map(id=>({kind:'payoff',id,cushion:true})),{opening:0,reserve:100,debts:['a','b'].map(id=>({id,amount:90,held:0}))});
 assert.deepEqual(r.payoffs.map(x=>x.draw),[90,10]);assert.equal(r.unfunded,80);
});
test('raise and cut reuse payroll engine callback only for eligible periods',()=>{
 for(const pay of [3500,1000]){
  const r=simulate([{kind:'salary',base:pay}],{rows:[wage(5,2000),wage(35,2000)],ctx:{salary:(_,base)=>base-120}});
  assert.equal(r.after.days[5].income,2000);assert.equal(r.after.days[35].income,pay-120);
  assert.equal(r.baseline.days[35].income,2000);
 }
});
test('job loss preserves posted pay and other income',()=>{
 const r=simulate([{kind:'loss'}],{rows:[{...wage(0,300),received:true},wage(35,900),row(4,'income',120,{sourceId:'extra'})]});
 assert.equal(r.after.days[0].income,300);assert.equal(r.after.days[35].income,0);assert.equal(r.after.days[4].income,120);
});
test('one-off purchase at actual spending, signed balances and 90 individual days',()=>{
 const r=simulate([{kind:'purchase',date:keys[15],amount:10000}],{opening:8000});
 assert.equal(r.after.days.length,90);assert.equal(r.baseline.days[15].balance,7840);assert.equal(r.after.days[15].balance,-2160);
 assert.equal(r.after.analysis.first.date,keys[15]);assert.equal(r.beforeStats.living,r.afterStats.living);
});
test('new credit is spendable cash, never salary; repayments clamp to month end',()=>{
 const r=simulate([{kind:'loan',amount:2500,term:3,payment:1000,first:'2026-12-31'}]);
 assert.equal(r.after.opening,22500);assert.equal(r.afterStats.income,0);
 assert.deepEqual(r.after.events.rows.map(x=>x.date),['2026-12-31','2027-01-31','2027-02-28']);
});
test('car accounts for down payment, financing and running costs once',()=>{
 const r=simulate([{kind:'car',amount:6000,down:3000,running:120,term:3,payment:1010,first:keys[31]}]);
 assert.equal(r.after.opening,17000);assert.equal(r.after.days[0].cost,120);assert.equal(r.after.days[31].cost,1130);
});
test('combined decisions modify daily spending, bills, a secondary source and payday together',()=>{
 const rows=[wage(15,1000),row(2,'income',200,{sourceId:'extra'}),row(3,'bill',220,{billId:'b'})];
 const r=simulate([{kind:'daily',amount:21},{kind:'bill',id:'b',amount:300},{kind:'source',id:'extra'},{kind:'delay',days:15}],{rows});
 assert.equal(r.after.days[2].income,0);assert.equal(r.after.days[3].cost,300);assert.equal(r.after.days[30].income,1000);
 assert.equal(r.after.days[89].balance,20000-21*90-300+1000);
});
test('unknowns stay unknown; neither history nor future payments can be invented',()=>{
 const r=simulate([],{daily:null});assert.equal(r.afterStats.free,null);assert.equal(r.after.days[89].balance,null);
 assert.throws(()=>simulate([{kind:'payoff',id:'m'}],{debts:[{id:'m',held:0,amount:null}]}),/остаток/);
 const missing=simulate([{kind:'payoff',id:'a'}],{debts:[{id:'a',amount:10,held:0}],ctx:{unknownDebts:['a']}});
 assert.equal(missing.payoffs[0].avoided,null);
});
test('a gross salary change crosses the tax threshold using actual prior pay and preserves the baseline cache',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
 const cache=new Map(),data={months:{},receipts:[],salaryConfig:{base:200000,mode:'gross',taxMethod:'auto',taxRate:13},payDays:{salary:15}};
 const scope={data,payrollTaxYears:cache,num:Number,singlePay:()=>true,payPeriodDays:()=>({total:20,first:10}),
  iso:d=>d.toISOString().slice(0,10),receiptPayday:p=>new Date(p+'-15T12:00Z')};
 for(const fn of ['annualPayrollTax','forecastTaxYear','payrollForecast']){
  vm.runInNewContext(html.match(new RegExp('^function '+fn+'\\([^]*?^\\}','m'))[0],scope);
 }
 const pay=change=>scope.payrollForecast({},'2026-11','2026-10-31',change).salaryForecast;
 assert.equal(pay(),174000);const original=cache.get(2026);
 assert.equal(pay({period:'2026-11',base:500000}),433000);
 assert.equal(pay({period:'2026-11',base:100000}),87000);
 assert.equal(cache.get(2026),original);assert.equal(pay(),174000);
});
test('scenario analysis recalculates the safe limit and minimum-spending warning',()=>{
 const r=simulate([{kind:'daily',amount:2}],{opening:900,daily:1,ctx:{minimum:11}});
 assert.equal(r.after.days.length,90);
 assert.equal(r.after.analysis.limit,10);
 assert.equal(r.after.safeDaily,10);
 assert.equal(r.after.analysis.belowMinimum,true);
 assert.equal(r.after.analysis.first,null);
});
