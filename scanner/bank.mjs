import {cents, validDate} from './receipt.mjs';

const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const exclusions = /^(?:баланс|остаток|доступно|итого?|всего|поступление|проценты|пополнение|возврат|к[эе]шб[эе]к|перевод|отмен[аеё]|отклон[её])/i;
const heading = /^(?:история|операции|все операции|расходы|покупки|фильтры?|поиск|главная|категории|сегодня|вчера)(?:\s*[:.,-])?$/i;
const rubles = String.raw`₽|руб\.?|[рp]\.?|RUB`;
const amount = String.raw`(^|\s)([+\-−–—])?\s*(\d+(?: \d{3})*(?: \d{3}2)?(?:[.,]\d{1,2}2?)?)`;
const currency = `${rubles}|[€$¥£]|USD|EUR`;
// OCR may render the small transaction icon as punctuation, a letter, or a digit.
const bankIcon = String.raw`(?:\s*[^\p{L}\p{N}\s+\-−–—])*\s*[oо0ф62]?`;
const cashback = String.raw`(?:\s*\+ ?\d+(?:[.,]\d{1,2})?\s*(?:${rubles}))?`;
const amountEnd = new RegExp(String.raw`${amount}(?:\s*(${currency})${bankIcon})?${cashback}$`,'iu');
const rubleCurrency = new RegExp(`^(?:${rubles})$`,'i');
const merchantNames = new Map([
  ['браг','SPAR'],
  ['spar','SPAR'],
  ['5201 zoo','5201 ZOO — зоомагазин']
]);

function calendarDay(day, month, year) {
  const value = [year, month, day].map((part,i)=>String(part).padStart(i ? 2 : 4,'0')).join('-');
  return validDate(value) ? value : '';
}

function dateHeading(line, today) {
  const lower = line.toLocaleLowerCase('ru')
    .replace(/[,.:]$/,'')
    .replace(/,\s*(?:[вb][сc]|[пp][нh]|[сc][б6]|[пp][тt]|[сc][рp]|вт|чт)$/i,'')
    .replace(/^(?:сегодня|вчера),\s*/,'')
    .replace(/(?:,?\s+(?:в\s+)?\d{1,2}:\d{2})$/,'');
  if (lower === 'сегодня') return today;
  if (lower === 'вчера') {
    const date = new Date(today + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()-1);
    return date.toISOString().slice(0,10);
  }
  const numeric = /^(\d{1,2})[./](\d{1,2})(?:[./](20\d\d|\d\d))?(?:,?\s+[а-я]+)?$/i.exec(lower);
  const named = /^(\d{1,2}) ([а-я]+)(?: (20\d\d))?(?:,?\s+[а-я]+)?$/i.exec(lower);
  const match = numeric || (named && months.includes(named[2]) ? named : null);
  if (!match) return null;
  const month = numeric ? Number(match[2]) : months.indexOf(match[2])+1;
  const year = match[3] ? Number(match[3].padStart(4,'20')) : Number(today.slice(0,4));
  const date = calendarDay(match[1],month,year);
  return date && !match[3] && date>today ? calendarDay(match[1],month,year-1) : date;
}

// Index by line content rather than position: Tesseract inserts blank lines
// between blocks. Never borrow coordinates from an unrelated transaction.
function bankLayout(blocks) {
  const lines=new Map(), rubleBoxes=[];
  for(const block of blocks||[])for(const paragraph of block.paragraphs)for(const line of paragraph.lines){
    const symbols=line.words.flatMap(word=>word.symbols);
    const key=symbols.map(s=>s.text).join('');
    if(!lines.has(key))lines.set(key,[]);
    lines.get(key).push(symbols);
    for(let i=1;i<symbols.length;i++){
      if(/\d/.test(symbols[i-1].text)&&/^[₽рp]$/i.test(symbols[i].text))rubleBoxes.push(symbols[i].bbox);
    }
  }
  return {lines,rubleBoxes};
}

function separated(a,b){
  const h=a.y1-a.y0;
  return b.x0-a.x1>h*0.36 || Math.abs(b.y1-a.y1)>h*0.3 || b.y1-b.y0<h*0.7;
}

