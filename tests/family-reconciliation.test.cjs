const test=require('node:test');
const assert=require('node:assert/strict');
const f=require('../financial-engine');
const from='2026-12-10',to='2026-12-15';
const iso=d=>d.toISOString().slice(0,10),day=s=>new Date(s+'T12:00Z');
const add=(d,n)=>new Date(+d+n*86400000);
function budget(){
 return {months:{},startBalances:{date:'2026-12-01',balances:{family:40696.12,other:-1610.35,savings:50768}},
  ladder:{reserve:500000},wifeBalanceReports:[{date:from,total:30000}],expenses:[],receipts:[],regularPayments:[],extraIncomes:[],reserved:0};
}
function engine(data){
 return f.create({data,iso,fromISO:day,calendarAddDays:add,cats:['family','other','savings','utilities'].map(id=>({id}))});
}
function check(d,amount=13500,date=to,id='c',time='12:00'){
 f.reconcile(d,{kind:'new',amount:Math.round(amount*100),date,at:date+'T'+time+':00.000Z',id});
}
function verify(d){
 const e=engine(d),cash=e.actualMoneyToday(day(to));
 assert.equal(e.wifeFunds(to),13500);
 assert.equal(e.categoryBalanceAt('family',to),24196.12);
 assert.equal(Math.round((24196.12-e.wifeFunds(to))*100),1069612);
 assert.equal(cash.available,22585.77);assert.equal(cash.total,573353.77);
 assert.equal(cash.savings,50768);assert.equal(e.actualReserve(to),500000);
}
test('create, cancel and restore a reconciliation without moving personal funds',()=>{
 const d=budget();check(d);verify(d);
 f.reconcile(d,{kind:'delete',index:1});
 assert.equal(d.wifeChecked,from);assert.equal(engine(d).wifeFunds(to),30000);
 assert.equal(engine(d).categoryBalanceAt('family',to),40696.12);
 f.reconcile(d,{kind:'restore',id:'c'});verify(d);
 assert.throws(()=>f.reconcile(d,{kind:'restore',id:'c'}));verify(d);
});
test('legacy orphan is not migrated on read and recovery cannot be replayed',()=>{
 const d=budget();d.wifeBalanceReports.push({date:to,family:13500});
 const raw=JSON.stringify(d);
 assert.equal(engine(d).actualMoneyToday(day(to)).total,589853.77);
 assert.equal(JSON.stringify(d),raw);
 const repair={kind:'repair',index:1,id:'fix',amount:1650000};
 assert.throws(()=>f.reconcile(d,{...repair,amount:1650001}));
 f.reconcile(d,repair);verify(d);
 assert.throws(()=>f.reconcile(d,repair));verify(d);
});
test('legacy linked deletion reverses the report as well as its expense',()=>{
 const d=budget();d.wifeBalanceReports.push({date:to,family:13500});
 d.expenses.push({id:'wife-old',wifeCheck:true,category:'family',date:to,amount:16500});
 verify(d);f.reconcile(d,{kind:'delete',index:1,id:'del'});
 assert.equal(engine(d).wifeFunds(to),30000);assert.equal(d.expenses.length,0);
 f.reconcile(d,{kind:'restore',id:'wife-old'});verify(d);
});
test('editing and deleting an earlier report preserves later observations, moves and purchases',()=>{
 const d=budget();check(d,20000,'2026-12-12','early');
 d.wifeMoves=[{amount:2000,date:'2026-12-13'}];
 d.extraIncomes=[{date:'2026-12-13',wifeIncome:true,amount:500,destination:'family'}];
 d.expenses.push({date:'2026-12-14',owner:'spouse',category:'family',amount:1000});
 check(d);assert.equal(d.expenses.at(-1).amount,8000);
 f.reconcile(d,{kind:'edit',index:1,amount:1900000});
 assert.equal(d.expenses.at(-1).amount,7000);
 f.reconcile(d,{kind:'delete',index:1});assert.equal(d.expenses.at(-1).amount,18000);
 assert.equal(engine(d).wifeFunds(to),13500);
 f.reconcile(d,{kind:'restore',id:'early'});assert.equal(d.expenses.find(e=>e.id==='c').amount,7000);
 assert.equal(f.expensePeriods(d)(d.expenses.find(e=>e.id==='c')),'2026-12-13');
});
test('same-day snapshots, refund and expense after the latest checkpoint',()=>{
 const d=budget();check(d);check(d,14000,to,'refund','13:00');
 d.expenses.push({owner:'spouse',category:'family',amount:100,date:to,createdAt:to+'T13:05:00Z'});
 assert.equal(engine(d).wifeFunds(to),13900);
 check(d,13500,to,'late','14:00');assert.equal(d.expenses.at(-1).amount,400);
 assert.equal(f.expensePeriods(d)(d.expenses.at(-1)),to);
 f.reconcile(d,{kind:'delete',index:2});
 assert.equal(d.wifeAdjustments.length,1);assert.equal(d.wifeAdjustments[0].amount,100);
 assert.equal(engine(d).wifeFunds(to),13500);
});
test('five equal days, no synthetic ledger entries and no second debit today',()=>{
 const d=budget();check(d);const raw=JSON.stringify(d);
 for(let i=1;i<=5;i++){const date=iso(add(day(from),i));assert.equal(f.familyStats(d,date,date).total,330000);}
 const a=engine(d).calendarDailyActual(day(to));assert.equal(a.total,1320000);
 assert.equal(a.todaySpent,3300);assert.equal(a.daily,3300);
 assert.equal(d.expenses.length,1);assert.equal(JSON.stringify(d),raw);
});
test('first unknown start is one day and exact remainder crosses the year',()=>{
 const d=budget();d.wifeBalanceReports=[];d.wifeMoves=[{date:from,amount:10}];
 check(d,9,'2026-12-30');check(d,8,'2027-01-02','newyear');
 assert.equal(f.familyStats(d,from,'2026-12-29').total,0);
 assert.equal(f.familyStats(d,'2026-12-30','2026-12-31').total,134);
 assert.equal(f.familyStats(d,'2027-01-01','2027-01-02').total,66);
});
test('owners, unknown legacy, obligations and no internal movements in totals',()=>{
 const d=budget();check(d);
 d.expenses.push({date:to,amount:1,owner:'me'},{date:to,amount:2},{date:to,amount:3,billId:'a'},{date:to,amount:500,type:'Отправил жене'});
 d.regularPayments.push({date:to,target:'mortgage',amount:4});
 const s=f.familyStats(d,from,to);
 assert.deepEqual(Object.values(s.groups).map(rows=>rows.reduce((v,r)=>v+r.amount,0)),[100,1650000,700,200]);
 assert.equal(s.total,1651000);
});
test('backdated purchase reclassifies the gap and deleting it restores the original gap',()=>{
 const d=budget();check(d);const e={category:'family',date:'2026-12-12',amount:800,owner:'spouse'};
 d.expenses.push(e);f.repriceChecks(d,[e]);assert.equal(d.expenses[0].amount,15700);verify(d);
 d.expenses.pop();f.repriceChecks(d,[e]);verify(d);
});
test('large marked one-offs and separately paid bills do not raise recurring daily needs',()=>{
 const d=budget();check(d);for(const extra of [{type:'Крупная покупка'},{billId:'a'},{creditAccount:'b'}])d.expenses.push({date:'2026-12-14',category:'family',amount:50000,...extra});
 assert.equal(engine(d).calendarDailyActual(day(to)).daily,3300);
});
test('180-day forecast agrees with independent daily ledger over 2027, including peak and affordable rate',()=>{
 const keys=Array.from({length:180},(_,i)=>iso(add(day(to),i)));
 const rows=[['2026-12-16',10200000],['2026-12-30',10200000],['2027-01-15',6960000],['2027-02-01',13920000],
  ['2026-12-16',-1056257],['2027-01-01',-5471600],['2027-01-10',-1200000]];
 const events={todaySpent:330000,mortgageReserve:0,creditReserve:0,rows:rows.map(([date,c])=>({date,kind:c>0?'income':'bill',cents:Math.abs(c)}))};
 const forecast=f.calendarForecast(keys,2258577,330000,events);
 const plan=f.forecastPlan(forecast,2258577,330000,events.todaySpent);
 const independent=rate=>keys.map((date,i)=>2258577+rows.filter(([when])=>when<=date).reduce((v,[,c])=>v+c,0)-i*rate-Math.max(0,rate-330000));
 const balances=independent(330000);
 assert.deepEqual(forecast.map(x=>x.balance),balances);
 assert.equal(plan.peak.shortfall,-Math.min(...balances));
 assert.equal(plan.first.date,keys[balances.findIndex(v=>v<0)]);
 assert.ok(Math.min(...independent(plan.limit))>=0&&Math.min(...independent(plan.limit+1))<0);
});
test('calendar builds 180 days with moved paydays, a partial mortgage, paid utilities and a single card debt',()=>{
 const data=budget();check(data);
 const changes={'2026-12-advance':['2026-12-16',10200000],'2026-12-salary':['2026-12-30',10200000],
  '2027-01-advance':['2027-01-15',6960000],'2027-01-salary':['2027-02-01',13920000]};
 Object.assign(data,{debt:74645,reserved:707.01,deadline:'2027-03-16',mortgageMonthly:54716,payDays:{salary:1,advance:16},
  payChanges:Object.fromEntries(Object.entries(changes).map(([id,[date,cents]])=>[id,{id,date,cents}])),
  monthlyBills:[{id:'home',firstDue:'2026-12-10',cents:1200000,category:'utilities',name:'ЖКХ'}],
  regularPayments:[{date:to,month:'2026-12',target:'mortgage',amount:1000,reserveUsed:0}]});
 data.expenses.push({billId:'home',billDue:'2026-12-10',date:'2026-12-10',amount:12000,category:'utilities'});
 const slots=['2026-12-16','2026-12-30','2027-01-15','2027-02-01','2027-02-16','2027-03-01','2027-03-16'];
 const ctx={data,iso,fromISO:day,calendarAddDays:add,cats:['family','other','savings','utilities'].map(id=>({id})),
  nextPaydays:()=>slots.map(s=>({date:day(s)})),payTypes:()=>['advance','salary'],salaryNextMonth:()=>true,
  plannedPayday:(m,d)=>day(m+'-'+String(d).padStart(2,'0')),payrollForecast:()=>({configured:true,advanceForecast:100000,salaryForecast:100000})};
 const ui={...ctx,...f.create(ctx),SaldozaFinance:f,calendarForecast:f.calendarForecast,sortHistoryRows:x=>x,num:Number,validMonthlyBill:()=>true};
 const html=require('node:fs').readFileSync(require.resolve('../index.html'),'utf8');
 require('node:vm').runInNewContext(html.match(/^function calendarSnapshot\([^]*?^\}/m)[0],ui);
 const snapshot=JSON.stringify(data),r=ui.calendarSnapshot(day(to),180);
 assert.equal(JSON.stringify(data),snapshot);
 assert.equal(r.keys.length,180);assert.equal(r.todaySpent,330000);assert.equal(r.observedDaily,330000);
 const on=date=>r.days.find(row=>row.date===date);
 for(const [date,value] of Object.values(changes))assert.equal(on(date).income,value);
 assert.equal(on('2027-01-01').cost,5371600);
 assert.equal(on('2026-12-16').cost,1056257);
 assert.equal(r.events.rows.filter(e=>e.billId==='home').length,6);
 assert.equal(on('2027-01-10').cost,1200000);
 assert.equal(r.events.rows.filter(e=>e.debtId==='legacy-card').reduce((n,e)=>n+e.cents,0),7464500);
 assert.equal(r.days.reduce((n,x)=>n+x.cost,0),6*5471600-100000+6*1200000+7464500-70701);
});
test('expense components reconcile to kopecks, including actual loan payments but excluding internal flows',()=>{
 const d=budget();
 d.wifeBalanceReports[0].family=50000;
 check(d,11600);
 d.expenses.push({date:to,category:'family',amount:61908.23},{date:to,category:'utilities',billId:'a',amount:12000},
  {date:to,category:'family',type:'Отправил жене',amount:1000});
 d.regularPayments.push({date:to,target:'mortgage',amount:40000});
 d.earlyRepayments=[{date:to,target:'credit',amount:2206},{date:'2026-12-16',target:'credit',amount:5}];
 d.transfers=[{from:'family',to:'other',date:to,amount:300}];
 const stats=f.familyStats(d,'2026-12-01',to);
 assert.deepEqual(stats.parts,{expenses:11230823,regular:4000000,early:220600});
 assert.equal(stats.total,15451423);assert.equal(Math.round(stats.total/stats.days),1030095);
 assert.equal(stats.groups.spouse[0].amount,3840000);
 assert.equal(stats.groups.unknown[0].amount,6190823);
 assert.equal(stats.groups.me.length,0);
 assert.equal(stats.rows.reduce((s,x)=>s+x.amount,0),stats.total);
});
test('bulk attribution can be undone after reload and has no financial effect',()=>{
 const d=budget();check(d);
 d.expenses.push({date:to,category:'family',amount:10.20,createdAt:to+'T17:00:00Z'},{date:to,category:'other',amount:0.03});
 const values=d=>{const e=engine(d);return [e.wifeFunds(to),e.actualMoneyToday(day(to)),e.calendarDailyActual(day(to))];};
 const before=values(d),original=structuredClone(d.expenses);
 assert.throws(()=>f.assignOwners(d,[0,1],'me','no'));
 assert.deepEqual(d.expenses,original);
 f.assignOwners(d,[1,2],'spouse','batch');
 assert.deepEqual(values(d),before);assert.equal(f.familyStats(d,to,to).groups.spouse.length,3);
 const copy=JSON.parse(JSON.stringify(d));
 f.undoOwners(copy,'batch');assert.deepEqual(copy.expenses,original);
 assert.throws(()=>f.undoOwners(copy,'batch'));assert.deepEqual(values(copy),before);
});
test('repair status persists across restarts without overriding subsequent transactions',()=>{
 const d=budget(),r={date:to,family:13500,checkedAt:to+'T12:00:00Z'};
 d.wifeBalanceReports.push(r);
 d.wifeMoves=[{date:to,createdAt:to+'T13:00:00Z',amount:1000}];
 d.expenses.push({date:to,category:'family',owner:'spouse',createdAt:to+'T14:00:00Z',amount:500});
 assert.equal(f.checkSummary(d,r).status,'Требуется восстановление');
 const action={kind:'repair',index:1,id:'fix',amount:1650000};
 f.reconcile(d,action);
 assert.equal(engine(d).wifeFunds(to),14000);assert.equal(engine(d).categoryBalanceAt('family',to),23696.12);
 const after=JSON.parse(JSON.stringify(d)),summary=f.checkSummary(after,after.wifeBalanceReports[1]);
 assert.equal(summary.status,'Восстановлена');assert.equal(summary.expense,1650000);assert.equal(summary.days,5);
 assert.throws(()=>f.reconcile(after,action));assert.deepEqual(after,d);
});
test('reviewing legacy confirmations is idempotent and ambiguous dates block recovery',()=>{
 const d=budget();d.wifeBalanceReports.push({date:to,family:14000},{date:to,family:13500});
 const original=JSON.stringify(d);
 for(let i=0;i<2;i++){
  const result=f.checkSummary(d,d.wifeBalanceReports[2]);
  assert(result.ambiguous&&!result.missing);
  assert.throws(()=>f.reconcile(d,{kind:'repair',index:2,id:'fix',amount:1650000}));
 }
 assert.equal(JSON.stringify(d),original);
});
test('check preview separates incoming, transferred, and already recorded purchases',()=>{
 const d=budget();
 d.extraIncomes.push({date:'2026-12-11',amount:50.72,wifeIncome:true,destination:'family'});
 d.wifeMoves=[{date:'2026-12-12',amount:1500}];
 d.expenses.push({category:'family',date:'2026-12-13',amount:550.72,owner:'spouse'});
 check(d);
 const s=f.checkSummary(d,d.wifeBalanceReports.at(-1));
 assert.deepEqual([s.opening,s.income,s.transfers,s.spent,s.expense],[3000000,5072,150000,55072,1750000]);
 assert.equal(f.familyStats(d,'2026-12-11',to).total,1805072);
});
test('restoring an increase reprices a subsequent zero-difference checkpoint once',()=>{
 const d=budget();
 check(d,40000,'2026-12-11','increase');
 check(d,30000,to,'next');
 f.reconcile(d,{kind:'delete',index:1});
 assert.equal(d.expenses.length,0);
 f.reconcile(d,{kind:'restore',id:'increase'});
 assert.equal(d.expenses.length,1);assert.equal(d.expenses[0].amount,10000);
 assert.equal(engine(d).wifeFunds(to),30000);assert.equal(engine(d).categoryBalanceAt('family',to),40696.12);
});
