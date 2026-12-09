const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const finance=require('../financial-engine.js');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const start=new Date('2026-12-03T12:00Z');
const dates=Array.from({length:90},(_,i)=>iso(new Date(start.getTime()+i*86400000)));
const row=(i,kind,cents,name=kind)=>({date:dates[i],kind,cents,name});
function plan(opening,daily,rows=[],options={}){
 const days=finance.calendarForecast(dates,opening,daily,{rows,todaySpent:0,mortgageReserve:0,creditReserve:0,...options});
 return {days,...finance.forecastPlan(days,opening,daily,0,options.minimum??null)};
}
test('stable budget stays positive through 90 days and across New Year',()=>{
 const r=plan(9000,100);assert.equal(dates.at(-1),'2027-03-02');assert.equal(r.first,null);assert.equal(r.limit,100);assert.equal(r.days.at(-1).balance,0);
});
test('shortfall several weeks away names the triggering obligation and recovery',()=>{
 const r=plan(100,0,[row(30,'bill',150,'Коммуналка'),row(31,'income',60)]);
 assert.equal(r.first.date,dates[30]);assert.equal(r.peak.shortfall,50);assert.deepEqual(r.first.threats,['Коммуналка']);assert.equal(r.recovery,dates[31]);
});
test('small future payday requires retaining surplus from an earlier payday',()=>{
 const r=plan(0,0,[row(2,'income',800),row(10,'income',200),row(11,'bill',900)]);
 assert.deepEqual(r.payments.map(p=>p.hold),[700,200]);
 assert.equal(r.keepNow,0);
});
test('existing savings for a bill are used once across same-day obligations',()=>{
 const r=plan(10,0,[row(4,'mortgage',80,'Ипотека'),row(4,'mortgage',40,'Следующий платёж'),row(4,'bill',30,'Свет')],{mortgageReserve:70});
 assert.equal(r.peak.shortfall,70);assert.deepEqual(r.first.threats,['Следующий платёж','Свет']);assert.equal(r.first.cost,80);
});
test('early income protects a bill that a later lower income cannot cover',()=>{
 const make=(i,amount)=>plan(0,0,[row(i,'income',amount),row(4,'bill',100)]);
 assert.equal(make(3,100).first,null);assert.equal(make(4,100).first,null);assert.equal(make(5,100).first.shortfall,100);assert.equal(make(3,80).first.shortfall,20);
});
test('purchase postponed until after payday is safe through the last day',()=>{
 const r=plan(100,0,[row(5,'bill',80),row(10,'income',100)]);
 const p=finance.purchaseForecast(r.days,40,0);
 assert.equal(p.first.date,dates[5]);assert.equal(p.short,20);assert.equal(p.earliest,dates[10]);
});
test('minimum necessities or even zero spending can leave an unavoidable gap',()=>{
 const a=plan(100,2,[],{minimum:2});assert.equal(a.belowMinimum,true);assert.equal(a.limit,1);
 const b=plan(100,0,[row(88,'bill',101)]);assert.equal(b.impossible,true);assert.equal(b.limit,null);assert.equal(b.days.at(-1).balance,-1);
});
test('unknown future income cannot certify safe purchase or spending limit',()=>{
 const r=plan(200,1,[row(20,'income',null)]);assert.equal(r.complete,false);assert.equal(r.limit,null);assert.equal(finance.purchaseForecast(r.days,10,0).earliest,null);
});
test('the real calendar reuses paid mortgage, spouse funds, grace period and early receipt without counting protected reserve',()=>{
 const data={months:{},startBalances:{date:dates[0],balances:{family:50},mortgage:5},ladder:{reserve:9999},mortgageMonthly:20,
  expenses:[],extraIncomes:[],regularPayments:[{date:dates[0],target:'mortgage',month:'2026-11',amount:10,reserveUsed:0}],
  receipts:[{id:'2026-12-salary',date:dates[0],amount:25,amounts:{family:25}}],debt:2,deadline:dates[14],reserved:0,
  forecastMinimum:0,payDays:{salary:16},wifeMoves:[{date:dates[0],amount:3}],incomeSchedules:[],calendarPurchases:[]};
 const context={data,nextPaydays:()=>[],iso,fromISO:s=>s?new Date(s+'T12:00Z'):null,cats:[{id:'family'},{id:'savings'}],calendarAddDays:(d,n)=>new Date(d.getTime()+86400000*n)};
 const e=finance.create(context);
 const ui={...context,...e,SaldozaFinance:finance,calendarForecast:finance.calendarForecast,
  sortHistoryRows:x=>x,num:Number,validMonthlyBill:()=>true,payTypes:()=>['salary'],salaryNextMonth:()=>false,
  plannedPayday:(m,d)=>new Date(m+'-'+d+'T12:00Z'),payrollForecast:()=>({configured:true,salaryForecast:25})};
 vm.runInNewContext(['purchaseCents','dailyBudgetValue','forecastDailySetting','calendarSnapshot'].map(name=>
  html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0]).join('\n'),ui);
 const original=JSON.stringify(data),r=ui.calendarSnapshot(start,90);
 assert.equal(r.opening,7500);assert.equal(e.wifeFunds(dates[0]),3);
 assert.equal(r.days[0].cost,500);assert.equal(r.days[14].cost,200);
 assert.equal(r.days.find(d=>d.date==='2026-12-16').income,0);
 assert.equal(r.days.find(d=>d.date==='2027-01-16').income,2500);
 assert.equal(JSON.stringify(data),original);
});
test('legacy forecast allowance preserves cents and explicit forecast choices',()=>{
 const scope={};
 vm.runInNewContext(['purchaseCents','dailyBudgetValue','forecastDailySetting'].map(name=>
  html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0]).join('\n'),scope);
 const resolve=(forecastMinimum,usualDailyBudget)=>JSON.stringify(scope.forecastDailySetting({forecastMinimum,usualDailyBudget}));
 const setting=(value,legacy)=>JSON.stringify({value,legacy});
 assert.equal(resolve(undefined,'1000.27'),setting(1000.27,true));
 assert.equal(resolve(null,1000),setting(null,false));
 assert.equal(resolve(0,1000),setting(0,false));
 assert.equal(resolve(45.67,1000),setting(45.67,false));
 for(const invalid of [-1,NaN,Infinity,'',false,2.001,Number.MAX_SAFE_INTEGER])
  assert.equal(resolve(invalid,1000),setting(1000,true));
 for(const invalidLegacy of [null,undefined,0,-1,'',false,Infinity,1.001])
  assert.equal(resolve(undefined,invalidLegacy),setting(null,false));
});
