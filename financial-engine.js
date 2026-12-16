// Local browser script and CommonJS entry point for the same calculations.
const SaldozaFinance=(()=>{
 function cents(value){return Math.round((Number(value)||0)*100)}
 function num(value){return Math.max(0,Number(value)||0)}
 function sumCents(rows,match,value){
  return (rows||[]).reduce((sum,row)=>sum+(match(row)?cents(value(row)):0),0);
 }
// A split payment is one ledger entry. Every consumer reads only its own share.
function incomePart(entry,key){
 return entry.destination==='split'?num(entry.amounts?.[key]):entry.destination===key?num(entry.amount):0;
}
// Values in this planner are integer kopecks. Each bucket is drawn down once,
// in due-date order. A future pay slot is never a source of funds.
// Display proposal only. The ledger, loan schedules and saved splits stay in cents.
function roundProposal(parts,plan){
 const keys=Object.keys(parts),total=keys.reduce((s,k)=>s+parts[k],0);
 if(!Number.isSafeInteger(total)||keys.some(k=>!Number.isSafeInteger(parts[k])||parts[k]<0))return parts;
 const floors={family:plan.livingGap||0};
 for(const b of plan.bills)floors[b.key]=(floors[b.key]||0)+b.gap;
 const ordered=[...new Set(['family',...plan.bills.map(b=>b.key),...keys])].filter(k=>keys.includes(k));
 const out={},tail=total%100;
 let left=total;
 // Keep a fractional payment intact when it exactly absorbs the receipt's kopecks.
 const remainder=tail&&ordered.find(k=>parts[k]%100===tail&&floors[k])||ordered.find(k=>parts[k]>0)||ordered[0];
 for(const k of ordered){
  const min=Math.min(parts[k],floors[k]||0);
  const fraction=k===remainder?tail:0;
  out[k]=Math.max(0,Math.ceil((min-fraction)/100))*100+fraction;
  left-=out[k];
 }
 // In a tight split (two mandatory fractions), exact coverage beats rounding.
 if(left<0)return parts;
 for(const k of ordered){
  const add=Math.min(left,Math.max(0,Math.floor((parts[k]-out[k])/100)*100));
  out[k]+=add;left-=add;
 }
 while(left>0){
  const key=ordered.reduce((best,k)=>parts[k]-out[k]>parts[best]-out[best]?k:best);
  out[key]+=100;left-=100;
 }
 return out;
}
function billPaidByDate(expenses,id,asOf){
 const totals=new Map();
 for(const e of expenses)if(e.billId===id&&e.date<=asOf)
  totals.set(e.billDue,(totals.get(e.billDue)||0)+Math.round(e.amount*100)+(e.settlementCents||0));
 return totals;
}
function reservePlan({today,obligations,balances,minimum=0,addedToday={}},income=0,early=false){
 const pool={...balances},amounts={};
 const rows=obligations.slice().sort((a,b)=>a.due.localeCompare(b.due)||a.priority-b.priority);
 let left=income;
 function give(key,want){
  const value=Math.min(left,Math.max(0,want));
  amounts[key]=(amounts[key]||0)+value;
  left-=value;
  return value;
 }
 const livingGap=minimum>0?Math.max(0,minimum-(pool.family||0)):0;
 const living=give('family',livingGap);
 pool.family=Math.max(0,(pool.family||0)-minimum);
 let required=livingGap,uncovered=0;
 const bills=rows.map(row=>{
  const {key,due,cents}=row;
  const available=Math.max(0,pool[key]||0);
  const held=Math.min(cents,available);
  // Consume the pre-existing balance first, then today's contributions.
  const paidToday=Math.max(0,held-Math.max(0,available-(addedToday[key]||0)));
  pool[key]=(pool[key]||0)-held;
  const gap=cents-held;
  const days=Math.max(0,(Date.parse(due)-Date.parse(today))/86400000);
  const rate=Math.ceil((gap+paidToday)/Math.max(1,days));
  const daily=Math.max(0,rate-paidToday);
  required+=daily;
  uncovered+=gap;
  return {...row,held,gap,days,paidToday,daily,put:give(key,daily)};
 });
 const deficit=Math.max(0,required-income),surplus=left;
 if(early)for(const bill of bills)bill.put+=give(bill.key,bill.gap-bill.put);
 give('family',left);
 return {amounts,bills,living,livingGap,required,deficit,surplus,uncovered};
}
// Allocate only the remainder. The reserve planner has already charged the
// living floor and each bill once. All amounts here are integer kopecks.
function flexAllocation(snapshot,total,early,rules,posted=[]){
 const result=reservePlan(snapshot,total,early);
 if(!rules||!result.surplus)return result;
 const {amounts}=result;
 let left=total-result.living-result.bills.reduce((sum,b)=>sum+b.put,0);
 if(!left)return result;
 amounts.family-=left;
 const ids=['family','utilities','savings','other'];
 for(const key of ids){
  const rule=rules[key];
  if(rule?.mode!=='rub')continue;
  const paid=posted.reduce((s,e)=>s+cents(incomePart(e,key)),0);
  const put=Math.min(left,Math.max(0,cents(rule.value)-paid-(amounts[key]||0)));
  amounts[key]=(amounts[key]||0)+put;
  left-=put;
 }
 // Round the whole split, not each envelope independently. Residual
 // percentage belongs to Other, residual kopecks to the largest fractions.
 const weights=ids.map(k=>rules[k]?.mode==='percent'?num(rules[k].value):0);
 const sum=weights.reduce((a,b)=>a+b,0);
 weights[3]+=Math.max(0,100-sum);
 const shares=weights.map((w,i)=>{
  const raw=left*w/Math.max(100,sum),base=Math.floor(raw);
  return {key:ids[i],base,frac:raw-base};
 });
 const round=left-shares.reduce((s,r)=>s+r.base,0);
 for(const [i,{key,base}] of shares.sort((a,b)=>b.frac-a.frac).entries()){
  amounts[key]=(amounts[key]||0)+base+(i<round?1:0);
 }
 return result;
}
function balanceColumns(rows){
 // Balance the displayed columns to the nearest kopeck.
 const shown=rows.map(r=>({...r}));
 for(const key of ['a','b']){
  const raw=rows.map(r=>Math.max(0,num(r[key]))*100);
  const bases=raw.map(Math.floor);
  const remaining=Math.round(raw.reduce((a,v)=>a+v,0))-bases.reduce((a,v)=>a+v,0);
  const order=raw.map((v,i)=>({i,fraction:v-bases[i]})).sort((a,b)=>b.fraction-a.fraction||a.i-b.i);
  for(let k=0;k<remaining&&k<order.length;k++)bases[order[k].i]++;
  shown.forEach((r,i)=>r[key]=bases[i]/100);
 }
 return shown;
}
// Confirmed balances are checkpoints, not movements. Order by local accounting
// day, then by recording time inside that day. Never infer an earlier day.
const stamp=r=>r.checkedAt||r.createdAt||r.recordedAt||'';
const compare=(a,b)=>a.date.localeCompare(b.date)||stamp(a).localeCompare(stamp(b));
const checkpoints=d=>[...(d.wifeBalanceReports||[])].sort(compare);
const spouseExpense=e=>e.wifeCheck||(e.owner==='spouse'&&e.category==='family');
const spouseIncome=i=>i.wifeIncome||i.source==='Доход жены';
function checkFlow(d,r,exclude=null){
 const previous=checkpoints(d).filter(p=>compare(p,r)<0&&p.date>=(d.startBalances?.date||'')).at(-1);
 const within=e=>e!==exclude&&e.date>=(d.startBalances?.date||'')&&(!previous||compare(e,previous)>0)&&compare(e,r)<=0&&(!r.checkId||e.checkId!==r.checkId);
 const sum=(list,filter=()=>true)=>sumCents(list,x=>within(x)&&filter(x),x=>x.amount);
 const opening=cents(previous?.family??previous?.total);
 const transfers=sum(d.wifeMoves),income=sum(d.extraIncomes,i=>spouseIncome(i)||(!previous&&i.supportTotal!=null&&d.startBalances));
 const adjustments=sum(d.wifeAdjustments),spent=sum(d.expenses,spouseExpense);
 const expected=opening+transfers+income+adjustments-spent;
 const from=periodStart(previous,r);
 return {previous,opening,transfers,income,adjustments,spent,expected,from,days:dayNumber(r.date)-dayNumber(from)+1};
}
function beforeCheck(d,r){return checkFlow(d,r).expected;}
function periodStart(previous,r){
 return previous&&previous.date<r.date?new Date((dayNumber(previous.date)+1)*86400000).toISOString().slice(0,10):r.date;
}
function checkSummary(d,r){
 const rows=r.checkId?[...d.expenses,...(d.wifeAdjustments||[])].filter(e=>e.checkId===r.checkId):legacyRows(d,r);
 const linked=rows[0];
 const ambiguous=rows.length>1||(!r.checkId&&checkpoints(d).some(p=>p!==r&&p.date===r.date&&!p.checkId))||
  !!(linked&&(linked.date!==r.date||stamp(r)&&stamp(linked)>stamp(r)));
 const flow=checkFlow(d,r,linked);
 const actual=cents(r.family??r.total),gap=flow.expected-actual;
 const expense=linked?.wifeCheck?cents(linked.amount):0;
 const correction=linked&&!linked.wifeCheck?cents(linked.amount):0;
 const missing=!ambiguous&&!linked&&gap>0;
 const status=ambiguous?'Проверь связь':missing?'Требуется восстановление':r.restoredAt?'Восстановлена':'Учтена';
 return {...flow,actual,gap,linked,expense,correction,ambiguous,missing,status};
}
function writeDifference(d,r){
 const difference=cents(r.family??r.total)-beforeCheck(d,r);
 const common={id:r.checkId,checkId:r.checkId,date:r.date,amount:Math.abs(difference)/100,owner:'spouse'};
 const expense=d.expenses.find(e=>e.checkId===r.checkId);
 const adjustment=d.wifeAdjustments?.find(e=>e.checkId===r.checkId);
 if(expense&&difference>=0)d.expenses.splice(d.expenses.indexOf(expense),1);
 if(adjustment&&difference<=0)d.wifeAdjustments.splice(d.wifeAdjustments.indexOf(adjustment),1);
 if(difference<0){
  if(expense)expense.amount=common.amount;
  else d.expenses.push({...common,recordedAt:r.checkedAt,category:'family',type:'Покупки жены',note:'По сверке остатка',wifeCheck:true});
 }else if(difference>0){
  if(adjustment)adjustment.amount=common.amount;
  else (d.wifeAdjustments||=[]).push({...common,createdAt:r.checkedAt,note:'Сверка остатка жены'});
 }
}
// Only explicit user actions may link legacy records. Ambiguous pairs remain untouched.
function legacyRows(d,r){
 return [...d.expenses.filter(e=>e.wifeCheck),...(d.wifeAdjustments||[])].filter(e=>!e.checkId&&e.date===r.date);
}
function linkCheck(d,r,id,repair=false){
 if(r.checkId){
  const summary=checkSummary(d,r);
  if(summary.ambiguous||summary.missing&&!repair)throw Error('Проверь расход по сверке за '+r.date+'.');
  return;
 }
 const rows=legacyRows(d,r);
 if(rows.length>1||checkpoints(d).some(p=>p!==r&&p.date===r.date&&!p.checkId))
  throw Error('Несколько старых записей за один день. Нельзя однозначно определить сверку.');
 if(!repair&&!rows.length&&beforeCheck(d,r)<cents(r.family??r.total))
  throw Error('Для старого остатка нет подтверждённого источника средств. Изменение отменено.');
 if(!repair&&!rows.length&&beforeCheck(d,r)>cents(r.family??r.total))
  throw Error('Сначала восстанови пропущенный расход по сверке за '+r.date+'.');
 const row=rows[0];
 if(row){
  if(stamp(r)&&stamp(row)>stamp(r))throw Error('Проверь время старой сверки.');
  row.checkId=row.id||id;row.owner='spouse';
 }
 r.checkId=row?.checkId||id;
 if(!r.checkedAt){r.timeUnknown=!stamp(row||{});r.checkedAt=stamp(row||{})||r.date+'T00:00:00.000Z';}
}
function reconcile(d,action){
 const reports=d.wifeBalanceReports||=[];
 const {kind,id,amount,date,at}=action;
 if(!['new','restore','delete','edit','repair'].includes(kind))throw Error('Неизвестная операция.');
 let r=reports[action.index];
 if(kind==='new'){
  if(!id||reports.some(p=>p.checkId===id))throw Error('Сверка уже записана.');
  const last=checkpoints(d).filter(p=>p.date===date).at(-1);
  const checkedAt=last&&stamp(last)>=at?new Date(Date.parse(stamp(last))+1).toISOString():at;
  r={date,checkedAt,checkId:id};reports.push(r);
 }else if(kind==='restore'){
  const bin=d.deletedChecks||[];
  r=bin.find(p=>p.checkId===id);
  if(!r||reports.some(p=>p.checkId===id))throw Error('Сверка уже восстановлена.');
  // Validate the successor against its current predecessor before reinsertion.
  // A valid zero-difference check can become an expense after restoring a top-up.
  const successor=checkpoints(d).find(p=>compare(p,r)>0);
  if(successor)linkCheck(d,successor,r.checkId+'-next');
  reports.push(r);bin.splice(bin.indexOf(r),1);
 }else{
  if(!r)throw Error('Сверка не найдена.');
  if(kind==='repair'){
   if(!checkSummary(d,r).missing)throw Error('У сверки уже есть связанная запись.');
   if(beforeCheck(d,r)-cents(r.family??r.total)!==amount||!(amount>0))
    throw Error('Сумма не совпадает с историей. Восстановление отменено.');
  }
  linkCheck(d,r,id,kind==='repair');
 }
 if(r.date<(d.startBalances?.date||''))throw Error('Сверка раньше начала учёта.');
 const ordered=checkpoints(d),next=ordered[ordered.indexOf(r)+1];
 if(ordered.some(p=>p!==r&&p.checkId===r.checkId))throw Error('Повторяющийся идентификатор сверки.');
 if(r.checkId&&checkSummary(d,r).ambiguous)throw Error('Связь с операцией неоднозначна.');
 if(next&&kind!=='repair'&&kind!=='restore')linkCheck(d,next,r.checkId+'-next');
 if(kind==='new'||kind==='edit'){
  if(!Number.isSafeInteger(amount)||amount<0)throw Error('Проверь остаток.');
  r.family=r.total=amount/100;
 }
 if(kind==='restore'||kind==='repair')r.restoredAt=at||new Date().toISOString();
 if(kind==='delete'){
  r.cancelledAt=at||new Date().toISOString();
  (d.deletedChecks||=[]).push(r);
  reports.splice(reports.indexOf(r),1);
  d.expenses=d.expenses.filter(e=>e.checkId!==r.checkId);
  if(d.wifeAdjustments)d.wifeAdjustments=d.wifeAdjustments.filter(e=>e.checkId!==r.checkId);
 }else writeDifference(d,r);
 if(next&&kind!=='repair')writeDifference(d,next);
 d.wifeChecked=checkpoints(d).at(-1)?.date;
}
function repriceChecks(d,dates){
 const reports=checkpoints(d);
 for(const r of new Set(dates.map(e=>reports.find(p=>compare(p,e)>=0)))){
  if(r&&r.date>=(d.startBalances?.date||'')){
   if(!r.checkId)throw Error('Сначала проверь и сохрани старую сверку за '+r.date+'.');
   writeDifference(d,r);
  }
 }
}
const dayNumber=s=>Date.parse(s+'T00:00:00Z')/86400000;
function expensePeriods(d){
 const reports=checkpoints(d).filter(r=>r.date>=(d.startBalances?.date||''));
 const starts=new Map(),legacy=new Map();
 let previous;
 for(const r of reports){
  const from=periodStart(previous,r);
  if(r.checkId)starts.set(r.checkId,from);
  else legacy.set(r.date,from);
  previous=r;
 }
 const seen=new Set(),first=new Set();
 for(const e of d.expenses.filter(e=>e.wifeCheck&&!e.checkId).sort(compare)){
  if(!seen.has(e.date))first.add(e);
  seen.add(e.date);
 }
 return e=>e.wifeCheck?(e.checkId?starts.get(e.checkId):first.has(e)&&legacy.get(e.date))||e.date:e.date;
}
// Exact interval overlap without materialising a transaction for every day.
// Allocate the remainder one kopeck at a time from the first day.
function share(e,start,from,to){
 if(e.date<from||start>to)return 0;
 const n=dayNumber(e.date)-dayNumber(start)+1,total=cents(e.amount);
 if(n<=1)return total;
 const prefix=i=>Math.floor(total/n)*i+Math.min(i,total%n);
 return prefix(Math.min(n,dayNumber(to)-dayNumber(start)+1))-prefix(Math.max(0,dayNumber(from)-dayNumber(start)));
}
// The analytical owner never determines the physical balance of a card.
const owners=['me','spouse','shared'];
function expenseOwner(e){
 if(e.wifeCheck)return 'spouse';
 if(e.billId||e.creditAccount||e.category==='utilities')return 'shared';
 if(e.analyticsOwner==='')return 'unknown';
 if(owners.includes(e.analyticsOwner))return e.analyticsOwner;
 return owners.includes(e.owner)?e.owner:'unknown';
}
function assignOwners(d,indices,owner,id){
 if(!id||!owners.includes(owner)||!indices.length||new Set(indices).size!==indices.length)throw Error('Проверь выбор расходов.');
 const entries=indices.map(i=>d.expenses[i]);
 if(entries.some(e=>!e||expenseOwner(e)!=='unknown'||internalMove(e)))throw Error('Список изменился. Выбери расходы заново.');
 for(const e of entries){e.analyticsOwner=owner;e.ownerBatch=id;}
 (d.ownerBatches||=[]).push(id);
}
function undoOwners(d,id){
 if(!id||d.ownerBatches?.at(-1)!==id)throw Error('Назначение уже отменено.');
 for(const e of d.expenses)if(e.ownerBatch===id){delete e.analyticsOwner;delete e.ownerBatch;}
 d.ownerBatches.pop();
}
const internalMove=e=>!!e.wifeMoveId||/^(?:отправил[аи]?|отправить|перевод|перевел[а]?|перевести)(?: деньги)? (жене|мужу)$/i.test(String(e.type||'').trim().replace(/ё/g,'е').replace(/\s+/g,' '));
function familyStats(d,from,to){
 const start=expensePeriods(d),groups={me:[],spouse:[],shared:[],unknown:[]};
 const parts={expenses:0,regular:0,early:0},rows=[];
 const add=(e,owner,amount,source,index)=>{
  if(!amount)return;
  parts[source]+=amount;
  const item={entry:e,amount,source,index};
  groups[owner].push(item);rows.push(item);
 };
 d.expenses.forEach((e,i)=>{
  if(!e.purchasesRecorded&&!internalMove(e))add(e,expenseOwner(e),share(e,start(e),from,to),'expenses',i);
 });
 for(const [list,source] of [[d.regularPayments,'regular'],[d.earlyRepayments,'early']]){
  for(const e of list||[])if(!e.purchasesRecorded&&e.date>=from&&e.date<=to)add(e,'shared',cents(e.amount),source);
 }
 const total=parts.expenses+parts.regular+parts.early;
 return {groups,rows,parts,total,days:dayNumber(to)-dayNumber(from)+1};
}
function create({data, month, cats, iso, fromISO, plannedPayday, plannedAdvance, plannedSalary, categoryRules, payTypes, singlePay, salaryNextMonth, nextPaydays, calendarAddDays, forecastWindow}){
function monthlyAmount(bill,offset){
 if(bill.totalCents===undefined)return bill.cents;
 return Math.max(0,Math.min(bill.cents,bill.totalCents-offset*bill.cents));
}

function monthlyBillSchedule(bill,until,paid){
 const first=fromISO(bill.firstDue);
 let nextDue=null,count=0,reserveCents=0,nextCents=0;
 for(let offset=0;;offset++){
  const amount=monthlyAmount(bill,offset);
  if(!amount)break;
  const last=new Date(first.getFullYear(),first.getMonth()+offset+1,0);
  last.setDate(Math.min(first.getDate(),last.getDate()));
  const due=iso(last);
  const rest=paid instanceof Map?amount-(paid.get(due)||0):paid.has(due)?0:amount;
  if(rest>0){
   if(nextDue===null){nextDue=due;nextCents=rest;}
   if(due>=until)break;
   count++;reserveCents+=rest;
  }
 }
 return {nextDue,count,nextCents,reserveCents};
}

function accountReserveCents(id,date){
 const key='account-'+id,start=data.startBalances?.date||'';
 const receipts=(data.receipts||[]).filter(r=>r.date>=start&&r.date<=date);
 const allocated=receipts.reduce((v,r)=>v+Math.round(num(r.amounts?.[key])*100),0);
 const used=data.expenses.filter(e=>e.category===key&&e.date>=start&&e.date<=date).reduce((v,e)=>v+Math.round(num(e.amount)*100),0);
 const adjustments=(data.creditAccounts||[]).find(a=>a.id===id)?.reserveAdjustments||[];
 const opening=adjustments.filter(x=>x.date>=start&&x.date<=date).reduce((sum,x)=>sum+x.cents,0);
 const income=sumCents(data.extraIncomes,i=>i.date>=start&&i.date<=date,i=>incomePart(i,key));
 return opening+allocated+income-used+Math.round(transferDelta(key,start,date)*100);
}

function fundingDates(bill,asOf,pending,split){
 const due=fromISO(bill.firstDue),slots=[];
 for(let offset=-2;offset<=1;offset++){
  const base=new Date(due.getFullYear(),due.getMonth()+offset,1),cycle=iso(base).slice(0,7);
  for(const type of payTypes()){
   const shift=type==='salary'&&salaryNextMonth()?1:0;
   const target=iso(new Date(base.getFullYear(),base.getMonth()+shift,1)).slice(0,7);
   const id=cycle+'-'+type,date=iso(plannedPayday(target,Number(data.payDays[type])));
   if(date>=asOf&&date<=bill.firstDue&&!data.receipts.some(r=>r.id===id))slots.push({id,date,type});
  }
 }
 if(pending&&pending.date<=bill.firstDue)slots.push({id:pending.id,date:pending.date,type:pending.type});
 return slots.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)).slice(split&&!singlePay()?-2:-1);
}

function creditBillPaid(bill,asOf='9999-12-31'){
 return data.expenses.filter(e=>e.billId===bill.id&&e.date<=asOf).reduce((sum,e)=>sum+Math.round(num(e.amount)*100)+(e.settlementCents||0),0);
}

function creditBillPrincipal(bill){
 return data.expenses.filter(e=>e.billId===bill.id).reduce((sum,e)=>sum+(e.principalCents||0),0);
}

function accountFundingRows(receipts,capacity,pending){
 const date=pending?.date||iso(new Date()),rows=[];
 for(const a of [...(data.creditAccounts||[])].sort((a,b)=>(a.due||'').localeCompare(b.due||''))){
  const key='account-'+a.id,bill=(data.monthlyBills||[]).find(b=>b.creditAccount===a.id);
  const row={id:key,name:a.name,a:num(receipts.advance?.amounts?.[key]),b:num(receipts.salary?.amounts?.[key])};
  if(a.closed&&!row.a&&!row.b)continue;
  rows.push(row);
  if(a.closed||!bill||creditBillPaid(bill,date)>=bill.cents||(a.kind==='card'&&!a.graceDue))continue;
  const slots=a.kind==='card'&&a.graceDue?nextPaydays(fromISO(date),pending,a.graceDue).map(p=>({id:p.month+'-'+p.type,date:iso(p.date),type:p.type})):fundingDates(bill,date,pending,true);
  let need=Math.max(0,bill.cents-creditBillPaid(bill,date)-accountReserveCents(a.id,date));
  slots.forEach((s,i)=>{
   const share=Math.ceil(need/(slots.length-i)),col=s.type==='advance'?'a':'b';
   if(s.id===month+'-'+s.type&&!receipts[s.type]){
    const cents=Math.min(share,Math.max(0,Math.floor(capacity[col]*100+0.00001)));
    row[col]=cents/100;capacity[col]-=cents/100;need-=cents;
   }else need-=share;
  });
 }
 return rows;
}

function monthlyBillRows(until,asOf=iso(new Date())){
 return (data.monthlyBills||[]).map(bill=>{
  if(!bill.creditAccount)return {bill,...monthlyBillSchedule(bill,until,billPaidByDate(data.expenses,bill.id,asOf))};
  const remaining=Math.max(0,bill.cents-creditBillPaid(bill,asOf));
  return {bill,nextDue:remaining?bill.firstDue:null,nextCents:remaining,count:remaining&&bill.firstDue<until?1:0,reserveCents:remaining&&bill.firstDue<until?remaining:0};
 })
  .map(row=>{if(row.bill.creditAccount&&row.reserveCents)row.reserveCents=Math.max(0,row.reserveCents-accountReserveCents(row.bill.creditAccount,asOf));return row;})
  .sort((a,b)=>(a.nextDue||'9999').localeCompare(b.nextDue||'9999')||a.bill.name.localeCompare(b.bill.name,'ru'));
}

function billReserve(rows,category){
 return rows.reduce((sum,row)=>sum+(category===undefined||row.bill.category===category?row.reserveCents:0),0)/100;
}

function creditPaidThisMonth(asOf){
 const start=asOf.slice(0,7)+'-01';
 return [...(data.regularPayments||[]),...(data.earlyRepayments||[])]
  .filter(p=>p.target==='credit'&&p.date>=start&&p.date<=asOf)
  .reduce((sum,p)=>sum+num(p.amount),0);
}

function creditOutstanding(asOf=iso(new Date())){
 return Math.max(0,cents(data.debt)-cents(repaymentTotal('credit',null,asOf))-cents(regularPaymentSum('credit',null,asOf))-(data.regularPayments||[]).reduce((s,p)=>s+(p.target==='credit'&&p.date<=asOf?p.settlementCents||0:0),0))/100;
}

function credit(pendingReceipt=null,asOf=pendingReceipt?.date||iso(new Date())){
 const reserve=data.startBalances?regularCreditAvailable(asOf):num(data.reserved)+
  sumCents(data.extraIncomes,i=>i.date<=asOf,i=>incomePart(i,'credit'))/100;
 const debt=Math.max(0,cents(creditOutstanding(asOf))-cents(reserve))/100;
 const due=fromISO(data.deadline),pays=nextPaydays(fromISO(asOf),pendingReceipt);
 const per=pays.length?Math.ceil(cents(debt)/pays.length)/100:0;
 return {debt,due,pays,per};
}

function mortgageDistributionBase(key){
 const m=data.months[key]||{advance:0,salary:0,mortgage:data.mortgageMonthly===undefined?55000:data.mortgageMonthly};
 const advance=plannedAdvance(m,key),salary=plannedSalary(m,key),total=advance+salary;
 const monthly=num(m.mortgage===undefined?(data.mortgageMonthly===undefined?55000:data.mortgageMonthly):m.mortgage);
 const due=Math.min(monthly,total);
 const share=total?Math.round(cents(due)*advance/total):0;
 return {advance:share/100,salary:(cents(due)-share)/100};
}

function mortgageDistributionOffsets(targetMonth){
 const result={advance:0,salary:0};
 const extras=(data.regularPayments||[]).filter(p=>p.target==='mortgage'&&num(p.extraAmount)>0&&p.date)
  .sort((a,b)=>a.date.localeCompare(b.date));
 if(!extras.length)return result;
 const firstMonth=extras[0].date.slice(0,7);
 const earliest=firstMonth<targetMonth?firstMonth:targetMonth;
 const [y,m]=earliest.split('-').map(Number);
 const slots=[];
 const [ty,tm]=targetMonth.split('-').map(Number);
 const count=(ty-y)*12+tm-m;
 if(count<0)return result;
 for(let i=0;i<=count;i++){
  const d=new Date(y,m-1+i,1),key=iso(d).slice(0,7);
  const base=mortgageDistributionBase(key);
  for(const type of payTypes()){
   const salaryInNextMonth=type==='salary'&&salaryNextMonth();
   const payMonth=new Date(d.getFullYear(),d.getMonth()+(salaryInNextMonth?1:0),1);
   const when=plannedPayday(iso(payMonth).slice(0,7),Number(data.payDays[type])||1);
   slots.push({key,type,date:iso(when),base:num(base[type])});
  }
 }
 slots.sort((a,b)=>a.date.localeCompare(b.date)||(a.type==='advance'?-1:1));
 let carry=0,index=0;
 const confirmed=new Set((data.receipts||[]).filter(r=>r.amounts&&Object.keys(r.amounts).length>0).map(r=>r.month+'-'+r.type));
 for(const slot of slots){
  while(index<extras.length&&extras[index].date<=slot.date){carry+=num(extras[index].extraAmount);index++;}
  if(confirmed.has(slot.key+'-'+slot.type))continue;
  const offset=Math.min(slot.base,carry);
  carry=Math.max(0,carry-offset);
  if(slot.key===targetMonth)result[slot.type]=Math.round(offset*100)/100;
 }
 return result;
}

function adaptiveFamilyPlan(date,pending=null){
 const now=fromISO(date);if(!now)return null;
 const window=forecastWindow?.(date);
 if(window)return window;
 const observed=calendarDailyActual(now);
 if(observed.count<7||!(observed.daily>0))return null;
 const end=calendarAddDays(now,60);
 const slots=nextPaydays(now,null,iso(end)).filter(p=>iso(p.date)>date);
 if(!slots.length)return null;
 const next=slots[0];
 const days=(a,b)=>Math.max(0,Math.round((Date.UTC(b.getFullYear(),b.getMonth(),b.getDate())-Date.UTC(a.getFullYear(),a.getMonth(),a.getDate()))/86400000));
 const cc=credit(pending,date),rules=categoryRules(),u=rules.utilities||{};
 let cumulative=0,carry=0,shortDate=null;
 for(let i=0;i<slots.length;i++){
  const p=slots[i],until=slots[i+1]?.date||end;
  const plan=data.months[p.month]||{};
  const income=p.type==='advance'?plannedAdvance(plan,p.month):plannedSalary(plan,p.month);
  if(!(income>0))return null;
  const mortgage=num(mortgageDistributionBase(p.month)[p.type]);
  const weight=cc.pays.length&&cc.pays.some(x=>x.month===p.month&&x.type===p.type)?cc.debt/cc.pays.length:0;
  const utilities=u.source===p.type||u.source==='both'?(u.mode==='rub'?num(u.value):income*num(u.value)/100)/(u.source==='both'&&!singlePay()&&u.mode==='rub'?2:1):0;
  const bills=Math.max(0,billReserve(monthlyBillRows(iso(until),date))-billReserve(monthlyBillRows(iso(p.date),date)));
  const net=Math.max(0,income-mortgage-weight-utilities-bills);
  cumulative+=net-observed.daily*days(p.date,until);
  if(-cumulative>carry){carry=-cumulative;shortDate=iso(until);}
 }
 return {daily:observed.daily,current:observed.daily*days(now,next.date),carry:Math.round(carry*100)/100,next,shortDate};
}

function allocation(receiptDate=null,ruleOverrides=null,pendingReceipt=null){
 const m=data.months[month]||{mortgage:data.mortgageMonthly??55000},salaryPlan=plannedSalary(m),advancePlan=plannedAdvance(m),total=advancePlan+salaryPlan;
 const base=mortgageDistributionBase(month),offsets=mortgageDistributionOffsets(month);
 const receipts={
  advance:data.receipts.find(r=>r.id===month+'-advance'&&r.amounts&&Object.keys(r.amounts).length>0),
  salary:data.receipts.find(r=>r.id===month+'-salary'&&r.amounts&&Object.keys(r.amounts).length>0)
 };
 const asOf=fromISO(receiptDate)||new Date(),cycleDate=fromISO(month+'-01');
 const dueDate=new Date(cycleDate.getFullYear(),cycleDate.getMonth()+1,1);
 const payment=mortgageForDueDate(dueDate,iso(asOf));
 const activePayment=upcomingMortgage(asOf);
 const useGap=activePayment.cycle===month&&payment.gap!==null;
 const openAdvance=receipts.advance?0:advancePlan,openSalary=receipts.salary?0:salaryPlan;
 const openIncome=openAdvance+openSalary;
 const funding=useGap?Math.min(payment.gap,openIncome):0;
 const advanceShare=openIncome?Math.round(funding*openAdvance/openIncome*100)/100:0;
 const mortgageA=receipts.advance?num(receipts.advance.amounts?.mortgage):
  useGap?advanceShare:Math.max(0,base.advance-offsets.advance);
 const mortgageB=receipts.salary?num(receipts.salary.amounts?.mortgage):
  useGap?Math.round((funding-advanceShare)*100)/100:Math.max(0,base.salary-offsets.salary);
 const cc=credit(pendingReceipt,iso(asOf)),creditForMonth=cc.pays.filter(p=>p.month===month);
 // Distribute the outstanding credit debt in proportion to the forecast
 // spendable income on each remaining payday, not as identical payments.
 // Confirmed receipt allocations are frozen and never redistributed.
 const paydayWeight=p=>{
  const pm=data.months[p.month]||{mortgage:data.mortgageMonthly===undefined?55000:data.mortgageMonthly};
  const income=p.type==='advance'?plannedAdvance(pm,p.month):plannedSalary(pm,p.month);
  const mortgage=mortgageDistributionBase(p.month);
  return Math.max(0,income-num(mortgage[p.type]));
 };
 const allWeight=cc.pays.reduce((sum,p)=>sum+paydayWeight(p),0);
 const intended=type=>{
  const weight=creditForMonth.filter(p=>p.type===type).reduce((sum,p)=>sum+paydayWeight(p),0);
  return allWeight>0?Math.round(cc.debt*weight/allWeight*100)/100:0;
 };
 const ac=receipts.advance?num(receipts.advance.amounts?.credit):Math.min(cc.debt,intended('advance'),Math.max(0,advancePlan-mortgageA));
 const bc=receipts.salary?num(receipts.salary.amounts?.credit):Math.min(Math.max(0,cc.debt-(receipts.advance?0:ac)),intended('salary'),Math.max(0,salaryPlan-mortgageB));
 const capacity={a:Math.max(0,advancePlan-mortgageA-ac),b:Math.max(0,salaryPlan-mortgageB-bc)};
 const accountRows=accountFundingRows(receipts,capacity,pendingReceipt);
 const remainA=capacity.a,remainB=capacity.b;
 const rules={...(ruleOverrides||categoryRules())};
 // Preserve the saved category percentages and ruble amounts without goal overrides.
 // Each rule represents a MONTHLY target. Percentages use the complete
 // forecast (advance + salary), not the leftover of individual paydays.
 // Existing confirmed receipt allocations are immutable.
 const confirmed={
  advance:receipts.advance?.amounts||null,
  salary:receipts.salary?.amounts||null
 };
 const out={advance:Object.fromEntries(cats.map(c=>[c.id,num(confirmed.advance?.[c.id])])),
            salary:Object.fromEntries(cats.map(c=>[c.id,num(confirmed.salary?.[c.id])]))};
 const cap={
  advance:confirmed.advance?0:remainA,
  salary:confirmed.salary?0:remainB
 };
 const targets=Object.fromEntries(cats.map(c=>{
  const rule=rules[c.id]||{source:'both',mode:'percent',value:0};
  let amount=rule.mode==='rub'?num(rule.value):total*num(rule.value)/100;
  // The advance-only utilities amount is a target envelope balance, not
  // another transfer on top of savings already held for the next bill.
  if(c.id==='utilities'&&rule.mode==='rub'&&rule.source==='advance'&&!confirmed.advance&&data.startBalances){
   const date=receiptDate||iso(plannedPayday(month,Number(singlePay()?data.payDays.salary:data.payDays.advance)||1));
   amount=Math.max(0,amount-Math.max(0,num(categoryBalanceAt('utilities',date))));
  }
  const already=num(confirmed.advance?.[c.id])+num(confirmed.salary?.[c.id]);
  return [c.id,Math.max(0,amount-(c.id==='utilities'&&rule.mode==='rub'&&rule.source==='advance'&&!confirmed.advance?0:already))];
 }));
 // A rule linked to a single payday gets that payday first; rules linked
 // to both divide their remaining monthly target across the two paydays.
 const allocateGroup=(ids,types)=>{
  const remaining=ids.filter(id=>targets[id]>0.00001);
  const available=types.reduce((sum,type)=>sum+cap[type],0);
  const requested=remaining.reduce((sum,id)=>sum+targets[id],0);
  if(!available||!requested)return;
  const factor=Math.min(1,available/requested);
  for(const id of remaining){
   const grant=targets[id]*factor;
   const space=types.reduce((sum,t)=>sum+cap[t],0);
   if(!space)break;
   const shares=types.map(t=>Math.min(cap[t],grant*cap[t]/space));
   types.forEach((t,i)=>{out[t][id]+=shares[i];cap[t]=Math.max(0,cap[t]-shares[i]);});
   targets[id]=Math.max(0,targets[id]-grant);
  }
 };
 const ids=(mode,source)=>cats.filter(c=>rules[c.id]?.mode===mode&&rules[c.id]?.source===source).map(c=>c.id);
 // Utilities first, then protect everyday spending and the next payday gap.
 const utilitySource=rules.utilities?.source||'both';
 allocateGroup(['utilities'],utilitySource==='advance'&&!singlePay()?['advance']:utilitySource==='salary'||singlePay()?['salary']:['advance','salary']);
 const adaptiveTypes=payTypes().filter(t=>!confirmed[t]).map(t=>{
  const shift=t==='salary'&&salaryNextMonth()?1:0,baseDate=fromISO(month+'-01');
  const key=iso(new Date(baseDate.getFullYear(),baseDate.getMonth()+shift,1)).slice(0,7);
  return {type:t,date:pendingReceipt?.type===t?pendingReceipt.date:iso(plannedPayday(key,Number(data.payDays[t])||1))};
 }).sort((a,b)=>a.date.localeCompare(b.date));
 let projectedFamily=null;
 for(const slot of adaptiveTypes){
  const p=adaptiveFamilyPlan(slot.date,pendingReceipt);
  if(!p)continue;
  const existing=projectedFamily===null?Math.max(0,num(categoryBalanceAt('family',slot.date))):projectedFamily;
  const grant=Math.min(cap[slot.type],Math.max(0,Math.round((p.current+p.carry-existing)*100)/100));
  out[slot.type].family+=grant;cap[slot.type]-=grant;
  targets.family=Math.max(0,targets.family-grant);
  projectedFamily=Math.max(0,existing+grant-p.current);
 }
 for(const mode of ['rub','percent']){
  allocateGroup(ids(mode,'advance'),singlePay()?['salary']:['advance']);
  allocateGroup(ids(mode,'salary'),['salary']);
  allocateGroup(ids(mode,'both'),['advance','salary']);
 }
 // Unallocated income remains available in "Other", so every actual
 // receipt still distributes exactly its full amount.
 for(const type of payTypes())if(!confirmed[type])out[type].other+=cap[type];
 const aa=out.advance,bb=out.salary;
 const weightTotal=1;
 const rows=[{name:'Ипотека',a:mortgageA,b:mortgageB},{name:'Кредитная карта',a:ac,b:bc}];
 rows.push(...accountRows);
 for(const c of cats)rows.push({name:c.name,id:c.id,a:num(aa[c.id]),b:num(bb[c.id])});
 const due=Math.min(num(m.mortgage),total);
 const mortgage=mortgageA+mortgageB;
 const deficit=Math.max(0,mortgage+ac+bc-total);
 const balanced=balanceColumns(rows);
 return {rows:balanced,total,mortgage:(cents(balanced[0].a)+cents(balanced[0].b))/100,credit:(cents(balanced[1].a)+cents(balanced[1].b))/100,deficit,unfundedMortgage:useGap?payment.gap-funding:Math.max(0,due-(base.advance+base.salary)),weightTotal,offsets:useGap?{advance:0,salary:0}:offsets};
}

function regularPaymentSum(target,fromDate=null,toDate=null){
 return sumCents(data.regularPayments,p=>p.target===target&&(!fromDate||p.date>=fromDate)&&(!toDate||p.date<=toDate),p=>p.amount)/100;
}

function repaymentTotal(target,fromDate=null,toDate=null){
 return sumCents(data.earlyRepayments,p=>p.target===target&&(!fromDate||p.date>=fromDate)&&(!toDate||p.date<=toDate),p=>p.amount)/100;
}

function transferDelta(id,fromDate,toDate=null,budget=data){
 const rows=(budget.transfers||[]).filter(t=>t.date>=fromDate&&(!toDate||t.date<=toDate));
 return (sumCents(rows,t=>t.to===id,t=>t.amount)-sumCents(rows,t=>t.from===id,t=>t.amount))/100;
}

function categoryBalanceAt(id,date){
 if(id==='reserve')return actualReserve(date);
 const balance=rawCategoryBalanceAt(id,date);
 return balance===null?null:(cents(balance)-(id==='savings'&&data.ladder?.included?cents(data.ladder.includedAmount):0))/100;
}

function rawCategoryBalanceAt(id,date,budget=data){
 const opening=budget.startBalances;
 if(!opening||date<opening.date)return null;
 const sum=(records,match,value)=>sumCents(records,r=>r.date>=opening.date&&r.date<=date&&match(r),value);
 const balance=cents(opening.balances?.[id])
  +sum(budget.receipts,()=>true,r=>r.amounts?.[id])
  +sum(budget.extraIncomes,()=>true,r=>incomePart(r,id))
  -sum(budget.expenses,r=>r.category===id,r=>r.amount)
  -sum(budget.regularPayments,r=>(r.target==='credit'||r.target==='mortgage')&&r.extraSource===id,r=>r.extraAmount)
  +cents(transferDelta(id,opening.date,date,budget));
 const correction=id==='family'?sum(budget.wifeAdjustments,()=>true,r=>r.amount):0;
 const early=id==='savings'?sum(budget.earlyRepayments,()=>true,r=>r.amount):0;
 // Bank reconciliation affects the savings balance only from its date.
 const adjusted=id==='savings'?sum(budget.confirmedSavings?.adjustments,()=>true,r=>r.cents/100):0;
 return (balance+correction+adjusted-early)/100;
}

function actualMoneyToday(now=new Date()){
 if(!data.startBalances||data.startBalances.date>iso(now))return null;
 const asOf=iso(now);
 const envelopes=cats.reduce((total,c)=>total+cents(categoryBalanceAt(c.id,asOf)),0);
 const mortgage=regularMortgageAvailable(asOf),creditReserve=regularCreditAvailable(asOf);
 const savings=categoryBalanceAt('savings',asOf);
 const reserve=cents(mortgage)+cents(creditReserve)+(data.creditAccounts||[]).reduce((sum,a)=>sum+accountReserveCents(a.id,asOf),0);
 return {envelopes:envelopes/100,savings,available:(envelopes-cents(savings))/100,reserve:reserve/100,mortgage,creditReserve,total:(envelopes+reserve+cents(actualReserve(asOf)))/100};
}

function regularCreditAvailable(date){
 if(!data.startBalances)return 0;
 const futureCredit=(data.receipts||[]).filter(r=>r.date>date).reduce((a,r)=>a+num(r.amounts?.credit),0);
 const start=data.startBalances.date;
 const income=sumCents(data.extraIncomes,i=>i.date>=start&&i.date<=date,i=>incomePart(i,'credit'))/100;
 let balance=num(data.reserved)-futureCredit+income;
 for(const p of data.regularPayments||[]){
  if(p.target!=='credit')continue;
  const used=num(p.reserveUsed??p.amount);
  const fromIncome=num(p.creditIncomeUsed);
  // Only the manual/payroll portion was deducted directly from data.reserved.
  if(p.date>date)balance+=used-fromIncome;
  else if(p.date>=start)balance-=fromIncome;
 }
 return Math.round((balance+transferDelta('credit',start,date))*100)/100;
}

function mortgageReserveSpent(fromDate=null,toDate=null){
 return -transferDelta('mortgage',fromDate||'',toDate)+(data.regularPayments||[]).filter(p=>p.target==='mortgage'&&(!fromDate||p.date>=fromDate)&&(!toDate||p.date<=toDate))
  .reduce((sum,p)=>sum+num(p.reserveUsed===undefined?p.amount:p.reserveUsed),0);
}

function regularMortgageAvailable(date){
 if(!data.startBalances)return 0;
 return cents(num(data.startBalances.mortgage)+data.receipts.filter(r=>r.date>=data.startBalances.date&&r.date<=date).reduce((a,r)=>a+num(r.amounts?.mortgage),0)+sumCents(data.extraIncomes,x=>x.date>=data.startBalances.date&&x.date<=date,x=>incomePart(x,'mortgage'))/100-mortgageReserveSpent(data.startBalances.date,date))/100;
}

function mortgageForDueDate(due,todayKey){
 const cycle=iso(new Date(due.getFullYear(),due.getMonth()-1,1)).slice(0,7);
 const plan=data.closedLegacy?.mortgage?0:num(data.months[cycle]?.mortgage??data.mortgageMonthly??55000);
 const payments=(data.regularPayments||[]).filter(p=>p.target==='mortgage'&&p.month===cycle&&p.date<=todayKey);
 const paid=payments.length?sumCents(payments,()=>true,p=>p.amount)/100:data.paidMortgageMonth===cycle?plan:0;
 const reserve=data.startBalances?.date<=todayKey?Math.max(0,regularMortgageAvailable(todayKey)):null;
 const saved=payments.reduce((sum,p)=>sum+(p.settlementCents||0),0);
 const remaining=Math.max(0,Math.round((plan-paid)*100)-saved)/100;
 const gap=reserve===null?null:Math.max(0,Math.round((remaining-reserve)*100)/100);
 return {due,cycle,plan,paid,reserve,remaining,gap};
}

function upcomingMortgage(now){
 const todayKey=iso(now),due=new Date(now.getFullYear(),now.getMonth(),1);
 const current=mortgageForDueDate(due,todayKey);
 if(now.getDate()===1||(current.paid>0&&current.remaining>0))return current;
 return mortgageForDueDate(new Date(now.getFullYear(),now.getMonth()+1,1),todayKey);
}

function reserveIncomeTotal(asOf){
 return data.extraIncomes.filter(i=>i.destination==='reserve'&&i.date>=data.ladder.reserveSince&&i.date<=asOf)
   .reduce((sum,i)=>sum+Math.round(num(i.amount)*100),0)/100;
}

function reserveNetMovement(asOf){
 return reserveIncomeTotal(asOf)+transferDelta('reserve','',asOf);
}

function actualReserve(asOf=iso(new Date())){
 return Math.round((data.ladder.reserve+reserveNetMovement(asOf))*100)/100;
}

function wifeFunds(date){
 // A confirmed balance is the source of truth. Earlier income, transfers
 // and reconciled expenses must never be counted again over that snapshot.
 const reports=(data.wifeBalanceReports||[])
  .filter(r=>r.date<=date&&(!data.startBalances||r.date>=data.startBalances.date)&&Number.isFinite(Number(r.family??r.total)))
  .sort((a,b)=>b.date.localeCompare(a.date)||String(b.checkedAt||'').localeCompare(String(a.checkedAt||'')));
 const last=reports[0];
 if(last){
  const cutoff=last.checkedAt||'';
  const afterSnapshot=entry=>entry.date<=date&&(entry.date>last.date||(entry.date===last.date&&!!(entry.createdAt||entry.recordedAt)&&(!cutoff||(entry.createdAt||entry.recordedAt)>cutoff)));
  const laterTransfers=(data.wifeMoves||[]).filter(afterSnapshot).reduce((sum,m)=>sum+num(m.amount),0);
  const laterPurchases=data.expenses.filter(e=>spouseExpense(e)&&afterSnapshot(e)).reduce((sum,e)=>sum+num(e.amount),0);
  const laterWifeIncome=(data.extraIncomes||[]).filter(i=>(i.wifeIncome||i.source==='Доход жены')&&afterSnapshot(i)).reduce((sum,i)=>sum+num(i.amount),0);
  return Math.max(0,Math.round((num(last.family??last.total)+laterTransfers+laterWifeIncome-laterPurchases)*100)/100);
 }
 const moves=(data.wifeMoves||[]).filter(m=>m.date<=date&&(!data.startBalances||m.date>=data.startBalances.date));
 const sent=moves.reduce((sum,m)=>sum+num(m.amount),0);
 const food=data.extraIncomes.filter(i=>(i.supportTotal!=null||i.wifeIncome||i.source==='Доход жены')&&i.date<=date&&i.date>=data.startBalances?.date).reduce((sum,i)=>sum+num(i.amount),0);
 const spent=data.expenses.filter(e=>spouseExpense(e)&&e.date<=date&&(!data.startBalances||e.date>=data.startBalances.date)).reduce((sum,e)=>sum+num(e.amount),0);
 const adjustments=(data.wifeAdjustments||[]).filter(a=>a.date<=date&&(!data.startBalances||a.date>=data.startBalances.date)).reduce((sum,a)=>sum+Number(a.amount||0),0);
 return Math.max(0,Math.round((sent+food+adjustments-spent)*100)/100);
}

function calendarDailyActual(now){
 const today=iso(now),cutoff=iso(calendarAddDays(now,-30));
 const expenses=(data.expenses||[]).filter(e=>(e.category==='family'||(e.category==='other'&&/^(автомобиль|кафе|транспорт|бензин|такси)$/i.test(String(e.type||'').trim())))&&!/ремонт|техник|мебел|разов|крупн|недвижим|покупка автомобиля/i.test(String(e.type||'')+' '+String(e.note||''))&&!e.billId&&!e.creditAccount&&!internalMove(e)&&Number.isFinite(Number(e.amount))&&Number(e.amount)>0&&e.date<=today);
 const begin=expensePeriods(data),yesterday=iso(calendarAddDays(now,-1));
 const first=expenses.reduce((a,e)=>{const date=begin(e);return date<today&&(!a||date<a)?date:a;},null);
 const start=first?(first>cutoff?first:cutoff):null;
 const count=start?dayNumber(today)-dayNumber(start):0;
 let total=0,checks=0,spent=0;
 for(const e of expenses){
  const from=begin(e),part=count?share(e,from,start,yesterday):0;
  total+=part;if(e.wifeCheck)checks+=part;
  spent+=share(e,from,today,today);
 }
 return {daily:count?Math.round(total/count)/100:null,count,todaySpent:spent/100,start,end:yesterday,total,checks};
}
function spendingPlan(available,familyBalance,until,asOf){
 const now=fromISO(asOf),payday=fromISO(until);
 const rows=monthlyBillRows(iso(calendarAddDays(payday,1)),asOf);
 const reserved=billReserve(rows,'family');
 const mortgage=upcomingMortgage(now);
 const mortgageGap=iso(mortgage.due)<=until?cents(mortgage.gap):0;
 const creditGap=data.deadline&&data.deadline<=until?Math.max(0,cents(creditOutstanding(asOf))-cents(regularCreditAvailable(asOf))):0;
 const debtGap=mortgageGap+creditGap;
 const freeTotal=cents(available)-cents(billReserve(rows))-debtGap;
 const freeFamily=Math.min(freeTotal,cents(familyBalance)-cents(reserved)-debtGap);
 const beforeCarry=Math.max(0,freeFamily),total=Math.max(0,freeTotal);
 const adaptive=adaptiveFamilyPlan(asOf);
 const carry=adaptive?Math.min(cents(adaptive.carry),Math.max(0,beforeCarry-cents(adaptive.current))):0;
 const family=beforeCarry-carry;
 const days=Math.round((Date.UTC(payday.getFullYear(),payday.getMonth(),payday.getDate())-Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()))/86400000);
 return {freeCents:freeFamily-carry,total:total/100,beforeCarry:beforeCarry/100,family:family/100,carry:carry/100,reserved,
  names:rows.filter(r=>r.count&&r.bill.category==='family').map(r=>r.bill.name),
  daily:days>0?Math.floor(family/days)/100:null,totalDaily:days>0?Math.floor(total/days)/100:null};
}
return {
 monthlyAmount, monthlyBillSchedule, accountReserveCents, fundingDates, creditBillPaid, creditBillPrincipal, accountFundingRows, monthlyBillRows, billReserve, creditPaidThisMonth, creditOutstanding, credit, mortgageDistributionBase, mortgageDistributionOffsets, adaptiveFamilyPlan, allocation, regularPaymentSum, repaymentTotal, transferDelta, categoryBalanceAt, rawCategoryBalanceAt, actualMoneyToday, regularCreditAvailable, mortgageReserveSpent, regularMortgageAvailable, mortgageForDueDate, upcomingMortgage, reserveIncomeTotal, reserveNetMovement, actualReserve, wifeFunds, calendarDailyActual, spendingPlan
};
}
function calendarForecast(keys,opening,daily,events){
 let balance=opening===null||daily===null?null:opening;
 let mortgageReserve=events.mortgageReserve,creditReserve=events.creditReserve;
 const byDate=new Map();
 for(const e of events.rows){if(!byDate.has(e.date))byDate.set(e.date,[]);byDate.get(e.date).push(e);}
 return keys.map(date=>{
  const rows=[...(byDate.get(date)||[])].sort((a,b)=>(a.kind==='income'?1:0)-(b.kind==='income'?1:0));
  let low=balance,costTotal=0,income=0;
  const threats=[];
  const debit=c=>{if(balance!==null){balance-=c;if(!Number.isSafeInteger(balance)){balance=null;return;}low=Math.min(low,balance);}};
  for(const e of rows.filter(x=>x.kind==='income')){
   if(e.cents===null){balance=null;continue;}
   income+=e.cents;
   if(balance!==null){balance+=e.cents;if(!Number.isSafeInteger(balance))balance=null;}
  }
  low=balance;
  for(const e of rows.filter(x=>x.kind!=='income')){
   if(e.cents===null){balance=null;continue;}
   let cost=e.cents;
   if(e.kind==='mortgage'){const used=Math.min(Math.max(0,mortgageReserve),cost);mortgageReserve-=used;cost-=used;}
   if(e.kind==='credit'){const used=Math.min(Math.max(0,creditReserve),cost);creditReserve-=used;cost-=used;}
   costTotal+=cost;
   debit(cost);
   if(cost>0&&balance!==null&&balance<0)threats.push(e.name);
  }
  const dayCost=daily===null?null:Math.max(0,daily-(date===keys[0]?(events.todaySpent||0):0));
  if(dayCost!==null){debit(dayCost);if(dayCost>0&&balance!==null&&balance<0)threats.push("повседневные расходы");}

  if(balance!==null&&!Number.isSafeInteger(balance))balance=null;
  return {date,rows,balance,low,dayCost,cost:costTotal,income,threats,shortfall:balance===null||low===null?null:Math.max(0,-low)};
 });
}
// Daily forecast assumes scheduled income is available before daily spending.
// Work backwards to find how much cash must survive each payday.
function forecastPlan(days,opening,daily,todaySpent,minimum=null){
 const complete=Number.isSafeInteger(opening)&&Number.isSafeInteger(daily)&&days.every(d=>Number.isSafeInteger(d.balance));
 const first=days.find(d=>d.shortfall>0)||null;
 const peak=days.reduce((p,d)=>d.shortfall>(p?.shortfall||0)?d:p,null);
 const lastRisk=days.reduce((idx,d,i)=>d.shortfall>0?i:idx,-1);
 const recovery=complete&&lastRisk>=0?(days[lastRisk].balance>=0?days[lastRisk].date:days[lastRisk+1]?.date)||null:null;
 const result={complete,first,peak,recovery,limit:null,impossible:false,belowMinimum:false,payments:[],windows:[]};
 if(!complete)return result;

 function fits(rate){
  let balance=opening;
  for(const [i,d] of days.entries()){
   balance+=d.income;
   balance-=d.cost+Math.max(0,rate-(i?0:todaySpent));
   if(balance<0)return false;
  }
  return true;
 }
 result.impossible=!fits(0);
 result.belowMinimum=minimum!==null&&!fits(minimum);
 if(!result.impossible){
  let low=0,high=Math.max(0,opening+days[0].income-days[0].cost+todaySpent);
  while(low<high){
   const mid=low+Math.ceil((high-low)/2);
   if(fits(mid))low=mid;else high=mid-1;
  }
  result.limit=low;
 }
 // windows[i].after is the minimum closing balance needed for later days.
 let required=0;
 for(let i=days.length-1;i>=0;i--){
  const day=days[i];
  result.windows[i]={date:day.date,after:required};
  required=Math.max(0,day.cost+day.dayCost+required-day.income);
 }
 // Carry forward only money the plan asked to retain. The rest can be spent.
 let kept=Math.min(opening,required);
 for(const [i,day] of days.entries()){
  kept-=day.cost+day.dayCost;
  for(const row of day.rows.filter(r=>r.kind==='income'&&r.cents>0)){
   const hold=Math.min(row.cents,Math.max(0,result.windows[i].after-kept));
   result.payments.push({date:day.date,name:row.name,hold,income:row.cents});
   kept+=hold;
  }
 }
 result.keepNow=required;
 return result;
}

function purchaseForecast(days,price,extra){
 // A purchase today must survive every later low, including pre-payday bills.
 let suffix=Infinity,earliest=null,known=true;
 for(let i=days.length-1;i>=0;i--){
  const d=days[i];
  known=known&&d.low!==null&&d.balance!==null;
  suffix=Math.min(suffix,d.low??-Infinity);
  if(known&&suffix>=price+extra)earliest=d.date;
 }
 const first=days.find(d=>d.low!==null&&d.low<price+extra)||null;
 return {first,earliest,known,short:first?price+extra-first.low:0};
}

return {roundProposal,billPaidByDate,create,checkSummary,expenseOwner,assignOwners,undoOwners,reconcile,repriceChecks,beforeCheck,expensePeriods,familyStats,share,reservePlan,flexAllocation,incomePart,balanceColumns,calendarForecast,forecastPlan,purchaseForecast};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=SaldozaFinance;
