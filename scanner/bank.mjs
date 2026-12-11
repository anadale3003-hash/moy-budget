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

export function parseBankText(text, today, fallbackDay) {
  const rows = [];
  const dates = new Set();
  let day = '';
  let previous = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[|]/g,' ').replace(/\s+/g,' ').trim();
    if (!line) continue;
    const date = dateHeading(line,today);
    if (date!==null) { day=date; if(date)dates.add(date); previous=''; continue; }
    if (heading.test(line)) { previous=''; continue; }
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
    const suggestedAmount = extraDigit || possibleGlyph ? cents(compact.slice(0,-1)) : 0;
    const needsAmountCheck = !currency || suggestedAmount>0 || /^\d{6,}$/.test(digits);
    if (amount>0 || suggestedAmount>0) rows.push({date:day,amount:amount||0,note:merchantNames.get(label.toLocaleLowerCase('ru'))||label,
      ...(needsAmountCheck && {needsAmountCheck:true}),...(suggestedAmount>0 && {suggestedAmount})});
  }
  if(rows.length===1 && !rows[0].date && dates.size===1)rows[0].date=[...dates][0];
  return rows.map(row=>({...row,date:row.date||fallbackDay}));
}
