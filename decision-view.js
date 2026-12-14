// Inputs live in this controller only. Budget editing forms are never submitted.
function decisionView(host,{context,calculate,apply,showCalendar,money,date}){
 const names={payoff:'Погасить кредит',up:'Увеличить зарплату',down:'Уменьшить зарплату',loss:'Потерять работу',purchase:'Совершить крупную покупку',car:'Купить автомобиль',loan:'Взять новый кредит',daily:'Изменить ежедневные расходы',bill:'Изменить обязательный платёж',source:'Потерять дополнительный доход',delay:'Задержат зарплату',bonus:'Дадут премию'};
 let actions=[],combined=false;
 const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
 const line=(parent,text)=>parent.append(el('p',text));
 function button(parent,text,fn,primary=false){
  const b=el('button',text);b.type='button';b.className=primary?'btn':'btn light';b.onclick=fn;parent.append(b);return b;
 }
 function reset(){actions=[];combined=false;menu();}
 function menu(){
  host.replaceChildren();
  const ctx=context();
  const scheduled=ctx.base.events.rows.some(r=>r.payroll&&!r.received);
  if(ctx.flexible){names.loss='Потерять плановый доход';names.delay='Задержат выплаты';}
  else {names.loss='Потерять работу';names.delay='Задержат зарплату';}
  for(const [caption,kinds] of [['Долги и покупки',['payoff','purchase','car','loan']],['Доходы',['up','down','loss','source','delay','bonus']],['Расходы',['daily','bill']]]){
   const group=el('div');group.className='decision-options';group.append(el('strong',caption));
   for(const kind of kinds){
    if(ctx.flexible&&(['up','down'].includes(kind)||!scheduled&&['delay','loss'].includes(kind)))continue;
    button(group,names[kind],()=>form(kind));
   }host.append(group);
  }
  if(!combined)button(host,'Объединить несколько событий',()=>{combined=true;list();});
  else button(host,'Назад к событиям',list);
 }
 function list(){
  host.replaceChildren(el('strong','События в одном прогнозе'));
  actions.forEach((a,i)=>{
   const card=el('div');card.className='decision-card';
   card.append(el('b',names[a.ui]));line(card,a.summary);
   button(card,'Изменить',()=>form(a.ui,i));button(card,'Убрать',()=>{actions.splice(i,1);list();});host.append(card);
  });
  button(host,'Добавить событие',menu);
  if(actions.length)button(host,'Рассчитать',result,true);
  button(host,'Другой сценарий',()=>{apply(null);reset();});
 }
 function form(kind,index=0){
  if(combined&&arguments.length===1)index=actions.length;
  const c=context(),old=actions[index]?.ui===kind?actions[index]:{},fields={};
  const f=el('form');host.replaceChildren(el('h3',names[kind]),f);
  function field(key,title,type='money',value='',options=null){
   const label=el('label',title);label.className='field';
   const input=el(options?'select':'input');fields[key]={input,type};
   if(options)for(const o of options)input.add(new Option(o.name,o.id));
   else{input.type=type==='money'||type==='count'?'number':type;input.step=type==='money'?'.01':'1';if(input.type==='number')input.min='0';}
   input.required=!['checkbox','text'].includes(type);
   if(type==='checkbox')input.checked=!!old[key];
   else if(old[key]!=null)input.value=type==='money'?old[key]/100:old[key];
   else if(value!==''||!options)input.value=value;
   label.append(input);f.append(label);return input;
  }
  if(kind==='payoff'){
   field('id','Какой долг закрыть','select','',c.debts.map(d=>({...d,name:d.name+' · '+money(d.amount)})));
   field('cushion','Разрешить использовать подушку для недостающей части','checkbox');
   if(!c.debts.length)line(f,'В бюджете нет открытых долгов.');
  }
  if(kind==='up'||kind==='down'){
   field('base','Новый месячный оклад, ₽ '+(c.net?'на руки':'до НДФЛ'));
   line(f,'Сейчас: '+money(c.salaryBase)+'. Изменение действует со следующего расчётного месяца.');
  }
  if(kind==='purchase'){field('name','Название (по желанию)','text');field('amount','Стоимость, ₽');field('date','Дата покупки','date',c.today);}
  if(kind==='loss')line(f,'Будущие выплаты по графику исключаются с сегодняшнего дня.');
  if(kind==='daily')field('amount','Новые обычные расходы в день, ₽','money',c.daily==null?'':c.daily/100);
  if(kind==='bill'){
   const sel=field('id','Платёж','select','',c.bills);
   const item=()=>c.bills.find(b=>b.id===sel.value);
   const sum=field('amount','Новая сумма каждого будущего платежа, ₽','money',item()?.cents==null?'':item().cents/100);
   sel.onchange=()=>{sum.value=item()?.cents==null?'':item().cents/100;};
  }
  if(kind==='source')field('id','Какой доход исчезнет','select','',c.sources);
  if(kind==='bonus'){field('amount','Премия на руки, ₽');field('date','Дата получения','date',c.today);}
  if(kind==='delay')field('days','На сколько дней','count',15);
  if(kind==='loan'||kind==='car'){
   field('amount',kind==='car'?'Цена машины, ₽':'Сумма, поступающая сегодня, ₽');
   if(kind==='car'){field('down','Оплата своими деньгами сегодня, ₽');field('running','Содержание в месяц, ₽ (сегодня и далее раз в месяц)','money',0);}
   const group=el('fieldset');f.append(group);group.append(el('legend','Условия кредита'));
   for(const args of [['payment','Платёж по договору, ₽'],['term','Количество платежей','count'],['first','Первый платёж','date',c.nextMonth]]){
    const input=field(...args);group.append(input.parentElement);
   }
   if(kind==='car'){
    const update=()=>{group.disabled=group.hidden=Boolean(fields.amount.input.value)&&Number(fields.down.input.value)===Number(fields.amount.input.value);};
    fields.down.input.oninput=fields.amount.input.oninput=update;update();
   }
  }
  const error=el('p');error.setAttribute('role','status');f.append(error);
  const submit=el('button',combined?'Сохранить событие':'Рассчитать');submit.type='submit';submit.className='btn';f.append(submit);
  button(host,combined?'Назад к событиям':'Другой сценарий',combined?list:reset);
  f.onsubmit=e=>{
   e.preventDefault();const a={kind:kind==='up'||kind==='down'?'salary':kind,ui:kind};
   for(const [k,{input,type}] of Object.entries(fields)){
    a[k]=type==='checkbox'?input.checked:type==='money'?Math.round(input.valueAsNumber*100):type==='count'?input.valueAsNumber:input.value;
   }
   if(a.kind==='salary'&&(!c.salaryBase||(kind==='up'?a.base<=c.salaryBase:a.base>=c.salaryBase))){error.textContent='Проверь исходный и новый оклад.';return;}
   a.summary=Object.values(fields).map(({input,type})=>type==='checkbox'?(input.checked?'с подушкой':'без подушки'):type==='select'?input.selectedOptions[0]?.textContent:type==='money'&&input.value?money(Math.round(input.valueAsNumber*100)):input.value).filter(Boolean).join(' · ');
   try{calculate([a]);}catch(err){error.textContent=err.message;return;}
   actions[index]=a;if(combined)list();else result();
  };
 }
 function result(){
  let r;try{r=calculate(actions);}catch(err){line(host,err.message);return;}
  apply(r);host.replaceChildren();
  const after=r.hypothetical||r.after;
  const known=after.analysis.complete&&!after.unknownCredit&&!after.utilitiesUnplanned;
  const risk=after.analysis.first;
  host.append(el('h3',r.unfunded?'Для погашения сейчас не хватает '+money(r.unfunded):risk?'К '+date(risk.date)+' не хватит '+money(risk.shortfall):known?'При таких расходах денег хватает на 90 дней':'Для полного ответа нужны данные'));
  const moneyAfter=r.conditionalStats||r.afterStats;
  const table=el('table');table.className='decision-table';
  const row=(tag,...cells)=>{const tr=el('tr');for(const v of cells)tr.append(el(tag,v));table.append(tr);};
  row('th','Показатель','Сейчас',r.unfunded?'После¹':'После');
  const metric=(title,x,y)=>row('td',title,money(x),money(y));
  if(r.unfunded)line(host,'¹ После погашения — при условии, что недостающие деньги поступят отдельно. В календаре виден вариант без пополнения.');
  if(r.payoffs.length)line(host,'Разово на погашение сегодня: '+money(r.payoffs.reduce((n,d)=>n+d.amount,0))+'. Свободный остаток сразу после решения: '+money(r.after.opening)+'.');
  if(r.payoffs.length){
   const avoided=r.payoffs.every(d=>d.avoided!==null)?r.payoffs.reduce((n,d)=>n+d.avoided,0):null;
   line(host,'После закрытия: платежи по выбранным долгам уменьшатся на '+money(avoided)+' за 30 дней в среднем по текущему графику.');
  }
  metric('Доходы за 30 дней',r.beforeStats.income,moneyAfter.income);
  const partial=r.beforeStats.partial||moneyAfter.partial;
  metric(partial?'Известные платежи':'Обязательные платежи',r.beforeStats.knownBills,moneyAfter.knownBills);
  metric('Обычные расходы за 30 дней',r.beforeStats.living,moneyAfter.living);
  metric(partial?'Известные расходы всего':'Всего расходов',r.beforeStats.knownTotal,moneyAfter.knownTotal);
  metric(partial?'Итог без неучтённых платежей':'Итог за 30 дней',r.beforeStats.knownFree,moneyAfter.knownFree);
  const gap=report=>report.analysis.peak?.shortfall??(report.analysis.complete&&!report.unknownCredit&&!report.utilitiesUnplanned?0:null);

  metric('Обычные расходы в день',r.baseline.daily,after.daily);

  host.append(table);
  if(moneyAfter.free!==null)line(host,moneyAfter.free<0?'При текущих расходах будет не хватать '+money(-moneyAfter.free)+' за 30 дней.':'При текущих расходах останется '+money(moneyAfter.free)+' за 30 дней.');
  if(partial&&moneyAfter.knownFree!==null)line(host,moneyAfter.knownFree<0?'Даже без неучтённых платежей будет не хватать минимум '+money(-moneyAfter.knownFree)+' за 30 дней.':'Без неучтённых платежей останется '+money(moneyAfter.knownFree)+'. Реальный остаток может быть меньше.');
  if(partial)line(host,'В расчёт включены известные суммы. Для точного итога уточни недостающие платежи.');
  const info=el('details');info.append(el('summary','Суммы и сроки'));host.append(info);
  line(info,'Наибольшая нехватка за 90 дней: '+money(gap(r.baseline))+' → '+money(gap(after))+'.');
  for(const d of r.payoffs){
   line(info,d.name+' · долг '+money(d.amount)+', из резерва платежа '+money(d.used)+', из подушки '+money(d.draw)+'.');
   line(info,d.avoided===null?'Неизвестен график платежей.':'По графику ближайших 90 дней платежи уменьшатся в среднем на '+money(d.avoided)+' за 30 дней.');
   line(info,d.recovered?'Сумма отменённых платежей сравняется с суммой погашения к '+date(d.recovered)+'.':'За 90 дней возврат всей суммы за счёт отменённых платежей не подтверждён.');
  }
  if(r.payoffs.length)line(info,'Проценты на дату закрытия уточни по выписке.');
  if(r.proceeds)line(info,'Получено в кредит: '+money(r.proceeds)+'.');
  if(r.immediate)line(info,'На автомобиль сегодня потребуется '+money(r.immediate)+'.');
  if(!r.payoffs.length)line(info,'Свободно сразу после решения: '+money(r.after.opening)+'.');
  if(r.safer)line(host,'По прогнозу безопаснее купить '+date(r.safer)+'.');
  if(after.daily===null)line(host,'Нужна история обычных расходов.');
  if(after.unknownCredit||after.utilitiesUnplanned)for(const item of r.baseline.missingObligations||[])line(host,'Уточни: '+item+'.');
  const next=after.days.find(d=>d.rows.some(row=>row.payroll&&!row.received));
  if(next)line(info,'До выплаты '+date(next.date)+': '+(risk&&risk.date<=next.date?'возможна нехватка.':known?'денег хватает.':'данных недостаточно.'));
  for(const [key,title] of [['income','Доходы'],['bills','Обязательные платежи'],['living','Обычные расходы']])line(info,title+' за 30 дней: '+money(r.beforeStats[key])+' → '+money(moneyAfter[key])+'.');
  for(const n of [30,60,90])line(info,'Остаток на '+n+'-й день: '+money(r.baseline.days[n-1].balance)+' → '+money(after.days[n-1].balance)+'.');
  line(info,'Суммы за 30 дней усреднены по прогнозу на 90 дней.');
  button(host,'Подробный прогноз по дням',showCalendar);button(host,'Изменить условия',()=>combined?list():form(actions[0].ui,0));
  button(host,'Выбрать другой сценарий',()=>{apply(null);reset();});
 }
 return {reset,start(kind,values){combined=false;actions=[{ui:kind,...values}];form(kind,0);}};
}
