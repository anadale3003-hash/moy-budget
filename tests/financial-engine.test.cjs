const test = require('node:test');
const assert = require('node:assert/strict');
const {create, balanceColumns} = require('../financial-engine');
const date = value => new Date(value+'T12:00:00');
const iso = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const day='2026-12-02', month='2026-12';
function setup(changes={}, overrides={}) {
  const data = {months:{}, mortgageMonthly:0, debt:0, reserved:0,
    ladder:{reserve:0}, startBalances:{date:day,balances:{family:100}}, receipts:[],
    expenses:[], extraIncomes:[], regularPayments:[], payDays:{advance:16,salary:1}, ...changes};
  const cats = ['family','utilities','savings','other'].map(id=>({id,name:id}));
  const context = {data, month, cats, iso, fromISO:s=>s?date(s):null,
    calendarAddDays:(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n),
    nextPaydays:()=>[],payTypes:()=>['advance','salary'],singlePay:()=>false,salaryNextMonth:()=>true,
    plannedPayday:(key,n)=>date(key+'-'+String(n).padStart(2,'0')),
    plannedSalary:m=>m.salary||0, plannedAdvance:m=>m.advance||0,
    categoryRules:()=>({}),incomeAmountFor:()=>0,...overrides};
  return create(context);
}
test('as-of family balance includes signed corrections and both transfer legs',()=>{
  const e=setup({expenses:[{category:'family',date:day,amount:0.11},{category:'family',date:'2026-12-03',amount:80}],
    wifeAdjustments:[{date:day,amount:-0.22}],transfers:[{date:day,from:'family',to:'other',amount:2.33}]});
  assert.equal(e.categoryBalanceAt('family',day),97.34);
  assert.equal(e.actualMoneyToday(date(day)).available,99.67);
  assert.equal(e.categoryBalanceAt('family','2026-12-01'),null);
});
test('embedded reserve counted once and kept out of available funds',()=>{
  const e=setup({startBalances:{date:day,balances:{savings:9.55,family:1}},
    ladder:{reserve:9.55,included:true,includedAmount:9.55}});
  assert.equal(e.actualMoneyToday(date(day)).total,10.55);
  assert.equal(e.actualMoneyToday(date(day)).available,1);
});
test('mortgage uses changed monthly plan, booked part and reserve separately',()=>{
  const e=setup({months:{'2026-11':{mortgage:55.55}},startBalances:{date:day,mortgage:20,balances:{}},
    regularPayments:[{target:'mortgage',month:'2026-11',date:day,amount:10.01,reserveUsed:3.33}]});
  const m=e.upcomingMortgage(date(day));
  assert.deepEqual([m.plan,m.paid,m.reserve,m.remaining,m.gap],[55.55,10.01,16.67,45.54,28.87]);
});
test('legacy paid month works without payment ledger',()=>{
  assert.equal(setup({mortgageMonthly:55,paidMortgageMonth:'2026-11'}).mortgageForDueDate(date('2026-12-01'),day).remaining,0);
});
test('credit debt ignores future payments and counts both repayment types',()=>{
  const e=setup({debt:100,regularPayments:[{target:'credit',date:day,amount:10.01}],
    earlyRepayments:[{target:'credit',date:day,amount:0.02},{target:'credit',date:'2026-12-03',amount:5}]});
  assert.equal(e.creditOutstanding(day),89.97);
});
test('payday bill and credit gap reduce the daily limit down to a kopeck',()=>{
  const e=setup({debt:10,reserved:2,deadline:'2026-12-05',monthlyBills:[
    {id:'b',name:'Платёж',firstDue:'2026-12-05',category:'other',cents:1000}],
    expenses:[{date:'2026-12-06',billId:'b',billDue:'2026-12-05',amount:10}]});
  const p=e.spendingPlan(100,100,'2026-12-05',day);
  assert.equal(p.total,82); assert.equal(p.daily,27.33);
  assert.equal(e.spendingPlan(100,100,day,day).daily,null);
});
test('account bill subtracts only paid principal and reserve applicable to funding',()=>{
  const e=setup({creditAccounts:[{id:'a',reserveAdjustments:[{date:day,cents:311}]}],
    monthlyBills:[{id:'b',firstDue:day,creditAccount:'a',category:'other',name:'Кредит',cents:2000}],
    expenses:[{billId:'b',date:day,amount:2.22,category:'other'}]});
  const [row]=e.monthlyBillRows('2026-12-03',day);
  assert.deepEqual([row.nextCents,row.reserveCents],[1778,1467]);
});
test('month-end schedule handles February and final partial instalment',()=>{
  const e=setup(), b={firstDue:'2028-01-31',cents:500,totalCents:775};
  assert.deepEqual(e.monthlyBillSchedule(b,'2028-03-01',new Set(['2028-01-31'])),
    {nextDue:'2028-02-29',count:1,nextCents:275,reserveCents:275});
});
test('same-day spending after a spouse reconciliation respects recordedAt',()=>{
  const e=setup({wifeBalanceReports:[{date:day,checkedAt:day+'T12:00',family:12.44}],
    expenses:[{wifeCheck:true,date:day,recordedAt:day+'T13:00',amount:1.55}]});
  assert.equal(e.wifeFunds(day),10.89);
});
test('largest remainder is stable and conserves both columns',()=>{
  const rows=balanceColumns([{a:0.005,b:0.001},{a:0.005,b:0.009}]);
  assert.deepEqual(rows,[{a:0.01,b:0},{a:0,b:0.01}]);
});
test('allocation preserves confirmed receipt and conserves fractional salary plan',()=>{
  const rules={family:{source:'both',mode:'percent',value:33.33},other:{source:'both',mode:'percent',value:66.67}};
  const records=[{id:month+'-advance',month,type:'advance',date:day,amounts:{family:1.01,other:2.33}}];
  const e=setup({months:{[month]:{mortgage:0,advance:3.34,salary:8.88}},receipts:records});
  const plan=e.allocation(day,rules);
  assert.equal(plan.rows.find(r=>r.id==='family').a,1.01);
  for(const [key,total] of [['a',334],['b',888]]){
    assert.equal(plan.rows.reduce((sum,r)=>sum+Math.round(r[key]*100),0),total);
    assert.ok(plan.rows.every(r=>r[key]>=0 && Number(r[key].toFixed(2))===r[key]));
  }
});
test('adaptive carry is shared by the spending limit and purchase scenario',()=>{
  const e=setup({expenses:[{category:'family',date:'2026-11-25',amount:70}],
    months:{[month]:{advance:1,salary:1}}},
    {nextPaydays:()=>[{date:date('2026-12-05'),type:'advance',month}]});
  const p=e.spendingPlan(100,100,'2026-12-05',day);
  assert.equal(p.carry,70);
  assert.equal(p.daily,10);
  assert.equal(p.freeCents,3000);
});
test('cash shortage remains signed while spendable daily amount stops at zero',()=>{
  const p=setup({debt:120,deadline:day}).spendingPlan(100,100,'2026-12-05',day);
  assert.equal(p.freeCents,-2000);
  assert.equal(p.daily,0);
});
test('large mixed ledger preserves cent totals and transfer conservation',()=>{
 const expenses=[],extraIncomes=[],transfers=[];
 let family=500000,savings=250000;
 for(let i=1;i<=10000;i++){
  const amount=i%137+1;
  expenses.push({date:day,category:'family',type:'Продукты',amount:amount/100});
  family-=amount;
  extraIncomes.push({date:day,destination:'family',amount:(i%113+1)/100});
  family+=i%113+1;
  const from=i%2?'family':'savings',to=i%2?'savings':'family';
  transfers.push({date:day,from,to,amount:(i%41+1)/100});
  const delta=(i%2?-1:1)*(i%41+1);
  family+=delta;savings-=delta;
 }
 const e=setup({startBalances:{date:day,balances:{family:5000,savings:2500}},expenses,extraIncomes,transfers});
 assert.equal(e.categoryBalanceAt('family',day),family/100);
 assert.equal(e.categoryBalanceAt('savings',day),savings/100);
 assert.equal(e.actualMoneyToday(date(day)).total,(family+savings)/100);
});
