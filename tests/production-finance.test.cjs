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
  const scope={fromISO:s=>/^\d{4}-\d{2}-\d{2}$/.test(s),isReserveTransfer:()=>false,normalizeBudget:()=>{},reserveIsSolvent:()=>true};
  vm.runInNewContext(html.match(/^function readBackup\([^]*?^\}/m)[0],scope);
  const old={version:1,data:{months:{},weights:{},expenses:[],debt:0,reserved:0,wifeAdjustments:[{date:'2026-12-01',amount:-0.01}]}};
  assert.equal(scope.readBackup(JSON.stringify(old)).wifeAdjustments[0].amount,-0.01);
  old.data.expenses.push({date:'2026-12-01',amount:-0.01});
  assert.throws(()=>scope.readBackup(JSON.stringify(old)),/Некорректная копия/);
});

test('economy retains all 29 kopecks across December and January',()=>{
  const scope={
    Date:class extends Date { constructor(...args){super(...(args.length?args:[2026,0,2,12]));} },
    month:'2026-01',currentMonth:'2026-01',num:Number,
    iso:d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),
    data:{expenses:[{category:'family',date:'2025-12-01',amount:1.29},{category:'family',date:'2026-01-01',amount:1}],transfers:[]},
    cats:[{id:'family',name:'Семья'}],categoryBalanceAt:()=>100
  };
  vm.runInNewContext(html.match(/^function analyticsEconomy\([^]*?^\}/m)[0],scope);
  assert.equal(scope.analyticsEconomy().available,0.29);
  scope.data.transfers.push({kind:'economy',period:'2026-01',from:'family',to:'savings',amount:0.29});
  assert.equal(scope.analyticsEconomy().available,0);
});
