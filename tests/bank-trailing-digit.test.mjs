import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBankText} from '../scanner/bank.mjs';
const day='2026-12-10';
const parse=s=>parseBankText(s,day,day)[0];
test('OCR trailing digit offers correction without silently changing amount',()=>{
 for(const raw of ['23902','2 3902']){
  const row=parse('Test shop -'+raw);
  assert.equal(row.amount,2390200);
  assert.equal(row.suggestedAmount,239000);
  assert.equal(row.needsAmountCheck,true);
 }
});
test('explicit ruble amount ending in 2 stays unchanged',()=>{
 const row=parse('Test shop -23902 ₽');
 assert.equal(row.amount,2390200);
 assert.equal(row.suggestedAmount,undefined);
});
test('decimal amount stays unchanged',()=>{
 const row=parse('Test shop -664,60 ₽');
 assert.equal(row.amount,66460);
});

test('bank example totals 3455.60 after choosing the alternative and excludes cashback',()=>{
 const rows=parseBankText([
  'Сегодня','Добросвязь −400 ₽','Добросвязь −1 ₽','SPAR −664,60 ₽ +6 ₽',
  'MS402000 Q STORE −2 3902 +23 ₽'
 ].join('\n'),day,day);
 assert.deepEqual(rows.map(row=>row.note),['Добросвязь','Добросвязь','SPAR','MS402000 Q STORE']);
 assert.equal(rows.at(-1).amount,2390200);
 assert.equal(rows.at(-1).suggestedAmount,239000);
 assert.equal(rows.reduce((sum,row)=>sum+(row.suggestedAmount??row.amount),0),345560);
});

test('rubles, non-breaking thousands separators and detached OCR icons keep genuine endings',()=>{
 for(const [text,amount] of [['−2\u202f392 ₽',239200],['−2\u00a0392,12 ₽ 2',239212],['−12 ₽',1200]]){
  const row=parse('Кафе '+text);
  assert.equal(row.amount,amount);
  assert.equal(row.suggestedAmount,undefined);
 }
 const malformed=parse('Кафе −664,602');
 assert.equal(malformed.amount,0);
 assert.equal(malformed.suggestedAmount,66460);
 assert.equal(parse('Кафе −664.62 ₽').amount,66462);
});

function layout(text,gap=-1){
 const symbols=[...text.replace(/\s/g,'')].map((text,i)=>{
  const x=i*12+(i>=gap&&gap>=0?12:0);
  return {text,bbox:{x0:x,x1:x+10,y0:0,y1:20}};
 });
 return {paragraphs:[{lines:[{words:[{symbols}]}]}]};
}
test('currency column and detached glyphs keep disputed values out of the total',()=>{
 const ref='Shop -1234 ₽', raw='Cafe -23902';
 const row=parseBankText(ref+'\n'+raw,day,day,[layout(ref),layout(raw)])[1];
 assert.equal(row.amount,0);
 assert.equal(row.ocrAmount,2390200);
 assert.equal(row.suggestedAmount,239000);
 assert.equal(row.needsAmountCheck,true);
 for(const line of ['Cafe -2390 2 ₽','Cafe -23902 ₽']){
  const item=parseBankText(line,day,day,[layout(line,9)])[0];
  assert.equal(item.amount,0);
  assert.equal(item.ocrAmount,2390200);
  assert.equal(item.suggestedAmount,239000);
  assert.equal(item.needsAmountCheck,true);
 }
});
test('a separate icon after the ruble glyph is outside the amount',()=>{
 const line='Cafe -2392P ЦП +23 ₽';
 assert.equal(parseBankText(line,day,day,[layout(line,10)])[0].amount,239200);
 for(const [text,amount] of [['2',200],['392',39200],['2 392',239200],['23 902',2390200],['23902',2390200],['2390,12',239012]]){
  const line='Cafe -'+text+' ₽';
  const row=parseBankText(line,day,day,[layout(line)])[0];
  assert.equal(row.amount,amount);
  assert.equal(row.suggestedAmount,undefined);
 }
});
test('light and dark OCR transcripts with a detached badge require review',()=>{
 for(const currency of ['2','?']){
  const line='Q STORE -2 390'+currency+' П';
  const row=parseBankText(line,day,day,[layout(line,12)])[0];
  assert.equal(row.needsAmountCheck,true);
  assert.equal(row.suggestedAmount||row.amount,239000);
  if(currency==='2')assert.equal(row.ocrAmount,2390200);
 }
});
