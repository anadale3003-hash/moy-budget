const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../index.html'),'utf8');
const model=src.slice(src.indexOf('function capitalSnapshot('),src.indexOf('function assignContribution('));
function snapshot(reserveTarget,goals,reserve=300000,savings=75000,legacy=1000000){
 const data={ladder:{reserveTarget,targetAmount:legacy},purposes:goals,
  transfers:[{purposeId:'a',purposeAmount:5000,date:'2026-01-02'}]};
 const before=JSON.stringify(data);
 const result=vm.runInNewContext(model+';capitalSnapshot()',{
  data,ladderSettings:()=>data.ladder,actualReserve:()=>reserve,goalSavingsBalance:()=>savings,
  num:n=>Math.max(0,Number(n)||0),iso:()=> '2026-01-03'
 });
 assert.equal(JSON.stringify(data),before);
 return result;
}
test('reserve plus goals replace the old overall target without consuming free capital',()=>{
 const s=snapshot(1000000,[{id:'a',target:50000,start:15000}]);
 assert.equal(s.goal,1050000);
 assert.equal(s.total,375000);
 assert.equal(s.purposes.free,55000);
 assert.equal(s.funded,320000);
 assert.equal(s.remaining,730000);
});
test('excess reserve cannot fund a second goal and free cash cannot complete it',()=>{
 const s=snapshot(100,[{target:20.01,start:10},{target:30.02,start:8.51}],150,200);
 assert.equal(s.goal,150.03);
 assert.equal(s.funded,118.51);
 assert.equal(s.remaining,31.52);
 assert.equal(s.total,350);
 assert.equal(s.purposes.free,181.49);
});
test('legacy standalone plan is a fallback only and no target is invented',()=>{
 assert.equal(snapshot(0,[],0,1,70000).goal,70000);
 assert.equal(snapshot(0,[],0,1,null).goal,0);
 assert.equal(snapshot(0,[{target:44,start:1}],500,1).funded,1);
 assert.equal(snapshot(100,[],200,0).funded,100);
});
