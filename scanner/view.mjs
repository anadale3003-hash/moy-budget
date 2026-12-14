import {cents, parseQR, parseText, fiscalKey, groupItems, receiptKeys, validDate} from './receipt.mjs';
import {parseBankText} from './bank.mjs?v=250';

const vendor = name => new URL('./vendor/'+name,import.meta.url).href;
const scripts = new Map();
function library(name) {
  if (!scripts.has(name)) scripts.set(name,new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=vendor(name);
    script.onload=resolve;
    script.onerror=()=>{scripts.delete(name);script.remove();reject(Error('Не удалось загрузить распознавание. Проверь подключение.'));};
    document.head.append(script);
  }));
  return scripts.get(name);
}
function frame(source,width,height,limit,minWidth=0) {
  const scale=Math.min(Math.max(1,minWidth/width),limit/Math.max(width,height)), canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale)); canvas.height=Math.max(1,Math.round(height*scale));
  canvas.getContext('2d',{willReadFrequently:true}).drawImage(source,0,0,canvas.width,canvas.height);
  return canvas;
}
function decode(canvas) {
  const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
  const raw=window.jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'dontInvert'});
  return raw && parseQR(raw.data);
}
const price=n=>Number.isSafeInteger(n)?(n/100).toFixed(2):'';
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(n/100);
function button(label,action) {
  const b=document.createElement('button');b.type='button';b.className='btn secondary';b.textContent=label;b.onclick=action;return b;
}
function field(parent,title,control) {
  const label=document.createElement('label');label.className='field';
  const span=document.createElement('span');span.textContent=title;label.append(span,control);parent.append(label);return control;
}
function input(parent,title,type,value,change) {
  const el=document.createElement('input');el.type=type;
  if(type==='number'){el.min='0';el.step='any';el.inputMode='decimal';}
  if(type==='time')el.step='1';
  el.value=value;el.oninput=()=>change(el.value);return field(parent,title,el);
}
export function openScanner(api) {
  const bank=api.bank;
  const title=bank?'Расходы со скриншота':'Сканирование чека';
  const dialog=document.createElement('dialog');dialog.className='receipt-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<header><strong></strong><button type="button" class="btn secondary" aria-label="Закрыть">×</button></header><section></section><p role="status" class="foot"></p><footer></footer>';
  const main=dialog.querySelector('section'), footer=dialog.querySelector('footer'), status=dialog.querySelector('[role=status]');
  dialog.querySelector('strong').textContent=title;
  let generation=0,stream,worker,timer,saving=false;
  const valid=id=>dialog.open && generation===id;
  function stop(){
    generation++;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;
    if(worker){worker.terminate();worker=null;}
  }
  function close(){if(!saving)dialog.close();}
  function reset(){
    stop();dialog.onpaste=null;main.replaceChildren();footer.replaceChildren();status.textContent='';return generation;
  }
  function fallback(msg){
    reset();status.textContent=msg;footer.append(button('Попробовать ещё раз',choose),button('Ввести вручную',close));
  }
  function choose(){
    const id=reset();
    if(!bank)main.append(button('Сканировать QR-код камерой',camera));
    else status.textContent='Выбери скриншот истории операций или карточки покупки. Распознавание выполняется на устройстве.';
    const sources=bank?[['Выбрать скриншот',false]]:[['Сфотографировать чек',true],['Загрузить из галереи',false]];
    for(const [title,capture] of sources){
      const file=document.createElement('input');file.type='file';file.accept='image/*';file.hidden=true;
      if(capture)file.setAttribute('capture','environment');
      file.onchange=()=>{if(file.files[0])photo(file.files[0]);};
      main.append(file,button(title,()=>file.click()));
    }
    if(bank){
      const target=document.createElement('div');
      target.className='receipt-paste-target';
      target.contentEditable='true';
      target.setAttribute('role','textbox');
      target.setAttribute('aria-label','Поле для вставки скриншота');
      target.dataset.placeholder='Удерживай это поле и нажми «Вставить»';
      target.hidden=true;
      target.onbeforeinput=event=>event.preventDefault();
      function showPasteTarget(message){
        status.textContent=message;
        target.hidden=false;target.focus();
      }
      const pasteButton=button('Вставить скриншот',async()=>{
        pasteButton.disabled=true;
        try{
          const items=await navigator.clipboard.read();
          if(!valid(id))return;
          for(const item of items){
            const type=item.types.find(type=>type.startsWith('image/'));
            if(!type)continue;
            const image=await item.getType(type);
            if(valid(id))photo(image);
            return;
          }
          showPasteTarget('Скопируй скриншот и вставь его в поле.');
        }catch{
          if(valid(id))showPasteTarget('Вставь скриншот через меню поля или Ctrl+V / ⌘V.');
        }finally{pasteButton.disabled=false;}
      });
      main.append(pasteButton,target);
      dialog.onpaste=event=>{
        if(!valid(id))return;
        event.preventDefault();
        const clipboard=event.clipboardData;
        const image=Array.from(clipboard?.files||[]).find(file=>file.type.startsWith('image/'))
          ||Array.from(clipboard?.items||[]).find(item=>item.kind==='file'&&item.type.startsWith('image/'))?.getAsFile();
        if(image)photo(image);
        else showPasteTarget('В буфере обмена не найден скриншот. Скопируй изображение и попробуй ещё раз.');
      };
    }
    footer.append(button('Ввести вручную',close));
  }
  async function camera(){
    const id=reset();status.textContent='Наведи камеру на QR-код чека.';
    const video=document.createElement('video');video.playsInline=true;video.muted=true;main.append(video);
    footer.append(button('Назад',choose));
    try {
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(!valid(id)){media.getTracks().forEach(t=>t.stop());return;}
      stream=media;video.srcObject=media;await video.play();await library('jsQR.js');
      function scan(){
        if(!valid(id))return;
        if(video.videoWidth && video.readyState>=2){
          const result=decode(frame(video,video.videoWidth,video.videoHeight,1000));
          if(result){review(result);return;}
        }
        timer=setTimeout(scan,220);
      }
      scan();
    } catch {if(valid(id))fallback('Камера недоступна. Разреши доступ к камере или выбери фотографию.');}
  }
  async function photo(file){
    const id=reset();status.textContent='Подготовка фотографии…';footer.append(button('Отменить',choose));
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(!valid(id))return;
      const canvas=frame(img,img.naturalWidth,img.naturalHeight,bank?3600:2400,bank?1440:0);
      let qr;
      if(!bank){
        await library('jsQR.js');if(!valid(id))return;
        qr=decode(frame(canvas,canvas.width,canvas.height,1250));
      }
      if(qr?.blocked){review(qr);return;}
      status.textContent='Загрузка распознавания…';
      let draft;
      try{
        await library('tesseract.min.js');if(!valid(id))return;
        let failInit;
        const initError=new Promise((_,reject)=>{failInit=reject;});
        const start=window.Tesseract.createWorker(bank?['eng','rus']:'rus',1,{
          workerPath:vendor('worker.min.js'),workerBlobURL:false,corePath:vendor('tesseract-core-lstm.js'),
          langPath:vendor(''),logger:m=>{if(valid(id)&&m.status==='recognizing text')status.textContent='Распознавание · '+Math.round(m.progress*100)+'%';},
          errorHandler:error=>failInit(Error(String(error)))
        });
        const engine=await Promise.race([start,initError]);
        if(!valid(id)){await engine.terminate();return;}
        worker=engine;
        if(bank){
          const {data}=await engine.recognize(canvas,{}, {text:true,blocks:true});
          draft=parseBankText(data.text,bank.today,bank.defaultDay,data.blocks);
        }else draft=parseText((await engine.recognize(canvas)).data.text);
      } catch(error){if(!qr)throw error;draft={...qr};}
      if(!valid(id))return;
      if(bank && !draft.length){fallback('Не удалось найти расходы. Выбери скриншот, где видны названия операций и суммы в рублях.');return;}
      if(!bank){
        if(qr)draft={...draft,...qr,items:draft.items,shop:draft.shop,blocked:qr.blocked||draft.blocked};
        if(!draft.total && !draft.items.length && !draft.day){fallback('Не удалось прочитать чек. Сними его целиком при хорошем освещении.');return;}
      }
      const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      const digest=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
      if(!valid(id))return;
      if(bank)reviewBank(draft,'bank/'+digest,canvas);
      else {
        draft.imageKey='image/'+digest;
        review(draft);
      }
    } catch{if(valid(id))fallback('Не удалось прочитать фото. Попробуй более чёткий снимок или введи расход вручную.');}
    finally{URL.revokeObjectURL(url);}
  }
  function reviewBank(rows,imageKey,screenshot){
    reset();
    const choices=api.choices();
    const hint=document.createElement('p');hint.className='foot';
    hint.textContent='Проверь даты, суммы и категории. Удали строки, которые не нужно записывать.';
    const preview=document.createElement('details'), previewTitle=document.createElement('summary');
    previewTitle.textContent='Скриншот для сверки';
    screenshot.style.cssText='display:block;width:100%;height:auto;margin-top:8px';
    screenshot.setAttribute('role','img');
    screenshot.setAttribute('aria-label','Загруженный скриншот');
    preview.append(previewTitle,screenshot);
    const list=document.createElement('div'), confirmations=new Map();main.append(hint,preview,list);
    const saveButton=button('Сохранить расходы',async()=>{
      if(saving)return;
      if(!rows.length){status.textContent='Добавь хотя бы один расход.';return;}
      const invalid=summary().find(problem=>problem.message);
      if(invalid){
        invalid.control.focus({preventScroll:true});
        invalid.control.scrollIntoView({block:'center'});
        return;
      }
      saving=true;saveButton.disabled=true;main.inert=true;
      try{
        await bank.commit(rows.map(row=>({...row})),imageKey);
        saving=false;dialog.close();api.done();
      }catch(e){saving=false;main.inert=false;summary();saveError.textContent=e.message;}
    });
    const saveError=document.createElement('p');saveError.className='foot';saveError.setAttribute('role','alert');
    saveButton.className='btn full';footer.append(saveButton,saveError);
    function summary(){
      const problems=[];saveError.textContent='';
      for(const row of rows){
        const {box,check,description,dateField,amountField,amountCheck,reviewAmount,select,error,remove}=confirmations.get(row);
        error.textContent='';
        for(const control of [dateField,amountField,amountCheck,select,check,remove]){if(control){control.removeAttribute('aria-invalid');control.removeAttribute('aria-describedby');}}
        if(reviewAmount)reviewAmount.hidden=!row.needsAmountCheck;
        const match=bank.findMatch(row,imageKey);
        box.hidden=!match;
        check.closest('label').hidden=!!match?.sameScan;
        check.checked=!!match && row.confirmedMatch===match.id;
        if(match){
          description.textContent='Уже есть расход: '+[match.note||match.type,match.date,money(Math.round(Number(match.amount)*100))].join(' · ');
        }
        if(!validDate(row.date))problems.push({error,control:dateField,message:'Укажи дату расхода.'});
        if(!(row.amount>0))problems.push({error,control:amountField,message:'Введи сумму больше нуля.'});
        if(row.needsAmountCheck&&row.ocrAmount)problems.push({error,control:amountField,message:'Выбери сумму со скриншота или введи её вручную.'});
        else if(row.needsAmountCheck)problems.push({error,control:amountCheck,message:'Сверь сумму со скриншотом и поставь галочку.'});
        if(!choices.some(c=>c.key===row.choice))problems.push({error,control:select,message:'Выбери конверт и вид расхода.'});
        if(match?.sameScan)problems.push({error,control:remove,message:'Эта строка скриншота уже сохранена. Убери её из списка.'});
        else if(match&&!check.checked)problems.push({error,control:check,message:'Отметь «Это другая покупка» или убери совпавший расход.'});
      }
      for(const problem of problems){problem.error.textContent=[problem.error.textContent,problem.message].filter(Boolean).join(' ');if(problem.control){problem.control.setAttribute('aria-invalid','true');problem.control.setAttribute('aria-describedby',problem.error.id);}}
      saveButton.disabled=saving;
      status.textContent=rows.length?'Операций: '+rows.length+' · '+money(rows.reduce((sum,row)=>sum+(row.amount||0),0))+(problems.length?' · Для сохранения: '+[...new Set(problems.map(p=>p.message))].join(' '):' · Всё готово к сохранению'):'Нет расходов для сохранения.';
      return problems;
    }
    let errorNumber=0;
    function showRow(row){
      row.choice=(row.note && (bank.suggest(row.note)||api.suggest(row.note)))||api.initialChoice;
      const item=document.createElement('fieldset'), grid=document.createElement('div');
      grid.className='two';
      input(item,'Описание','text',row.note,value=>{row.note=value.trim();summary();});
      item.append(grid);
      const dateField=input(grid,'Дата','date',row.date,value=>{row.date=value;row.confirmedMatch=null;summary();});
      let amountCheck,reviewAmount;
      const originalAmount=row.amount, uncertain=row.needsAmountCheck;
      const amountField=input(grid,'Сумма, ₽','number',row.ocrAmount?'':price(row.amount),value=>{
        row.amount=cents(value);row.confirmedMatch=null;
        if(uncertain)row.needsAmountCheck=row.ocrAmount?!(row.amount>0):row.amount===originalAmount&&!amountCheck.checked;
        summary();
      });
      if(row.needsAmountCheck){
        reviewAmount=document.createElement('div');
        const label=document.createElement('label');
        amountCheck=document.createElement('input');
        amountCheck.type='checkbox';amountCheck.style.width='auto';
        amountCheck.onchange=()=>{row.needsAmountCheck=!amountCheck.checked;summary();if(!row.needsAmountCheck)amountField.focus();};
        for(const candidate of [row.suggestedAmount,row.ocrAmount].filter(Boolean)){
          reviewAmount.append(button('Указать '+money(candidate),()=>{
            amountField.value=price(candidate);
            amountField.oninput();
            amountField.focus();
          }));
        }
        label.append(amountCheck,' Сверил сумму со скриншотом');
        if(!row.ocrAmount)reviewAmount.append(label);
        item.append(reviewAmount);
      }
      const select=document.createElement('select');select.add(new Option('Выбери категорию',''));
      for(const choice of choices)select.add(new Option(choice.label,choice.key));
      select.value=row.choice;select.onchange=()=>{row.choice=select.value;summary();};
      field(item,'Конверт и вид расхода',select);
      const box=document.createElement('div'), description=document.createElement('p');
      description.className='foot';
      const label=document.createElement('label'), check=document.createElement('input');
      check.type='checkbox';check.style.width='auto';
      check.onchange=()=>{
        row.confirmedMatch=check.checked?bank.findMatch(row,imageKey)?.id:null;
        summary();
      };
      label.append(check,' Это другая покупка');
      box.append(description,label);item.append(box);
      const error=document.createElement('div');error.setAttribute('role','alert');error.className='foot';
      error.id='bank-row-error-'+(++errorNumber);
      const remove=button('Убрать расход',()=>{rows.splice(rows.indexOf(row),1);confirmations.delete(row);item.remove();summary();});
      confirmations.set(row,{box,check,description,dateField,amountField,amountCheck,reviewAmount,select,error,remove});
      item.append(error,remove);
      list.append(item);
      return item;
    }
    for(const [sourceIndex,row] of rows.entries()){
      row.sourceIndex=sourceIndex;
      showRow(row);
    }
    main.append(button('Добавить пропущенный расход',()=>{
      const row={date:rows.at(-1)?.date||bank.defaultDay,amount:0,note:''};
      rows.push(row);
      const item=showRow(row);
      summary();
      item.querySelector('input').focus();
    }));
    summary();
  }
  function review(d){
    reset();
    if(d.blocked){fallback('Распознан возврат или другой тип расчёта. Такой чек нельзя сохранить как покупку.');return;}
    d.originalKeys=receiptKeys(d);
    const choices=api.choices(), allowed=choices.map(c=>c.key);
    let single=!d.items.length,choice=api.initialChoice;
    for(const i of d.items)i.choice=api.suggest(i.name)||'';
    const categorySelect=(parent,label,initial,change)=>{
      const select=document.createElement('select');select.add(new Option('Выбери категорию',''));
      for(const c of choices)select.add(new Option(c.label,c.key));
      select.value=initial||'';select.onchange=()=>change(select.value);return field(parent,label,select);
    };
    input(main,'Итог чека, ₽','number',price(d.total)||'',v=>{d.total=cents(v);summary();}).className='receipt-total';
    input(main,'Магазин','text',d.shop,v=>d.shop=v.trim()).placeholder='Введи название';
    const dates=document.createElement('div');dates.className='two';main.append(dates);
    input(dates,'Дата','date',d.day,v=>{d.day=v;summary();});
    input(dates,'Время','time',d.time,v=>d.time=v);
    const list=document.createElement('details'), title=document.createElement('summary'), rows=document.createElement('div');
    list.append(title,rows);
    const assign=document.createElement('div');main.append(assign,list);
    function drawModes(){
      assign.replaceChildren();
      if(d.items.length){
        const mode=document.createElement('select');mode.add(new Option('По категориям товаров','split'));mode.add(new Option('Весь чек одной операцией','single'));
        mode.value=single?'single':'split';field(assign,'Распределение',mode);mode.onchange=()=>{single=mode.value==='single';drawModes();drawRows();summary();};
      }else single=true;
      if(single)categorySelect(assign,'Конверт и вид расхода',choice,v=>{choice=v;summary();});
    }
    function drawRows(){
      title.textContent='Товары · '+d.items.length;rows.replaceChildren();
      for(const i of d.items){
        const row=document.createElement('fieldset'), grid=document.createElement('div');grid.className='two';
        input(row,'Товар','text',i.name,v=>{i.name=v;summary();});row.append(grid);
        input(grid,'Количество','number',i.qty,v=>{i.qty=Number(v);i.gross=Math.round(i.qty*i.unit);gross.value=price(i.gross);summary();});
        input(grid,'Цена за ед., ₽','number',price(i.unit),v=>{i.unit=cents(v);i.gross=Math.round(i.qty*i.unit);gross.value=price(i.gross);summary();});
        const gross=input(grid,'До скидки, ₽','number',price(i.gross),v=>{i.gross=cents(v);summary();});
        input(grid,'Скидка, ₽','number',price(i.discount),v=>{i.discount=cents(v||0);summary();});
        if(!single)categorySelect(row,'Категория товара',i.choice,v=>{i.choice=v;summary();});
        row.append(button('Удалить товар',()=>{d.items.splice(d.items.indexOf(i),1);drawModes();drawRows();summary();}));rows.append(row);
      }
      rows.append(button('Добавить товар',()=>{d.items.push({name:'',qty:1,unit:0,gross:0,discount:0,choice:''});drawModes();drawRows();summary();}));
    }
    const fiscal=document.createElement('details');fiscal.innerHTML='<summary>Фискальные реквизиты</summary>';main.append(fiscal);
    for(const [key,label] of [['fn','ФН'],['fd','ФД'],['fp','ФП']])input(fiscal,label,'text',d[key]||'',v=>{d[key]=v.trim();summary();}).inputMode='numeric';
    const totals=document.createElement('p');totals.className='foot';main.append(totals);
    const saveButton=button('Сохранить расход',async()=>{
      if(saving)return;
      saving=true;saveButton.disabled=true;
      try{
        const groups=groupItems(d,single,choice,allowed);
        await api.commit(d,groups,single);
        saving=false;dialog.close();api.done();
      }catch(e){status.textContent=e.message;}finally{saving=false;saveButton.disabled=false;}
    });saveButton.className='btn full';footer.append(saveButton);
    function summary(){
      let problem='';
      try{
        const groups=groupItems(d,single,choice,allowed);
        totals.textContent=groups.map(([k,n])=>choices.find(c=>c.key===k).label+' · '+money(n)).join(' • ');
        if((d.fn||d.fd||d.fp) && !fiscalKey(d))throw Error('Проверь ФН, ФД и ФП или очисти неполные реквизиты.');
      }catch(e){problem=e.message;totals.textContent=d.items.length?'По товарам · '+money(d.items.reduce((s,i)=>s+(i.gross||0)-(i.discount||0),0)):'';}
      status.textContent=problem;saveButton.disabled=!!problem;
      api.prefill(d,single?choice:'');
    }
    drawModes();drawRows();summary();
    if(!single && d.items.some(i=>!i.choice))list.open=true;
  }
  document.body.append(dialog);dialog.querySelector('header button').onclick=close;
  dialog.oncancel=e=>{if(saving)e.preventDefault();};
  const hide=()=>{if(!saving)dialog.close();};
  window.addEventListener('pagehide',hide);
  dialog.onclose=()=>{stop();window.removeEventListener('pagehide',hide);dialog.remove();api.restore();};
  choose();dialog.showModal();
}
