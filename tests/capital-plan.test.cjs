const test=require('node:test'),assert=require('node:assert/strict');
const core=require('../saldoza-test/capital-plan');
const today='2026-12-05',keys=[today,'2027-03-04'];
function budget(changes={}){
 const payments=[{date:'2026-12-16',amount:501},{date:'2027-01-15',amount:500},{date:'2027-02-16',amount:500}];
 return {report:{today,keys,analysis:{}},security:{capacity:{payments,repeated:500}},reserveGap:0,goals:[],...changes};
}
const goal=(id,target,saved=0,targetMonth='2027-01')=>({id,name:id,target,saved,targetMonth});
test('cash cannot be assigned during deficit, arrears or incomplete forecast',()=>{
 for(const b of [budget({overdue:true}),budget({report:{today,keys,analysis:{first:{}}}}),budget({security:{error:'unknown'}})]){
  const r=core.allocate(b);assert.equal(r.monthly,0);assert.deepEqual(r.actual,[]);assert.deepEqual(r.capital,[]);
 }
});
test('card protection precedes reserve, then a confirmed loan saving and goals',()=>{
 const r=core.allocate(budget({cards:[{id:'card',left:200}],reserveGap:100,debt:{id:'loan',left:100},goals:[goal('house',90)]}));
 assert.deepEqual(r.actual[0].uses.map(u=>u.amount),[200,100,100,90,11]);
});
test('safe contributions are used exactly once, including final kopeck',()=>{
 const r=core.allocate(budget({goals:[goal('b',900),goal('a',1200,400)],active:'a'}));
 assert.equal(r.goals[0].id,'a');assert.equal(r.goals[0].end,'2027-01-15');
 for(const p of r.actual)assert.equal(p.uses.reduce((s,u)=>s+u.amount,0),p.amount);
 assert.equal(r.goals[1].needAtDeadline,699);
});
test('high debt protects liquidity pending a contract comparison',()=>{
 const r=core.allocate(budget({highDebt:true,reserveGap:200}));
 assert.equal(r.actual[0].uses[0].id,'reserve');assert.equal(r.actual[0].uses[1].id,'review');assert.deepEqual(r.capital,[]);
});
test('contracts can favour either option; unknown tax or liquidity gives no verdict',()=>{
 const quote={principal:100000,months:12,savedInterest:8100,fee:100,depositRate:10,tax:1000,confirmed:true};
 assert.equal(core.compare(quote).difference,-1000);assert.equal(core.compare({...quote,savedInterest:11000}).difference,1900);
 assert.equal(core.compare({...quote,tax:null}),null);assert.equal(core.compare({...quote,confirmed:false}),null);
});
test('zero yield separates opening balance, contributions and purchasing power',()=>{
 const r=core.project(today,10000,[{date:'2027-01-05',amount:155}],0,0);
 assert.deepEqual(r.map(x=>x.months),[6,12,36,60,120]);assert.deepEqual(r[1],{months:12,balance:10155,added:155,interest:0,real:10155});
});
test('positive return compounds and inflation lowers real value',()=>{
 const r=core.project(today,100000,[],10,5)[1];
 assert.ok(Math.abs(r.balance-110000)<=3);assert.equal(r.real,Math.round(r.balance/1.05));assert.ok(r.real<r.balance);
});
test('changed income propagates from new capacity into the long-term model',()=>{
 const normal=core.allocate(budget()),cut=core.allocate(budget({security:{capacity:{payments:[],repeated:100}}}));
 assert.equal(normal.monthly,500);assert.equal(cut.monthly,100);
 assert.ok(core.project(today,0,normal.capital,0,0)[4].balance>core.project(today,0,cut.capital,0,0)[4].balance);
});
test('unreachable deadline has a priced shortfall and a later conditional date',()=>{
 const b=budget({goals:[goal('house',6000)]}),r=core.allocate(b).goals[0];
 assert.equal(r.needAtDeadline,4999);assert.ok(r.end>'2027-01-31');
 assert.ok(core.allocate(b,1.2).goals[0].end<core.allocate(b,.8).goals[0].end);
});
test('bank limits and transfers between envelopes do not increase capital',()=>{
 const debt=[{amount:200,limit:999999}],one=core.position(5000,1000,500,debt),two=core.position(5000,1200,300,debt);
 assert.equal(one.net,4800);assert.equal(core.change(two.net,one.net,30).monthly,0);
 assert.equal(core.position(100,20,20,[{amount:null}]).net,null);
});
test('read-only modeling preserves actual dates, balances and assignments',()=>{
 const input=budget({goals:[goal('car',1033,28)]});const snapshot=JSON.stringify(input);
 const p=core.allocate(input);core.project(today,900,p.capital,5,4);assert.equal(JSON.stringify(input),snapshot);
});
test('without a deficit the scheduled free amounts survive unchanged',()=>{
 const b=budget(),p=core.allocate(b);assert.equal(p.monthly,500);
 assert.deepEqual(p.actual.map(x=>x.amount),[501,500,500]);assert.equal(p.actual[0].uses[0].id,'capital');
});
test('liquid projection counts earmarked assets and contributions once and earns interest only on free funds',()=>{
 const r=core.project(today,0,[],25,0,5000,[{date:today,amount:35}])[1];
 assert.deepEqual(r,{months:12,balance:5035,added:35,interest:0,real:5035});
 const p=core.allocate(budget({reserveGap:100,goals:[goal('car',50)]}));
 assert.equal(p.earmarked[0].amount,150);assert.equal(p.capital[0].amount,351);
});
test('shipped strategy adapter uses the reserve target and omits money already budgeted for a card',()=>{
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../saldoza-test/index.html'),'utf8');
 const vm=require('node:vm');
 const report={...budget().report},info=budget().security,profile={reserve:40};
 const data={closedLegacy:{mortgage:true},deadline:'2027-01-03',creditAccounts:[],monthlyBills:[]};
 const context={SaldozaCapital:core,data,capitalSnapshot:()=>({settings:{reserveTarget:2}}),
  purposeBalances:()=>({goals:[{id:'home',name:'Дом',target:100,saved:0}]}),
  purchaseCents:n=>n==null?null:Math.round(n*100),creditOutstanding:()=>12,regularCreditAvailable:()=>3,
  capitalOffer:()=>null,rub:String,formatBudgetDate:String};
 report.events={rows:[]};info.recommended=100;
 for(const name of ['capitalLiabilities','capitalStrategy','capitalAction']){
  vm.runInNewContext(html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0],context);
 }
 let strategy=context.capitalStrategy(report,info,profile);
 assert.equal(strategy.input.reserveGap,160);assert.equal(strategy.input.cards.length,0);
 assert.match(context.capitalAction(strategy),/Подушка/);
 data.deadline='2027-04-04';strategy=context.capitalStrategy(report,info,profile);
 assert.equal(strategy.input.cards[0].left,900);assert.match(context.capitalAction(strategy),/Кредитка/);
});
