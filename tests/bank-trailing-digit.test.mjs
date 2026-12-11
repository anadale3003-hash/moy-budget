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
