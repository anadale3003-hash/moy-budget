const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname,'../saldoza-test');
const html = fs.readFileSync(path.join(root,'../index.html'),'utf8');
const testHtml = fs.readFileSync(path.join(root,'index.html'),'utf8');
const {create} = require('../financial-engine');

test('home, advisor and purchase consume the same available money on payday boundaries',()=>{
  const now=new Date(2026,11,2,12), next={type:'advance',month:'2026-12',date:new Date(2026,11,5)};
  class Clock extends Date { constructor(...args){ super(...(args.length?args:[now])); } }
  const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const data={startBalances:{date:iso(now),balances:{family:100}},expenses:[],receipts:[],extraIncomes:[],
    months:{},ladder:{reserve:0},mortgageMonthly:0,monthlyBills:[
      {id:'utility',name:'Счёт',category:'other',firstDue:iso(next.date),cents:1000}]};
  const context={data,cats:[{id:'family'},{id:'savings'}],iso,fromISO:s=>new Date(s+'T12:00'),
    calendarAddDays:(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n)};
  const engine=create(context);
  const elements=new Map(), element=()=>({classList:{remove(){}},append(...parts){this.parts=parts}});
  const ui={...context,...engine,Date:Clock,document:{createElement:element},
    $:id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id)},
    financialEngine:()=>engine,num:Number,rub:String,formatBudgetDate:iso,nearestPayday:()=>next,
    prediction:()=>({today:iso(now),analysis:{first:null,complete:true,limit:3000}}),forecastMessage:()=>"",payrollForecast:()=>({configured:false})};
  // Exercise the shipped screen adapters with a small deterministic DOM.
  for(const name of ['spendingAfterBills','showPaydayCountdown','advisorCashSnapshot','purchaseCents','evaluatePurchase']){
    const source=html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'));
    assert.ok(source,name);
    vm.runInNewContext(source[0],ui);
  }
  ui.showPaydayCountdown(engine.actualMoneyToday(now));
  const cash=ui.advisorCashSnapshot(now);
  assert.equal(Number(elements.get('dailySpendingLimit').parts[0].textContent),cash.daily);
  assert.equal(cash.daily,30);
  const purchase=ui.evaluatePurchase({cash,data,debt:0,mortgage:engine.upcomingMortgage(now)},1,0,0,iso(now));
  assert.equal(purchase.free,9000);
  assert.equal(purchase.before,cash.familyAfterBills*100);
});

test('both PWA launch paths and the engine can be served from the test cache offline',async()=>{
  const events={}, scope='https://test.invalid/saldoza-test/', cached=new Map();
  const cache={async addAll(requests){for(const r of requests){
    const file=new URL(r.url).pathname.split('/').pop()||'index.html';
    cached.set(r.url,fs.readFileSync(path.join(root,file),'utf8'));
  }},match(r){return cached.get(new URL(r.url||r,scope).href)}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'sw.js'),'utf8'),{
    self:{registration:{scope},addEventListener:(key,handler)=>events[key]=handler,skipWaiting(){}},
    caches:{open:async()=>cache},URL,Request,fetch:async()=>{throw Error('offline')}});
  let pending;
  events.install({waitUntil:p=>pending=p}); await pending;
  for(const [file,mode,marker] of [['preview.html','navigate','./index.html'],['index.html','navigate','financial-engine.js'],[testHtml.match(/src="\.\/(financial-engine\.js[^"]*)"/)[1],'same-origin','function spendingPlan'],[testHtml.match(/src="\.\/(recovery-plan\.js[^"]*)"/)[1],'same-origin','SaldozaRecovery'],[testHtml.match(/src="\.\/(security-plan\.js[^"]*)"/)[1],'same-origin','SaldozaSecurity'],[testHtml.match(/src="\.\/(financial-health\.js[^"]*)"/)[1],'same-origin','SaldozaHealth'],[testHtml.match(/src="\.\/(capital-plan\.js[^"]*)"/)[1],'same-origin','SaldozaCapital']]){
    events.fetch({request:{url:scope+file,method:'GET',mode},respondWith:p=>pending=p});
    assert.ok((await pending).includes(marker),file);
  }
});

test('calendar charges overdue mortgage remainder today and spends its reserve once',()=>{
  const now=new Date(2026,11,2), iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const data={startBalances:{date:iso(now),balances:{family:100},mortgage:30},expenses:[],receipts:[],extraIncomes:[],
    months:{'2026-11':{mortgage:55}},mortgageMonthly:0,ladder:{reserve:0},
    regularPayments:[{target:'mortgage',month:'2026-11',date:iso(now),amount:15,reserveUsed:15}]};
  const context={data,cats:[{id:'family'},{id:'savings'}],iso,calendarAddDays:(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n)};
  const e=create(context);
  const scope={...context,...e,SaldozaFinance:require('../financial-engine'),window:{budgetAdvisorSnapshot:()=>({mortgage:e.upcomingMortgage(now),debt:0,cash:{daily:1}})},
    calendarForecast:require('../financial-engine').calendarForecast,
    num:Number,sortHistoryRows:x=>x,payrollForecast:()=>({}),payTypes:()=>[],validMonthlyBill:()=>true};
  vm.runInNewContext(['purchaseCents','dailyBudgetValue','forecastDailySetting','calendarSnapshot'].map(name=>
    html.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0]).join('\n'),scope);
  const report=scope.calendarSnapshot(now,30,{daily:0});
  assert.equal(report.days[0].rows[0].cents,4000);
  assert.equal(report.days[0].balance,7500);
  assert.equal(report.safeDaily,250); // 75 rubles after mortgage over 30 days
});
