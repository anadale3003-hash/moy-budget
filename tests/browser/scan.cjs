// Start a static server in the repository root. See README for the test command.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fixture=name=>path.join(__dirname,'saldoza-'+name+'.png');
const url=process.env.SCAN_URL||'http://127.0.0.1:8117/';
async function run(){
 const useWebKit=process.env.SCAN_ENGINE==='webkit',fakeVideo=process.env.SCAN_VIDEO;
 const browser=useWebKit?await webkit.launch():await chromium.launch({
  executablePath:process.env.CHROME_BIN||undefined,
  args:fakeVideo?['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+fakeVideo]:[]
 });
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const requests=[];page.on('request',r=>requests.push(r.url()));
  await page.addInitScript(()=>localStorage.setItem('saldoza-guide-stage','6'));
  await page.goto(url);
  await page.locator('.tab[data-go="expense"]').click();
  const dialog=page.locator('dialog.receipt-dialog[open]');
  const save=dialog.getByRole('button',{name:'Сохранить расход'});
  const expenses=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('my-budget-v1')).expenses);
  const photo=async file=>{
   await dialog.locator('input[type=file]').last().setInputFiles(file);
   await dialog.getByLabel('Итог чека, ₽').waitFor({timeout:60000});
  };
  async function open(){
   await page.locator('[data-ops-action="expense"]').click();
   await page.locator('#smartScan').click();
  }
  await open();assert(!requests.some(u=>u.includes('/vendor/')));
  await photo(fixture('receipt'));
  assert.equal(await dialog.getByLabel('Итог чека, ₽').inputValue(),'180.00');
  assert.equal(await dialog.getByLabel('Магазин').inputValue(),'МАГАЗИН ЛУНА');
  assert.equal(await dialog.locator('fieldset').count(),2);
  assert.equal((await expenses()).length,0);
  await dialog.getByText('Товары · 2').click();
  const types=dialog.getByLabel('Категория товара');
  assert.equal(await types.first().inputValue(),'["family","Продукты"]');
  assert.equal(await types.last().inputValue(),'["family","Бытовая химия"]');
  await types.last().selectOption({label:'Семейные нужды · Гигиена'});
  await dialog.getByLabel('Итог чека, ₽').fill('181');assert(await save.isDisabled());
  await dialog.getByLabel('Итог чека, ₽').fill('180');
  await save.click();await dialog.waitFor({state:'detached'});
  assert.deepEqual((await expenses()).map(e=>[e.type,e.amount]),[['Продукты',100],['Гигиена',80]]);
  await open();
  if(!useWebKit && fakeVideo)await dialog.getByText('Сканировать QR-код камерой').click();
  else await photo(fixture('qr'));
  assert.equal(await dialog.getByLabel('Дата',{exact:true}).inputValue(),'2026-12-06');
  await dialog.getByLabel('Конверт и вид расхода').selectOption({label:'Семейные нужды · Продукты'});
  await save.click();await dialog.getByText('Этот чек уже внесён.').waitFor();
  assert.equal((await expenses()).length,2);
  await dialog.getByLabel('Закрыть').click();
  await page.locator('#scanExpense').click();await photo(fixture('receipt'));
  assert.equal(await types.last().inputValue(),'["family","Гигиена"]');
  await dialog.getByLabel('Закрыть').click();
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied','NotAllowedError'));});
  await page.locator('#scanExpense').click();await dialog.getByText('Сканировать QR-код камерой').click();
  await dialog.getByText(/Камера недоступна/).waitFor();await dialog.getByText('Ввести вручную').click();
  assert(await page.locator('#expenseAmount').isVisible());
  assert(!requests.some(u=>/^https?:/.test(u)&&new URL(u).origin!==new URL(url).origin));
 }finally{await browser.close();}
}
run().then(()=>console.log('Проверки сканера в браузере прошли.')).catch(e=>{console.error(e);process.exitCode=1;});
