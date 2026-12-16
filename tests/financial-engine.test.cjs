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

test('actual balances use only posted entries since opening and update on edit and deletion',()=>{
  const expenses=[{date:'2026-12-01',category:'family',amount:999},{date:day,category:'family',amount:50}];
  const engine=setup({expenses,startBalances:{date:day,balances:{family:50}}});
  assert.equal(engine.actualMoneyToday(date(day)).total,0);
  expenses[1].amount=70.25;
  assert.equal(engine.actualMoneyToday(date(day)).available,-20.25);
  expenses.pop();
  assert.equal(engine.actualMoneyToday(date(day)).total,50);
  assert.equal(engine.spendingPlan(50,50,'2026-12-05',day).daily,16.66);
});
test('bank reconciliation is dated and signed, with no change to available money or embedded reserve',()=>{
 const e=setup({startBalances:{date:day,balances:{family:100,savings:10000}},ladder:{reserve:2000,included:true,includedAmount:2000,reserveSince:day},
  confirmedSavings:{base:10000,entries:[],adjustments:[{date:'2026-12-03',cents:50025},{date:'2026-12-04',cents:-10000}]},
  transfers:[{from:'savings',to:'reserve',amount:500,date:'2026-12-03'},{from:'savings',to:'savings',amount:1000,date:'2026-12-04'}]});
 assert.equal(e.categoryBalanceAt('savings',day),8000);
 assert.equal(e.categoryBalanceAt('savings','2026-12-03'),8000.25);
 const money=e.actualMoneyToday(date('2026-12-04'));
 assert.equal(money.savings,7900.25);
 assert.equal(money.total,10500.25);
 assert.equal(money.available,100);
});
test('260: automatic proposal protects every funded obligation and preserves fractional income',()=>{
 const {roundProposal}=require('../financial-engine');
 const plan={bills:[{key:'mortgage',gap:2671600},{key:'credit',gap:1032564}],livingGap:100000};
 const raw={mortgage:2671600,credit:1032564,family:6495836};
 assert.deepEqual(roundProposal(raw,plan),{mortgage:2671600,credit:1032600,family:6495800});
 assert.deepEqual(roundProposal({...raw,family:6495873},plan),{mortgage:2671600,credit:1032600,family:6495837});
 assert.equal(raw.credit,1032564);
 for(let i=1;i<=2000;i++){
  const parts={family:i*12,credit:i*3,mortgage:i*5};
  const proposed=roundProposal(parts,plan);
  assert.equal(Object.values(proposed).reduce((a,b)=>a+b),i*20);
  assert.ok(proposed.credit>=parts.credit&&proposed.mortgage>=parts.mortgage&&proposed.family>=parts.family);
 }
});
test('260: partial payments reduce December reserve only, completion advances to January, removal reopens December',()=>{
 const due='2026-12-05',expenses=[];
 const e=setup({expenses,monthlyBills:[{id:'one',name:'ЖКХ',category:'utilities',firstDue:due,cents:1200000}]});
 const bill=()=>e.monthlyBillRows('2027-01-06','2026-12-15')[0];
 const post=amount=>expenses.push({billId:'one',billDue:due,date:due,amount});
 post(4000.15);post(3000.80);
 assert.equal(bill().nextCents,499905);assert.equal(bill().reserveCents,1699905);
 post(4999.05);
 assert.equal(bill().nextDue,'2027-01-05');assert.equal(bill().nextCents,1200000);
 expenses.pop();assert.equal(bill().nextDue,due);assert.equal(bill().nextCents,499905);
});
test('260: posted card purchases are counted once while the payment reduces outstanding debt',()=>{
 const {familyStats}=require('../financial-engine');
 const d={debt:120,regularPayments:[{target:'credit',amount:100,date:day,purchasesRecorded:true}],expenses:[{category:'family',date:day,amount:100}]};
 assert.equal(setup(d).creditOutstanding(day),20);
 assert.equal(familyStats(d,day,day).total,10000);
});
test('260: utility invoice of 11600 settles 12000, no phantom income or second reserve',()=>{
 const due='2026-12-16',payment={date:due,category:'utilities',type:'ЖКХ',amount:11600};
 const d={expenses:[payment],monthlyBills:[{id:'u',name:'Коммуналка',firstDue:due,category:'family',cents:1200000}],
  startBalances:{date:day,balances:{utilities:11600,family:20000}}};
 const e=setup(d);
 const budget=()=>e.spendingPlan(20000,20000,'2026-12-20',due);
 assert.equal(e.categoryBalanceAt('utilities',due),0);assert.equal(budget().daily,2000);
 Object.assign(payment,{billId:'u',billDue:due});
 assert.equal(budget().reserved,400);assert.equal(budget().daily,4900);
 payment.settlementCents=40000;
 assert.equal(e.categoryBalanceAt('utilities',due),0);assert.equal(budget().daily,5000);
 assert.equal(budget().reserved,0);assert.equal(budget().names.length,0);
 assert.equal(e.monthlyBillRows('2027-01-17',due)[0].reserveCents,1200000);
 assert.equal(require('../financial-engine').familyStats(d,due,due).total,1160000);
 d.expenses.pop();assert.equal(budget().reserved,12000);assert.equal(e.categoryBalanceAt('utilities',due),11600);
});
test('260: confirmed discounts affect only the associated obligation, not cash paid',()=>{
 const d={mortgageMonthly:12000,debt:12000,regularPayments:['mortgage','credit'].map(target=>({target,month,date:day,amount:11600,settlementCents:40000}))};
 const e=setup(d);
 const m=e.mortgageForDueDate(date('2027-01-01'),day);
 assert.equal(m.remaining,0);assert.equal(m.paid,11600);assert.equal(e.mortgageForDueDate(date('2027-02-01'),day).remaining,12000);
 assert.equal(e.regularPaymentSum('credit'),11600);assert.equal(e.creditOutstanding(day),0);
 d.regularPayments.pop();assert.equal(e.creditOutstanding(day),12000);
});
