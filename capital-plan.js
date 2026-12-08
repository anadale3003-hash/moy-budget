// Inputs are kopecks. The ordinary 90-day forecast owns all available-payment limits.
const SaldozaCapital=(()=>{
 const horizons=[6,12,36,60,120];
 function monthEnd(start,n){
  const [y,m]=start.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+n,0)).toISOString().slice(0,10);
 }
 function position(total,reserve,savings,debts){
  const knownDebt=debts.reduce((n,d)=>n+(d.amount??0),0);
  return {total,reserve,savings,knownDebt,debts,net:total===null||debts.some(d=>d.amount===null)?null:total-knownDebt};
 }
 function change(current,previous,days){
  if(current==null||previous==null||days<=0)return null;
  const delta=current-previous;
  return {delta,monthly:Math.round(delta*30/days)};
 }
 // Compare offers for exactly the same principal and term using the bank's actual
 // interest-saving quotation and the net deposit cash flow. No tax rules inferred.
 function compare(offer){
  if(!offer||!offer.confirmed||!(offer.principal>0)||(!Number.isSafeInteger(offer.months)||offer.months<=0)||
   ![offer.savedInterest,offer.fee,offer.depositRate,offer.tax].every(n=>Number.isFinite(n)&&n>=0))return null;
  const gross=Math.round(offer.principal*offer.depositRate/100*offer.months/12);
  if(!Number.isSafeInteger(gross)||offer.tax>gross)return null;
  const deposit=gross-offer.tax,prepay=offer.savedInterest-offer.fee;
  return {deposit,prepay,difference:prepay-deposit};
 }
 function allocate({report,security,overdue,reserveGap,goals,active,cards=[],debt=null,highDebt=false},factor=1){
  const blocked=!!(overdue||report.analysis.first||security.error);
  const payments=blocked?[]:security.capacity.payments;
  const monthly=blocked?0:security.capacity.repeated;
  const targets=goals.map(g=>({...g,left:Math.max(0,g.target-g.saved)})).sort((a,b)=>
   Number(b.id===active)-Number(a.id===active)||(a.targetMonth||'9999').localeCompare(b.targetMonth||'9999'));
  const queue=[...cards.map(c=>({...c})),{id:'reserve',name:'Подушка',left:reserveGap},...(debt?[{...debt}]:[]),...(highDebt?[{id:'review',name:'Деньги до решения по долгам',left:Number.MAX_SAFE_INTEGER}]:[]),...targets];
  const actual=[],capital=[],earmarked=[],stats=new Map(targets.map(g=>[g.id,{gap:g.left,needAtDeadline:g.left,behind:0,slots:0,first:null,end:g.left?null:report.today}]));
  const last=report.keys.at(-1),slots=payments.length/3;
  function distribute(date,amount,verified){
   let free=amount,upstream=0;
   const uses=[];
   for(const g of queue){
    const used=Math.min(free,g.left);g.left-=used;free-=used;
    if(used)uses.push({id:g.id,name:g.name,amount:used});
    const meta=stats.get(g.id);
    if(meta){
     if(used&&!meta.first)meta.first={date,amount:used};
     if(!g.left&&!meta.end)meta.end=date;
     if(g.targetMonth&&date.slice(0,7)<=g.targetMonth){
      meta.needAtDeadline=g.left;meta.behind=g.left?upstream:0;meta.slots+=verified?1:slots;
     }
    }
    upstream+=g.left;
   }
   const saved=uses.filter(u=>u.id==='reserve'||stats.has(u.id)).reduce((sum,u)=>sum+u.amount,0);
   if(saved)earmarked.push({date,amount:saved});
   if(free)uses.push({id:'capital',name:'Долгосрочные накопления',amount:free});
   if(free)capital.push({date,amount:free});
   if(verified)actual.push({date,amount,uses});
  }
  for(const p of payments)distribute(p.date,p.amount,true);
  // Beyond the forecast use one hypothetical contribution per month, starting
  // a full month after the end of the daily forecast.
  for(let m=1;m<=600;m++)distribute(monthEnd(last,m+1),Math.round(monthly*factor),false);
  return {blocked,monthly,actual,capital,earmarked,goals:targets.map(g=>({...g,...stats.get(g.id)}))};
 }
 function project(today,opening,contributions,annual,inflation,protectedOpening=0,earmarked=[]){
  if(![annual,inflation].every(n=>Number.isFinite(n)&&n>-100&&n<=100)||!Number.isSafeInteger(opening)||opening<0)return null;
  const monthly=Math.pow(1+annual/100,1/12)-1,results=[];
  let balance=opening,protectedMoney=protectedOpening,added=0,i=0,j=0;
  // First observation at the same calendar day next month (clamped to month end).
  for(let n=1;n<=120;n++){
   const end=monthEnd(today,n+1);
   const date=end.slice(0,8)+String(Math.min(Number(today.slice(8)),Number(end.slice(8)))).padStart(2,'0');
   const income=Math.round(balance*monthly);
   balance+=income;
   while(i<contributions.length&&contributions[i].date<=date){
    balance+=contributions[i].amount;added+=contributions[i++].amount;
   }
   while(j<earmarked.length&&earmarked[j].date<=date){
    protectedMoney+=earmarked[j].amount;added+=earmarked[j++].amount;
   }
   const total=balance+protectedMoney;
   const real=Math.round(total/Math.pow(1+inflation/100,n/12));
   if(!Number.isSafeInteger(total)||!Number.isSafeInteger(real))return null;
   if(horizons.includes(n))results.push({months:n,added,interest:total-opening-protectedOpening-added,balance:total,real});
  }
  return results;
 }
 return {position,change,compare,allocate,project};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SaldozaCapital;
