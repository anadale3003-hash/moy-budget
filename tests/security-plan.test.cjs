const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../saldoza-test/financial-engine');
const recovery=require('../saldoza-test/recovery-plan');
const security=require('../saldoza-test/security-plan');
const keys=Array.from({length:90},(_,i)=>new Date(Date.UTC(2026,11,i+1)).toISOString().slice(0,10));
const row=(i,kind,cents,extra={})=>({date:keys[i],kind,cents,name:kind,...extra});
const wage=(i,cents,extra={})=>row(i,'income',cents,{payroll:'salary',...extra});
const profile={reserve:200,minimum:10};
function base(opening,daily,rows,changes={}){
 const events={rows,todaySpent:0,creditReserve:0,mortgageReserve:0,...changes};
 const days=engine.calendarForecast(keys,opening,daily,events);
 return {today:keys[0],opening,daily,keys,events,days,analysis:engine.forecastPlan(days,opening,daily,0)};
}
const stress=(b,s,p=profile)=>security.stress(engine,recovery,b,p,s);
const assess=(b,p=profile,m)=>security.assess(engine,recovery,b,p,m);
test('full income loss does not remove a receipt already received',()=>{
 const r=stress(base(500,10,[wage(0,100,{received:true}),wage(15,1000)]),{payCut:100});
 assert.equal(r.modeled.days[0].income,100);assert.equal(r.needed,300);assert.equal(r.gap,100);assert.equal(r.runway.days,80);
});
test('all supported income cuts round net pay to whole kopecks',()=>{
 for(const cut of [20,30,50])assert.equal(stress(base(1000,10,[wage(5,1001)]),{payCut:cut}).modeled.days[5].income,Math.round(1001*(100-cut)/100));
});
test('delays move payroll across months and never credit a payment outside the horizon',()=>{
 for(const delay of [15,30]){
 const r=stress(base(1000,10,[wage(25,751),wage(87,500)]),{delay});
 assert.equal(r.modeled.days[25+delay].income,751);assert.equal(r.modeled.days.reduce((a,d)=>a+d.income,0),751);
 }
});
test('only essential portion is inflated and spending today counted once',()=>{
 for(const rise of [10,20,30]){
 const b=base(2000,20,[],{todaySpent:5}),r=stress(b,{rise});
 assert.equal(r.minimum,10+rise/10);assert.equal(r.modeled.days[0].dayCost,15+rise/10);
 }
});
test('unexpected expense appears on selected date, threatening mortgage before payday',()=>{
 const b=base(500,0,[row(15,'mortgage',400),wage(15,1000)]),r=stress(b,{expense:300,date:keys[10]},{minimum:0,reserve:100});
 assert.equal(r.first.date,keys[15]);assert.equal(r.threats[0].name,'mortgage');assert.equal(r.gap,100);
});
test('combined shock is one replay with only a selected extra income removed',()=>{
 const b=base(100,10,[wage(1,1000),row(2,'income',300,{sourceId:'a'}),row(3,'income',50,{sourceId:'b'})]);
 const r=stress(b,{payCut:50,delay:15,rise:20,lostSource:'a',expense:100,date:keys[6]});
 assert.equal(r.modeled.days[16].income,500);assert.equal(r.modeled.days[2].income,0);
 assert.equal(r.modeled.days[3].income,50);assert.equal(r.modeled.days[6].cost,100);assert.equal(r.minimum,12);
});
test('no, partial and sufficient emergency fund are distinguished down to a kopeck',()=>{
 const b=base(0,0,[row(3,'bill',301)]);for(const n of [0,300,301,900]){
 const r=stress(b,{}, {reserve:n,minimum:0});assert.equal(r.gap,Math.max(0,301-n));assert.equal(r.draw,Math.min(301,n));
 assert.equal(r.runway.atLeast,n>=301);
 }
});
test('target accounts for independent sources, dedicated reserves and gross bills',()=>{
 const b=base(0,10,[wage(2,10000),row(3,'income',20,{sourceId:'secondary'}),row(4,'bill',80,{grossCents:100})]);
 const r=assess(b);assert.equal(r.sourceCount,2);assert.equal(r.recommendedMonths,3);assert.equal(r.monthlyBills,33);
 assert.equal(r.monthlyLiving,300);assert.equal(r.minTarget,360);assert.equal(r.recommended,960);assert.equal(r.gap,760);
});
test('single source uses six months unless user changes modeled protection period',()=>{
 const b=base(0,10,[wage(1,10000)]);assert.equal(assess(b).recommended,1800);
 assert.equal(assess(b,profile,3).recommended,900);
});
test('savings do not proceed during deficit or with an already funded competing assignment',()=>{
 const unsafe=base(0,10,[wage(50,100000)]);
 assert.equal(assess(unsafe).savings.accumulated,0);
 assert.equal(assess(base(500,10,[wage(2,100000)]),{...profile,otherGoal:true}).savings.accumulated,0);
});
test('all suggested contributions together preserve every later low and reach target only after posting',()=>{
 const b=base(400,10,[wage(2,1500),wage(32,1500),wage(62,1500)]),r=assess(b);
 assert.equal(r.savings.accumulated,r.gap);assert.ok(r.savings.reached);
 let taken=0;for(const d of b.days){assert.ok(d.low-taken>=0);taken+=r.savings.payments.filter(p=>p.date===d.date).reduce((a,p)=>a+p.amount,0);assert.ok(d.balance-taken>=0);}
});
test('incomplete terms do not produce certainty and neither inputs nor goal are changed',()=>{
 const b=base(0,10,[wage(2,1500)]),p={...profile,userTarget:123456};
 const original=JSON.stringify([b,p]);stress(b,{payCut:50,rise:30},p);assess(b,p);
 assert.equal(JSON.stringify([b,p]),original);
 assert.ok(assess({...b,unknownCredit:true}).error);assert.ok(assess(b,{...p,minimum:null}).error);
 assert.ok(stress(b,{expense:400,date:'2030-01-01'}).error);
});

