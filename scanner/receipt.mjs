const moneyPattern = /^(\d+)(?:[.,](\d{1,2}))?$/;
export function cents(value) {
  const match = String(value ?? '').replace(/\s/g, '').match(moneyPattern);
  if (!match) return NaN;
  const amount = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(amount) ? amount : NaN;
}
export function validDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(day + 'T12:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(day);
}
export function fiscalKey({fn, fd, fp}) {
  return /^\d{16}$/.test(fn) && /^\d{1,10}$/.test(fd) && /^\d{1,10}$/.test(fp)
    ? ['fiscal', fn, Number(fd), Number(fp)].join('/') : '';
}
export function parseQR(raw) {
  const params = new URLSearchParams(raw.slice(raw.indexOf('?') + 1));
  if (!['t','s','fn','i','fp','n'].every(k => params.getAll(k).length === 1)) return null;
  const [stamp, total, fn, fd, fp, operation] = ['t','s','fn','i','fp','n'].map(k => params.get(k));
  const m = /^(\d{4})(\d\d)(\d\d)T([01]\d|2[0-3])([0-5]\d)([0-5]\d)?$/i.exec(stamp);
  if (!m || !fiscalKey({fn,fd,fp}) || !/^[1-4]$/.test(operation) || !(cents(total)>0)) return null;
  const day = m.slice(1,4).join('-');
  if (!validDate(day)) return null;
  return {day,time:m.slice(4).filter(Boolean).join(':'),total:cents(total),fn,fd,fp,
    shop:'',items:[],blocked:operation!=='1'};
}
const amountEnd = /(?:^|\s|=)(\d+(?:[.,]\d{2}))\s*(?:₽|руб\.?)?$/i;
const totalEnd = /(?:^|[\s:=])(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?)?$/i;
const detail = /^(.*?)\s*(\d+(?:[.,]\d{1,3})?)\s*[*хx×]\s*(\d+(?:[.,]\d{2})?)(?:\s*(?:=|\s)\s*(\d+[.,]\d{2}))?$/i;
const skip = /^(?:кассир|касса|смена|кассовый|чек|ф[днп]|инн|рн |ккт|ндс|налог|тел\.|адрес|приход|скидк|сумма|оплат|безнал|налич|сдача|итог|всего|к оплате|\d{2}[./-]\d{2})/i;
export function parseText(text) {
  const lines = text.split(/\r?\n/).map(x=>x.replace(/[|]/g,' ').replace(/\s+/g,' ').trim()).filter(Boolean);
  const date = text.match(/(?:^|\D)(\d{2})[./-](\d{2})[./-](20\d\d|\d\d)(?!\d)/);
  const day = date ? [date[3].padStart(4,'20'),date[2],date[1]].join('-') : '';
  const time = text.match(/(?:^|\s)((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)(?!\d)/)?.[1] || '';
  const fields = {fn:/ФН\s*(?:№|:)?\s*(\d{16})/i,fd:/ФД\s*(?:№|:)?\s*(\d{1,10})/i,fp:/ФП(?:Д)?\s*(?:№|:)?\s*(\d{1,10})/i};
  const fiscal = Object.fromEntries(Object.entries(fields).map(([k,re])=>[k,text.match(re)?.[1]||'']));
  const totalLine = lines.findLast(x=>/^(?:итого?|к оплате|всего к оплате)(?:\s|:|=)/i.test(x) && !/скид|эконом/i.test(x) && totalEnd.test(x));
  const shop = lines.slice(0,5).find(x=>/[а-яa-z]{2}/i.test(x) && !skip.test(x) && !amountEnd.test(x) && !/возврат|^[*#\d]/i.test(x)) || '';
  const items = [];
  let previous = '';
  for (const line of lines) {
    if (line===totalLine) break;
    if (/^скидка\s*(?:на товар)?\s*[:=-]?\s*\d+[.,]\d{2}$/i.test(line) && items.length) {
      items.at(-1).discount = cents(line.match(/\d+[.,]\d{2}$/)[0]); continue;
    }
    if (skip.test(line) || line===shop) { previous=''; continue; }
    const parts = line.match(detail), end = line.match(amountEnd);
    if (!parts && !end) { previous=line; continue; }
    const name = (parts ? parts[1] : line.slice(0,end.index)).trim() || previous;
    previous='';
    if (!/[а-яa-z]/i.test(name)) continue;
    const qty=parts ? Number(parts[2].replace(',','.')) : 1;
    const unit=cents(parts ? parts[3] : end[1]);
    const gross=parts?.[4] ? cents(parts[4]) : Math.round(qty*unit);
    items.push({name,qty,unit,gross,discount:0});
  }
  const total = totalLine ? cents(totalLine.match(totalEnd)[1]) : 0;
  // Some tills print the discounted amount on the product line.
  if (total && items.some(i=>i.discount) && items.reduce((s,i)=>s+i.gross,0)===total)
    for (const i of items) i.gross += i.discount;
  return {shop,day:validDate(day)?day:'',time,total,items,...fiscal,
    blocked:/(?:возврат\s+(?:прихода|расхода|товара|покупки)|^\s*(?:возврат|расход|чек коррекции)\s*$)/im.test(text)};
}
export function productKey(name) {
  return String(name).toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^а-яa-z]+/gi,' ').trim();
}
export function groupItems(draft, single, choice, allowed) {
  if (draft.blocked) throw Error('Этот чек нельзя записать как покупку.');
  if (!validDate(draft.day) || !Number.isSafeInteger(draft.total) || draft.total<=0) throw Error('Проверь дату и итоговую сумму.');
  const groups = new Map();
  function add(key, sum) {
    if (!allowed.includes(key)) throw Error('Выбери категорию расхода.');
    groups.set(key,(groups.get(key)||0)+sum);
  }
  let subtotal=0;
  for (const item of draft.items) {
    if (!item.name.trim() || !(item.qty>0) || !Number.isFinite(item.qty) ||
        ![item.unit,item.gross,item.discount].every(n=>Number.isSafeInteger(n)&&n>=0) || item.discount>item.gross)
      throw Error('Проверь название, количество, стоимость и скидку товара.');
    const net=item.gross-item.discount;
    subtotal+=net;
    if (!single && net) add(item.choice, net);
  }
  if (draft.items.length && subtotal!==draft.total) throw Error('Сумма позиций расходится с итогом. Исправь товары или сумму.');
  if (single) add(choice,draft.total);
  if (!groups.size) throw Error('Выбери категорию расхода.');
  return [...groups];
}
export function receiptKeys(d) {
  const keys=[fiscalKey(d),d.imageKey];
  if (d.day && d.time && d.total) keys.push(['sale',d.day,d.time.slice(0,5),d.total].join('/'));
  if (!d.time && d.shop && d.items.length) keys.push(JSON.stringify([productKey(d.shop),d.day,d.total,d.items.map(i=>[productKey(i.name),i.gross-i.discount])]));
  return keys.filter(Boolean);
}
export function duplicate(d, expenses) {
  const keys=new Set([...(d.originalKeys||[]),...receiptKeys(d)]);
  const fiscal=[...keys].filter(k=>k.startsWith('fiscal/'));
  return expenses.some(e=>{
    const saved=e.scanKeys || [];
    if (!Array.isArray(saved)) return false;
    if (fiscal.length && saved.some(k=>typeof k==='string' && k.startsWith('fiscal/'))) return fiscal.some(k=>saved.includes(k));
    return saved.some(k=>keys.has(k));
  });
}
