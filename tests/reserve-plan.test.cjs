const test=require('node:test');
const assert=require('node:assert/strict');
const {reservePlan,create,calendarForecast}=require('../financial-engine');
const today='2026-12-14';
const bill=(key,cents,due='2026-12-24',priority=1)=>({key,cents,due,priority});
function plan(obligations,balances={},minimum=0,amount=0,early=false,date=today){
 const args={today:date,obligations,balances,minimum};
 const before=JSON.stringify(args);
 const result=reservePlan(args,amount,early);
 assert.equal(JSON.stringify(args),before);
 assert.equal(Object.values(result.amounts).reduce((s,x)=>s+x,0),amount);
 return result;
}
test('daily income protects a living floor and reports the shortfall without forecasting receipts',()=>{
 const rows=[bill('mortgage',3000000)];
 const balances={mortgage:1000000};
 const low=plan(rows,balances,50000,150000);
 assert.equal(low.bills[0].daily,200000);
 assert.deepEqual(low.amounts,{family:50000,mortgage:100000});
 assert.equal(low.deficit,100000);
 const high=plan(rows,balances,50000,400000);
 assert.deepEqual(high.amounts,{family:200000,mortgage:200000});
 assert.equal(high.surplus,150000);
 assert.deepEqual(plan(rows,balances,50000,400000,true).amounts,{family:50000,mortgage:350000});
});
test('missed days, cent rounding and a fully funded debt',()=>{
 const rows=[bill('credit',3000000)];
 assert.equal(plan(rows,{credit:1000000},0,0,false,'2026-12-18').required,333334);
 assert.equal(plan(rows,{credit:3000000},0,50000,true).amounts.family,50000);
 assert.equal(plan(rows,{credit:3000000}).bills[0].gap,0);
});
test('overdue debt first, then due date and then priority, even across a year boundary',()=>{
 const rows=[bill('account-late',100000,'2027-01-05'),bill('utilities',100000,'2026-12-15',2),
  bill('account-soon',60000,'2026-12-15'),bill('credit',80000,'2026-12-10')];
 const r=plan(rows,{},0,150000);
 assert.equal(r.amounts.credit,80000);
 assert.equal(r.amounts['account-soon'],60000);
 assert.equal(r.amounts.utilities,10000);
 assert.equal(r.amounts['account-late'],0);
 assert.equal(r.bills.at(-1).days,22);
});
test('one balance covers only one obligation at a time, before and after a contribution',()=>{
 const rows=[bill('utilities',80000),bill('utilities',70000,'2026-12-29')];
 const r=plan(rows,{utilities:100000},0,800000,true);
 assert.deepEqual(r.bills.map(b=>b.held),[80000,20000]);
 assert.equal(r.amounts.utilities,50000);
 assert.equal(r.amounts.family,750000);
 assert.equal(plan(rows,{utilities:150000}).required,0);
});
test('no obligations or future receipts required',()=>{
 assert.deepEqual(plan([],{},0,12345).amounts,{family:12345});
 assert.equal(plan([],{family:3000},10000,5000).deficit,2000);
});
test('one split is counted once across cash, savings and three debt reserves, including edit and delete',()=>{
 const date=s=>new Date(s+'T00:00:00Z'),iso=d=>d.toISOString().slice(0,10);
 const split={date:today,amount:1500,destination:'split',amounts:{family:500,utilities:100,savings:200,mortgage:300,credit:250,'account-a':150}};
 const data={startBalances:{date:today,balances:{}},expenses:[],receipts:[],regularPayments:[],creditAccounts:[{id:'a'}],extraIncomes:[split],ladder:{reserve:0}};
 const engine=create({data,iso,fromISO:date,cats:['family','utilities','savings','other'].map(id=>({id}))});
 const read=()=>engine.actualMoneyToday(date(today));
 assert.equal(read().total,1500);assert.equal(read().available,600);assert.equal(read().reserve,700);
 assert.equal(engine.accountReserveCents('a',today),15000);
 const [d]=calendarForecast([today],60000,0,{rows:[{date:today,kind:'mortgage',cents:30000},{date:today,kind:'credit',cents:25000}],mortgageReserve:30000,creditReserve:25000});
 assert.equal(d.cost,0);
 split.amounts.credit=0;split.amounts.family=750;
 assert.equal(read().total,1500);assert.equal(read().available,850);
 data.extraIncomes=[];
 assert.equal(read().total,0);assert.equal(read().reserve,0);
});
test('a second same-day receipt tops up the missing part only, next day starts afresh',()=>{
 const snapshot={today,obligations:[bill('credit',3000000)],balances:{credit:1100000},addedToday:{credit:100000}};
 assert.equal(reservePlan(snapshot,100000).amounts.credit,100000);
 snapshot.balances.credit+=100000;snapshot.addedToday.credit+=100000;
 assert.equal(reservePlan(snapshot,60000).amounts.family,60000);
 assert.equal(reservePlan({...snapshot,today:'2026-12-15',addedToday:{}}).required,200000);
});

const {flexAllocation}=require('../financial-engine');
const shares=Object.fromEntries(Object.entries({family:50,utilities:10,savings:15,other:25}).map(([key,value])=>[key,{mode:'percent',value}]));
test('flex income distributes all free money, including the final kopeck',()=>{
 const snapshot={today,balances:{},obligations:[]};
 const split=n=>flexAllocation(snapshot,n,false,shares).amounts;
 assert.deepEqual(split(500000),{family:250000,utilities:50000,savings:75000,other:125000});
 assert.deepEqual(flexAllocation({...snapshot,balances:{family:-10000}},500000,false,shares).amounts,split(500000));
 for(let n=1;n<301;n++)assert.equal(Object.values(split(n)).reduce((a,b)=>a+b),n);
 assert.equal(split(1).family,1);
});
test('living floor, mortgage, credit and utilities come before percentages, once per day',()=>{
 const snapshot={today,minimum:50000,balances:{mortgage:1000000,credit:500000},
  obligations:[bill('mortgage',3000000),bill('credit',1000000),bill('utilities',500000)]};
 const low=flexAllocation(snapshot,150000,false,shares);
 assert.equal(low.deficit,200000);
 assert.equal(low.amounts.family,50000);
 assert.equal(low.amounts.mortgage,100000);
 const full=flexAllocation(snapshot,500000,false,shares);
 assert.deepEqual(full.amounts,{family:125000,mortgage:200000,credit:50000,utilities:65000,savings:22500,other:37500});
 const balances={...full.amounts,mortgage:1200000,credit:550000};
 const next=flexAllocation({...snapshot,balances,addedToday:full.amounts},100000,false,shares);
 assert.equal(next.required,0);
 assert.equal(next.amounts.mortgage,0);
 assert.equal(next.amounts.savings,15000);
});
test('monthly ruble target deducts previous shares and the current mandatory contribution',()=>{
 const rules={...shares,utilities:{mode:'rub',value:1000}};
 const posted=[{destination:'utilities',amount:600}];
 const result=flexAllocation({today,balances:{utilities:60000},obligations:[bill('utilities',160000)]},100000,false,rules,posted);
 assert.equal(result.amounts.utilities,40000);
 assert.equal(result.amounts.family,30000);
});
