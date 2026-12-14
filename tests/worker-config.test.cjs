const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'..',name),'utf8'));
test('root and subdirectory Cloudflare builds preserve Worker identity, bindings, migrations and schedule',()=>{
 const config=read('push-worker/wrangler.jsonc');
 assert.deepEqual(read('wrangler.jsonc'),{...config,main:'push-worker/'+config.main});
 for(const key of ['dependencies','devDependencies'])assert.deepEqual(read('package.json')[key],read('push-worker/package.json')[key]);
});