export function parseBankText(text, today, fallbackDay, blocks) {
  const {lines,rubleBoxes}=bankLayout(blocks);
  const rows = [];
  const dates = new Set();
  let day = '';
  let previous = '';
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/[|]/g,' ').replace(/\s+/g,' ').trim();
    if (!line) continue;
    const date = dateHeading(line,today);
    if (date!==null) { day=date; if(date)dates.add(date); previous=''; continue; }
    if (heading.test(line)) { previous=''; continue; }
    const symbols=lines.get(raw.replace(/\s/g,''))?.shift();
    // A detached status icon can itself read as several letters or digits.
    // If the currency itself reads as 2, require an explicit choice.
    const icon=/(\d\s*(?:₽|[рp?]|2(?!\s*[рp\d])))(\s*[\p{L}\d]{1,2})(?=\s*(?:\+|$))/iu.exec(line);
    let iconAfterTwo=false;
    if(icon && symbols){
      const i=line.slice(0,icon.index+icon[1].length).replace(/\s/g,'').length;
      if(symbols[i] && separated(symbols[i-1].bbox,symbols[i].bbox)){
        iconAfterTwo=icon[1].endsWith('2');
        // A question mark in the currency slot is not proof of rubles.
        // Leave the amount unsigned by currency so it requires review.
        line=line.replace(icon[0],icon[1].replace(/\?$/,''));
      }
    }
    // A detached OCR "2" must not become a standalone two-ruble purchase.
    const detached=/([−–—-]\s*\d+(?: \d{3})*(?:[.,]\d{2})?) 2(?=\s*(?:₽|[рp]|\+|$))/i.test(line);
    if(detached)line=line.replace(/(\d) 2(?=\s*(?:₽|[рp]|\+|$))/i,(_,digit)=>digit+'2');
    const match = amountEnd.exec(line);
    if (!match) {
      if(!/^\d{1,2}:\d{2}$|(?:^|[·•])\s*карта\s/i.test(line))previous=line;
      continue;
    }
    const [, ,sign,digits,currency] = match;
    const label = line.slice(0,match.index).trim() || previous;
    previous='';
    if (sign==='+' || !(/[а-яёa-z]/i.test(label)||label&&sign&&currency) || exclusions.test(label)) continue;
    if (currency && !rubleCurrency.test(currency)) continue;
    if (!sign && !currency) continue;
    const amount = cents(digits);
    const compact = digits.replace(/ /g,'');
    // OCR can fuse a neighbouring glyph with the amount. An extra digit
    // after a thousands group or two kopeck digits is stronger evidence.
    const extraDigit = /(?: \d{3}|[.,]\d{2})2$/.test(digits);
    const possibleGlyph = /^\d{4,}2$/.test(compact) && (!currency || /^\d{6,}$/.test(digits));
    const end=line.slice(0,match.index+match[1].length).replace(/\s/g,'').length+
      (sign?1:0)+compact.length-1;
    const tail=symbols?.[end]?.bbox, prior=symbols?.[end-1]?.bbox;
    const suspectPosition=compact.endsWith('2') && compact.length>1 && tail && prior &&
      (iconAfterTwo || separated(prior,tail) || (!currency && rubleBoxes.some(box=>
        Math.abs(box.x0-tail.x0)<(tail.y1-tail.y0)*0.18 &&
        Math.abs((box.y1-box.y0)-(tail.y1-tail.y0))<(tail.y1-tail.y0)*0.2)));
    const suggestedAmount = extraDigit || possibleGlyph || detached || suspectPosition ? cents(compact.slice(0,-1)) : 0;
    const needsAmountCheck = !currency || detached || suspectPosition || /^\d{4,}2$/.test(digits) || suggestedAmount>0 || /^\d{6,}$/.test(digits);
    // If spatial evidence conflicts with the transcript, neither reading
    // belongs in the total until the user chooses or enters a value.
    const conflict=((extraDigit && symbols) || detached || suspectPosition) && suggestedAmount>0 && amount>0;
    if (amount>0 || suggestedAmount>0) rows.push({date:day,amount:conflict?0:amount||0,
      ...(conflict && {ocrAmount:amount}),note:merchantNames.get(label.toLocaleLowerCase('ru'))||label,
      ...(needsAmountCheck && {needsAmountCheck:true}),...(suggestedAmount>0 && {suggestedAmount})});
  }
  if(rows.length===1 && !rows[0].date && dates.size===1)rows[0].date=[...dates][0];
  return rows.map(row=>({...row,date:row.date||fallbackDay}));
}