function calendarUI(){
 const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../saldoza-test/index.html'),'utf8');
 const app=html.split('<script>').find(script=>script.includes('function prediction()')).split('</script>')[0];
 const nodes=new Map();
 function element(){return {value:'',children:[],dataset:{},parentElement:{},replaceChildren(...nodes){this.children=nodes;},
  addEventListener(event,fn){this['on'+event]=fn;},querySelectorAll(){return [];},querySelector(){return this.submit||(this.submit={});},classList:{add(){}},setAttribute(){},scrollIntoView(){},
  append(...nodes){this.children.push(...nodes);},add(node){this.append(node);},showModal(){this.open=true;},close(){this.open=false;}};}
 const by=id=>{
  assert.equal(html.split('id="'+id+'"').length,2,id);
  if(!nodes.has(id))nodes.set(id,element());
  return nodes.get(id);
 };
 let controls;
 const report={...base(900,10,[wage(2,2500)]),observedDaily:10,history:[]};
 const data={forecastMinimum:0.1,ladder:{reserveTarget:400},salaryConfig:{base:100,mode:'net'},monthlyBills:[],months:{}};
 const before=JSON.stringify([report,data]);
 const cash={actual:{available:9},family:9,next:{date:keys[2]},days:2,bills:0,familyBills:0,sameDayBills:0,sameDayFamilyBills:0,purchaseFreeCents:900};
 const context={document:{createElement:element,addEventListener:(_,run)=>run()},$:by,cats:[],iso:d=>d?d.toISOString().slice(0,10):keys[0],
  setDateField:(el,v)=>el.value=v,Option:class{},rub:String,formatBudgetDate:String,prediction:()=>report,actualReserve:()=>2,
  decisionView:(host,api)=>{controls=api;return {reset(){}};},SaldozaDecision:require("../saldoza-test/decision-plan"),
  fromISO:s=>new Date(s+"T12:00:00"),capitalLiabilities:()=>({debts:[]}),data,renderCapitalStrategy(){},purposeBalances:()=>({}),window:{budgetAdvisorSnapshot:()=>({cash,data,debt:0})},
  SaldozaSecurity:security,SaldozaFinance:engine,SaldozaRecovery:recovery,recoveryAction:()=>''};
 const vm=require('node:vm');for(const name of ['purchaseCents','securityProfile','evaluatePurchase','forecastMessage','calendarOverview','setupMoneyCalendar']){
  vm.runInNewContext(app.match(new RegExp('^function '+name+'\\([^]*?^\\}','m'))[0],context);
 }
 context.setupMoneyCalendar();
 return {by,report,data,before,apply:actions=>controls.apply(controls.calculate(actions))};
}
test('calendar applies income loss and a custom expense without changing stored data',()=>{
 const {by,apply,report,data,before}=calendarUI();
 by('homeCalendar').onclick();assert.ok(by('moneyCalendarDialog').open);
 apply([{kind:'loss'}]);assert.match(by('moneyCalendarSummary').textContent,/хватает/);
 apply([{kind:'loss'},{kind:'purchase',amount:4001,date:keys[0]}]);
 assert.match(by('moneyCalendarSummary').textContent,/не хватит/);
 by('moneyCalendarClose').onclick();assert.equal(by('moneyCalendarDialog').open,false);
 assert.equal(JSON.stringify([report,data]),before);
});
test('combined decisions reach daily rows, switch horizon and reset to the original forecast',()=>{
 const {by,apply,report,data,before}=calendarUI();
 by('homeCalendar').onclick();const initial=by('moneyCalendarSummary').textContent;
 apply([{kind:'purchase',amount:402,name:'Книга',date:keys[0]},{kind:'delay',days:3}]);
 const rows=by('moneyCalendarDays').children;
 assert.equal(rows[0].children[0].children[1].textContent,'Прогноз: 4.88');
 assert.ok(rows[0].children.some(c=>c.textContent.includes('Книга')));
 assert.ok(rows[5].children.some(c=>c.textContent.includes('+25')));
 const horizon=n=>by('calendarHorizon').onclick({target:{closest:()=>({dataset:{horizon:String(n)}})}});
 horizon(30);assert.equal(by('moneyCalendarDays').children.length,30);
 by('scenarioReset').onclick();assert.ok(by('scenarioReset').hidden);
 assert.equal(by('moneyCalendarDays').children[0].children[0].children[1].textContent,'Прогноз: 8.9');
 horizon(90);assert.equal(by('moneyCalendarSummary').textContent,initial);
 assert.equal(JSON.stringify([report,data]),before);
});
test('delay scope and daily override work without a configured family minimum',()=>{
 const b=base(900,10,[wage(1,100),row(2,'income',50,{sourceId:'extra'})]);
 for(const delayAll of [false,true]){
  const r=stress(b,{delay:4,delayAll,daily:11},{reserve:200,minimum:null});
  assert.ok(r.error);assert.equal(r.modeled.days[0].dayCost,11);
  assert.equal(r.modeled.days[5].income,100);assert.equal(r.modeled.days[delayAll?6:2].income,50);
 }
});

