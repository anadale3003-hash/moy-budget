import {cents, validDate} from './receipt.mjs';

const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const exclusions = /^(?:баланс|остаток|доступно|итого?|всего|поступление|пополнение|возврат|к[эе]шб[эе]к|перевод|отмен[аеё]|отклон[её])/i;
const heading = /^(?:история|операции|все операции|расходы|покупки|фильтры?|поиск|главная|категории|сегодня|вчера)(?:\s*[:.,-])?$/i;
const amountEnd = /(^|\s)([+\-−–—])?\s*(\d+(?: \d{3})*(?:[.,]\d{1,2})?)\s*(₽|руб\.?|р\.?|RUB|[€$¥£]|USD|EUR)?$/i;

function calendarDay(day, month, year) {
  const value = [year, month, day].map((part,i)=>String(part).padStart(i ? 2 : 4,'0')).join('-');
  return validDate(value) ? value : '';
}

function dateHeading(line, today) {
  const lower = line.toLocaleLowerCase('ru')
    .replace(/[,.:]$/,'')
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
    if (!match) { previous=line; continue; }
    const [, ,sign,digits,currency] = match;
    const label = line.slice(0,match.index).trim() || previous;
    previous='';
    if (sign==='+' || !/[а-яёa-z]/i.test(label) || exclusions.test(label)) continue;
    if (currency && !/^(?:₽|руб\.?|р\.?|RUB)$/i.test(currency)) continue;
    if (!sign && !currency) continue;
    const amount = cents(digits);
    if (amount>0) rows.push({date:day,amount,note:label,...(!currency && {needsAmountCheck:true})});
  }
  if(rows.length===1 && !rows[0].date && dates.size===1)rows[0].date=[...dates][0];
  return rows.map(row=>({...row,date:row.date||fallbackDay}));
}
