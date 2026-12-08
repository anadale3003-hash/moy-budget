const test=require('node:test');
const assert=require('node:assert/strict');
const finance=require('../financial-engine');
const scanner=import('../scanner/receipt.mjs');
const qr='t=20261206T103012&s=180.00&fn=9999000011112222&i=344&fp=123456&n=1';
const text=['МАГАЗИН ЛУНА','КАССОВЫЙ ЧЕК','06.12.2026 10:30','Молоко 2 x 50.00 = 100.00','Порошок 1 x 90.00 = 90.00','Скидка 10.00','ИТОГО 180.00','Безналичными 180.00'].join('\n');
test('фискальный QR сохраняет реквизиты, время и копейки',async()=>{
 const {parseQR}=await scanner;
 const d=parseQR(qr);
 assert.deepEqual([d.day,d.time,d.total,d.fn,d.fd,d.fp,d.shop,d.items],['2026-12-06','10:30:12',18000,'9999000011112222','344','123456','',[]]);
 for(const bad of [qr+'&s=2',qr.replace('1206','0231'),qr.replace('180.00','-180'),qr.replace('103012','246060'),'https://example.com'])assert.equal(parseQR(bad),null);
});
test('возврат и расход блокируются независимо от способа ввода',async()=>{
 const {parseText,parseQR,groupItems}=await scanner;
 for(const d of [parseText('ВОЗВРАТ ПРИХОДА\n'+text),...[2,3,4].map(n=>parseQR(qr.replace('n=1','n='+n)))])
  assert.throws(()=>groupItems(d,true,'food',['food']),/покупку/);
});
test('OCR извлекает позиции, количество, цены и скидку, исключая способы оплаты',async()=>{
 const {parseText}=await scanner,d=parseText(text);
 assert.equal(d.shop,'МАГАЗИН ЛУНА');assert.equal(d.day,'2026-12-06');assert.equal(d.time,'10:30');assert.equal(d.total,18000);
 assert.deepEqual(d.items,[{name:'Молоко',qty:2,unit:5000,gross:10000,discount:0},{name:'Порошок',qty:1,unit:9000,gross:9000,discount:1000}]);
 assert.equal(parseText(text.replace('ИТОГО 180','ИТОГО 190')).items[1].gross,10000);
});
test('суммы чека совпадают с фактическим списанием и расходом финансового ядра',async()=>{
 const {parseText,groupItems}=await scanner,d=parseText(text),choices=['Продукты','Бытовая химия'];
 d.items.forEach((item,i)=>item.choice=choices[i]);
 for(const single of [true,false]){
  const groups=groupItems(d,single,choices[0],choices);
  assert.equal(groups.length,single?1:2);
  const expenses=groups.map(([type,c])=>({type,category:'family',date:d.day,amount:c/100}));
  const data={expenses,startBalances:{date:d.day,balances:{family:1000}},receipts:[],extraIncomes:[],transfers:[],regularPayments:[]};
  const iso=x=>x.toISOString().slice(0,10),engine=finance.create({data,iso,calendarAddDays:(x,n)=>new Date(+x+n*86400000)});
  assert.equal(engine.rawCategoryBalanceAt('family',d.day),820);
  assert.equal(engine.calendarDailyActual(new Date(d.day)).todaySpent,180);
  assert.equal(engine.calendarDailyActual(new Date('2026-12-07')).daily,180);
 }
 d.total++;assert.throws(()=>groupItems(d,false,'',choices),/расходится/);
 d.total--;d.items[0].choice='removed';assert.throws(()=>groupItems(d,false,'',choices),/категорию/);
});
test('дубликаты по фотографии, QR и фискальным полям после исправлений',async()=>{
 const {receiptKeys,parseQR,parseText,duplicate}=await scanner;
 const photo={...parseText(text),imageKey:'image/abc'};
 const sale=parseQR(qr),expenses=[{scanKeys:receiptKeys(photo)}];
 assert.equal(duplicate(sale,expenses),true);
 assert.equal(duplicate({...photo,day:'2026-12-07'},expenses),true);
 const stored=[{scanKeys:receiptKeys(sale)}];
 assert.equal(duplicate({...sale,total:20000},stored),true);
 assert.equal(duplicate({...sale,fd:'345'},stored),false);
 assert.equal(duplicate({...photo,time:'11:00',imageKey:'image/def'},stored),false);
});
test('весовой товар на двух строках и целый итог',async()=>{
 const {parseText}=await scanner;
 const d=parseText('ООО Магазин\nПриход\nЯблоки\n0,500 х 200,00\nИТОГ:100');
 assert.deepEqual(d.items,[{name:'Яблоки',qty:0.5,unit:20000,gross:10000,discount:0}]);
 assert.equal(d.total,10000);
});
test('история банка разделяет расходы по датам и пропускает поступления, переводы и баланс',async()=>{
 const {parseBankText}=await import('../scanner/bank.mjs');
 const text=[
  'История операций','Баланс 34 000 ₽','Сегодня','Магазин −1 250,45 ₽',
  'Возврат +450 ₽','Перевод на свой счёт −150 ₽','Кафе','−180,50',
  'Вчера','Аптека 345 ₽','Обмен −20 USD','31 декабря','Такси −550 ₽'
 ].join('\n');
 assert.deepEqual(parseBankText(text,'2026-01-03','2025-12-29'),[
  {date:'2026-01-03',amount:125045,note:'Магазин'},
  {date:'2026-01-03',amount:18050,note:'Кафе',needsAmountCheck:true},
  {date:'2026-01-02',amount:34500,note:'Аптека'},
  {date:'2025-12-31',amount:55000,note:'Такси'}
 ]);
 assert.deepEqual(parseBankText('Кафе\n\n−180,50 ₽\n1 января 2026 в 10:30','2026-01-03','2026-01-03'),[
  {date:'2026-01-01',amount:18050,note:'Кафе'}
 ]);
 assert.deepEqual(parseBankText('Кафе −180 ₽','2026-01-03','2026-01-02'),[
  {date:'2026-01-02',amount:18000,note:'Кафе'}
 ]);
});
test('история банка сохраняет покупки со значком после суммы и латинским названием и исправляет ошибки в названиях магазинов',async()=>{
 const {parseBankText}=await import('../scanner/bank.mjs');
 const text=[
  '6 декабря, Bc','5201 ZOO −2 074Р 6','Ветклиники и зоомагазины · Карта **8454 +103 ₽',
  'Перевод между счетами 1 000 ₽','браг −2 462,78 РФ +24 ₽',
  'Проценты на остаток +19,99 ₽','Кафе −100 Р o'
 ].join('\n');
 assert.deepEqual(parseBankText(text,'2026-12-08','2026-12-08'),[
  {date:'2026-12-06',amount:207400,note:'5201 ZOO — зоомагазин'},
  {date:'2026-12-06',amount:246278,note:'SPAR'},
  {date:'2026-12-06',amount:10000,note:'Кафе'}
 ]);
});
test('добавленная OCR цифра у суммы перевода требует сверки',async()=>{
 const {parseBankText}=await import('../scanner/bank.mjs');
 for(const digits of ['110002','11 0002']){
  assert.deepEqual(parseBankText('Ирина Романовна Е. −'+digits+' ₽','2026-12-07','2026-12-07'),[
   {date:'2026-12-07',amount:11000200,note:'Ирина Романовна Е.',needsAmountCheck:true,suggestedAmount:1100000}
  ]);
 }
 assert.deepEqual(parseBankText('Роснефть −1 999,48 ₽','2026-12-07','2026-12-07'),[
  {date:'2026-12-07',amount:199948,note:'Роснефть'}
 ]);
});