test('calendar home precedes the two separate views and back keeps a simulated calendar',()=>{
 const {by,apply}=calendarUI();by('homeCalendar').onclick();
 assert.equal(by('calendarOverviewPage').hidden,false);assert.equal(by('scenarioPanel').hidden,true);
 by('calendarOpenForecast').onclick();assert.equal(by('calendarForecastPanel').hidden,false);
 by('calendarBack').onclick();by('calendarOpenScenario').onclick();assert.equal(by('scenarioPanel').hidden,false);
 apply([{kind:'loss'}]);by('calendarBack').onclick();assert.equal(by('scenarioReset').hidden,false);
 by('scenarioReset').onclick();assert.equal(by('scenarioReset').hidden,true);
});
test('month totals combine posted and projected obligations and exclude ordinary purchases and transfers',()=>{
 const {by,report}=calendarUI();
 report.history.push({kind:'income',date:keys[0],name:'Received',cents:100},
  {kind:'expense',mandatory:true,date:keys[0],name:'Bill',cents:250},{kind:'transfer',date:keys[0],name:'Transfer',cents:900});
 report.events.rows.push(row(0,'income',100,{received:true}),row(1,'bill',20,{grossCents:50}),row(1,'purchase',700));
 by('homeCalendar').onclick();const totals=by('calendarTotals').children;
 assert.equal(totals[0].children[1].textContent,'26');assert.equal(totals[1].children[1].textContent,'3');
 by('calendarNext').onclick();assert.equal(by('calendarTotals').children[0].children[1].textContent,'0');
});
test('opening a day shows its events and horizon selection leaves the full month available',()=>{
 const {by}=calendarUI();by('homeCalendar').onclick();assert.equal(by('calendarSelected').hidden,true);
 const cell=by('calendarMonthGrid').children.find(e=>e.type==='button'&&e.textContent==='3');cell.onclick();
 assert.equal(by('calendarSelected').hidden,false);assert.ok(by('calendarSelected').children.some(e=>e.textContent.includes('+25')));
 by('calendarOpenForecast').onclick();by('calendarHorizon').onclick({target:{closest:()=>({dataset:{horizon:'60'}})}});
 assert.equal(by('moneyCalendarDays').children.length,60);
});
