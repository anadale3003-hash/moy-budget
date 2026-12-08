const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const html = read('index.html');
test('production PWA caches the exact local financial engine loaded by the home screen',()=>{
  const worker=read('sw.js'),script=html.match(/<script src="([^"]*financial-engine\.js[^"]*)"/)[1];
  assert.ok(worker.includes("'"+script+"'"));
  assert.equal(require('node:crypto').createHash('sha256').update(read('financial-engine.js')).digest('hex').slice(0,10),script.split('?v=')[1]);
  assert.match(html,/const SALDOZA_BUDGET_KEY='my-budget-v1'/);
  assert.match(html,/const productionWorkerUrl=new URL\('\.\/sw.js'/);
  assert.ok(html.includes("const APP_VERSION='"+JSON.parse(read('version.json')).version+"'"));
});
test('existing v1 backups accept signed reconciliation and reject negative expenses',()=>{
  const scope={purchaseCents:value=>Math.round(Number(value)*100),fromISO:s=>/^\d{4}-\d{2}-\d{2}$/.test(s),isReserveTransfer:()=>false,normalizeBudget:()=>{},reserveIsSolvent:()=>true};
  vm.runInNewContext(html.match(/^function readBackup\([^]*?^\}/m)[0],scope);
  const old={version:1,data:{months:{},weights:{},expenses:[],debt:0,reserved:0,wifeAdjustments:[{date:'2026-12-01',amount:-0.01}]}};
  assert.equal(scope.readBackup(JSON.stringify(old)).wifeAdjustments[0].amount,-0.01);
  old.data.expenses.push({date:'2026-12-01',amount:-0.01});
  assert.throws(()=>scope.readBackup(JSON.stringify(old)),/Некорректная копия/);
});
