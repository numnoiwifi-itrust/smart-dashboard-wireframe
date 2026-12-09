import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const root=resolve(import.meta.dirname,'..');
const profile=await mkdtemp(join(tmpdir(),'dashx-rev440-'));
const browser=process.env.DASHX_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const server=createServer(async (req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const file=resolve(root,'.'+(path==='/'?'/index.html':path));
 if(!file.startsWith(root))return res.writeHead(403).end();
 try{
  const mime={html:'text/html; charset=utf-8',js:'application/javascript',json:'application/json',webp:'image/webp',png:'image/png',svg:'image/svg+xml'};
  const data=await readFile(file);
  res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]||'application/octet-stream'}).end(data);
 }catch{res.writeHead(404).end();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const chrome=spawn(browser,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true});
let socket;
try{
 let port;
 for(let retry=0;retry<100&&!port;retry++){
  try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]}catch{await new Promise(r=>setTimeout(r,100))}
 }
 assert.ok(port,'Chrome debugging port');
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
 await once(socket,'open');
 let id=0;
 const pending=new Map(),errors=[];
 socket.addEventListener('message',e=>{
  const message=JSON.parse(e.data);
  if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
  const request=pending.get(message.id);
  if(!request)return;
  pending.delete(message.id);
  if(message.error)request.reject(Error(message.error.message));else request.resolve(message.result);
 });
 function call(method,params={}){
  return new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 }
 async function query(expression){
  const response=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(response.exceptionDetails)throw Error(response.exceptionDetails.exception?.description||expression);
  return response.result.value;
 }
 async function ready(){
  for(let i=0;i<120;i++){
   if(await query("document.readyState==='complete'&&typeof dx440CheckThresholds!=='undefined'&&!!document.querySelector('.home7')").catch(()=>false))return;
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Dashboard did not load: '+errors.join('\n'));
 }
 const viewport=(width,height,mobile=false)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
 const check=async (name,expression)=>{assert.equal(await query("eval("+JSON.stringify(expression)+")"),true,name);console.log('PASS '+name);};

 async function screenshot(name){
  if(!process.env.DASHX_SCREENSHOTS)return;
  await mkdir(process.env.DASHX_SCREENSHOTS,{recursive:true});
  await query("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const clip=await query("(()=>{const b=document.querySelector('#demoBezel').getBoundingClientRect();return {x:Math.max(0,b.x),y:Math.max(0,b.y),width:b.width,height:b.height,scale:1}})()");
  const {data}=await call('Page.captureScreenshot',{format:'png',clip});
  await writeFile(join(process.env.DASHX_SCREENSHOTS,name),Buffer.from(data,'base64'));
 }
 await call('Runtime.enable');
 await call('Network.enable');
 await call('Network.setBlockedURLs',{urls:['https://*','http://localhost/*']});
 await viewport(1920,976);
 await call('Page.navigate',{url:origin});
 await ready();
 await check('Rev.442/mock mode', "DX365_REV===442&&!dx365Live&&mode==='car'");
 await check('Old saved Rev.439 panel count has no effect', "dx438Write('dashx-home-panel-count-v1',1); render(); !document.querySelector('.dx439-layout-control,[data-panels]')&&!!document.querySelector('#splitHome,#adaptiveHome')");
 await check('Home TPMS and units preserved', "document.querySelectorAll('.hero-tpms .dx389-tpms-reading').length===4&&[...document.querySelectorAll('.hero-tpms .dx389-tpms-position')].every(e=>getComputedStyle(e).display==='none')");
 await check('Black photo source is unchanged and inversion is neutralized', "setDashboardSkin('Minimal');demo.color='Black';setDashboardTheme('Light');render();const light=document.querySelector('.dx385-ht-photo');const source=light.currentSrc||light.getAttribute('src');setDashboardTheme('Dark');const dark=document.querySelector('.dx385-ht-photo');source.endsWith('/ht-black.png')&&(dark.currentSrc||dark.getAttribute('src')).endsWith('/ht-black.png')&&getComputedStyle(document.querySelector('#demoFrame')).filter.includes('invert(1)')&&getComputedStyle(dark).filter.includes('invert(1)')");
 await query('markNoticesRead()');
 await screenshot('after-home-dark.png');
 await check('All model/color combinations retain theme-independent art', "const original={brand:demo.brand,vehicle:demo.vehicle,color:demo.color};let count=0;for(const [brand,models] of Object.entries(vehicleCatalog))for(const vehicle of models)for(const color of vehicleColors(brand,vehicle)){Object.assign(demo,{brand,vehicle,color,theme:'Light'});const light=vehicleHomeButton();demo.theme='Dark';if(vehicleHomeButton()!==light)throw Error(brand+' '+vehicle+' '+color);count++}Object.assign(demo,original);render();count>100");
 await check('All eight themes preserve asset filters and SOC readability', "const frame=document.querySelector('#demoFrame');const ok=dashboardSkins.every(skin=>{setDashboardSkin(skin);return ['Light','Dark','Auto'].every(theme=>{setDashboardTheme(theme);const image=document.querySelector('.dx385-ht-photo'),arc=document.querySelector('[data-drive-soc-arc]'),label=document.querySelector('[data-drive-soc-text]');const filter=getComputedStyle(frame).filter.includes('invert(1)');return !!image&&getComputedStyle(image).filter.includes('invert(1)')===filter&&getComputedStyle(arc).stroke!=='none'&&getComputedStyle(label).fill!=='none'})});ok");
 await check('SOC uses unchanged palette, one decimal and a 60 percent unit', "setDashboardSkin('Luxury');setDashboardTheme('Dark');const item=document.querySelector('[data-drive-soc-arc]');const colors=[7,20,40,68,90].map(p=>{dx419SocPaint(item,p);return getComputedStyle(item).stroke});const label=document.querySelector('[data-drive-soc-text]');const n=label.firstElementChild,u=label.lastElementChild;new Set(colors).size===5&&/^[0-9]+[.][0-9]$/.test(n.textContent)&&Math.abs(parseFloat(getComputedStyle(u).fontSize)/parseFloat(getComputedStyle(n).fontSize)-.6)<.01");
 await check('Crystal Glass replaces only the Luxury label', "setDashboardSkin('Luxury'); dashboardPresets.Luxury.label.includes('Crystal Glass')&&dashboardPresets['Liquid Glass'].label==='Ice Blue'&&dashboardPresets['Luxury Gold'].label==='Luxury Gold'");
 await check('Crystal Glass light', "setDashboardTheme('Light'); document.querySelector('#demoFrame').dataset.appearance==='light'&&getComputedStyle(document.querySelector('.dx439-showroom')).backgroundImage.includes('radial-gradient')");
 await query('markNoticesRead()');

 await check('Crystal Glass dark text and press sound pattern', "setDashboardTheme('Dark'); document.querySelector('#demoFrame').dataset.appearance==='dark'&&getComputedStyle(document.querySelector('.mono-card .mono-label')).color==='rgb(255, 255, 255)'&&getComputedStyle(document.querySelector('#demoFrame')).filter==='none'&&dashSoundPattern('tap',dashSounds.style).length===2");

 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
 await check('Auto resolves light', "setDashboardTheme('Auto'); effectiveDashboardTheme()==='Light'");
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
 await query('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 await check('Auto resolves dark', "effectiveDashboardTheme()==='Dark'&&document.querySelector('#demoFrame').dataset.appearance==='dark'");
 await check('Original ratios and templates render', "const layouts=Object.keys(splitPresets), templates=homeTemplates.map(entry=>entry.id); for(const ratio of layouts){layoutSet(ratio); if(!document.querySelector('#splitHome,#adaptiveHome')) throw Error(ratio)}; for(const name of templates){pendingTemplate=name;applyTemplate();if(!document.querySelector('.home7'))throw Error(name)}; layouts.length>1&&templates.length>1");
 await check('Original drag changes adjacent widths', "const p=splitResize([30,40,30],0,6); p.join(':')==='36:34:30'");
 const divider=await query("(()=>{pendingTemplate=homeTemplates[0].id;applyTemplate();dx340SetAuto(false);layoutSet('30:40:30');const el=document.querySelector('#splitHome .split-handle');const {x,y,width,height}=el.getBoundingClientRect();return {x:x+width/2,y:y+height/2,parts:splitParts.join(':')}})()");
 const {x,y}=divider;
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x,y});
 await new Promise(resolve=>setTimeout(resolve,400));
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:x+45,y});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:x+45,y});
 await check('Original divider drag changes layout', "splitParts.join(':')!=="+JSON.stringify(divider.parts));
 await check('Full-screen control available', "typeof toggleCarFullscreen==='function'&&[...document.querySelectorAll('[onclick]')].some(e=>e.getAttribute('onclick').includes('toggleCarFullscreen'))");
 await check('Fullscreen enters and exits at desktop size', "toggleCarFullscreen().then(async()=>{const active=carFullscreenActive();await toggleCarFullscreen();return active&&!carFullscreenActive()})");
 await check('Home popup smoke: vehicle, today, card chooser and notifications', "goMain('Home');openVehicleInfoDialog();const vehicle=!!document.querySelector('.ui-popup-inner');closeAllUiPopups();openTodayPopup();const trip=!document.querySelector('#todayPopup').hidden;closeAllUiPopups();dx438Choose('ODO');const picker=!!document.querySelector('#dialogtext select');closeDialog();go('Notifications');const bell=!!document.querySelector('.route-snapshot');closeRoutePopup();vehicle&&trip&&picker&&bell");
 await check('General no longer contains duplicate and the sidebar opens inline', "goMain('Settings','ทั่วไป');const clean=!generalSettingsPage().includes('Notification Settings')&&!document.querySelector('[data-notice-category]');const side=[...document.querySelectorAll('#side button')].find(b=>b.getAttribute('onclick')?.includes('ตั้งค่าแจ้งเตือน'));side.click();clean&&!routeReturn&&!document.querySelector('.route-snapshot')&&document.querySelectorAll('#content .dx441-notice-card').length===14");
 await screenshot('after-notification-navigation.png');
 await check('All 14 categories use editable card and switch', "goMain('Settings','ตั้งค่าแจ้งเตือน'); const rows=[...document.querySelectorAll('[data-notice-category]')]; rows.length===14&&rows.every(e=>e.querySelector('input[type=number]')&&e.querySelector('[role=switch]')&&getComputedStyle(e.querySelector('.dx441-notice-name')).fontSize==='18px'&&e.querySelector('button').getAttribute('aria-expanded')==='false')");
 await check('Crystal CSS parsed and all notification rows reachable', "const style=document.querySelector('#dx440-crystal-glass');const content=document.querySelector('#content');const last=document.querySelector('[data-notice-category=tollDue]');const previous=content.scrollTop;last.scrollIntoView({block:'nearest'});const scrollable=content.scrollTop>previous;content.scrollTop=previous;style.sheet.cssRules.length>=20&&scrollable");
 await check('Notification expansion is inline and all 14 cards toggle', "const rows=[...document.querySelectorAll('.dx441-notice-header')]; const valid=rows.every(button=>{button.click();const show=button.getAttribute('aria-expanded')==='true'&&!button.nextElementSibling.inert;button.click();return show&&button.nextElementSibling.inert}); rows[0].click(); valid&&document.querySelector('[data-notice-category=lowTire] .dx441-notice-body').inert===false");
 await query("new Promise(resolve=>setTimeout(resolve,250))");
 await check('Autosave and 18.5 psi trigger with popup, history and dedup', "const row=document.querySelector('[data-notice-category=lowTire]'); const input=row.querySelector('input[type=number]'),toggle=row.querySelector('[role=switch]'); input.value='20'; input.dispatchEvent(new Event('change',{bubbles:true})); toggle.checked=true;toggle.dispatchEvent(new Event('change',{bubbles:true}));const sample={tires:[18.5,null,null,null],aux:null,soc:null,hvTemp:null,charging:false}; dx440CheckThresholds(sample);dx440CheckThresholds(sample);updateNoticeDisplay();row.querySelector('.dx441-notice-header').getAttribute('aria-expanded')==='true'&&row.querySelector('.dx441-notice-value').textContent==='20 psi'&&dx439Pref('lowTire').value===20&&noticeHistory.filter(n=>n.category==='lowTire'&&n.body.includes('18.5')).length===1&&!document.querySelector('#autoNotice').hidden");
 await check('Invalid input preserves saved threshold', "const el=document.querySelector('[data-notice-category=lowTire] input[type=number]'); el.value='150'; el.dispatchEvent(new Event('change',{bubbles:true})); dx439Pref('lowTire').value===20&&el.value==='20'");
 await call('Page.reload');
 await ready();
 await check('Threshold value and toggle survive reload', "goMain('Settings','ตั้งค่าแจ้งเตือน'); dx439Pref('lowTire').value===20&&dx439Pref('lowTire').enabled&&noticeHistory.some(n=>n.category==='lowTire')&&document.querySelector('[data-notice-category=lowTire] .dx441-notice-header').getAttribute('aria-expanded')==='false'");
 await check('Live reader rejects stale data and does not fabricate fallback', "const now=Date.now(),readings={updated_ms:now,fetched_ms:now,soc:62,battery_temp_c:58,telemetry:{tire_1_kpa:125,aux_voltage_v:11.8}}; const sample=(reading,status)=>dx440LiveNoticeSample((field,max)=>DashXVehicleData.measured(reading,field,now,max),()=>status,()=>reading); const stale=sample({...readings,updated_ms:now-31000},'Live'),fresh=sample(readings,'Live'),unavailable=sample(readings,'Stale'); unavailable.soc===null&& stale.tires.every(x=>x===null)&&stale.aux===null&&stale.soc===null&&stale.hvTemp===null&&fresh.tires[0]>18&&fresh.aux===11.8&&fresh.hvTemp===58");
 await check('Smart Toll remains mock; Easy Pass and M-Pass thresholds independent', "go('Expense','Smart Toll');const id=dx439TollRows()[0].ledgerId;dx439RecordToll(id);dx439RecordToll(id);!!document.querySelector('.dx439-toll')&&expenseLedgerRows().filter(row=>row.tollId===id).length===1&&Object.hasOwn(dx439Rules,'easy')&&Object.hasOwn(dx439Rules,'mPass')");
 await check('Smart Toll uses three equal stacked providers and two summary sections', "go('Expense','Smart Toll');const cards=[...document.querySelectorAll('.dx442-toll-provider')];const sizes=cards.map(e=>e.getBoundingClientRect());const left=document.querySelector('.dx442-toll-lane').getBoundingClientRect(),right=document.querySelector('.dx442-toll-lane:last-child').getBoundingClientRect();cards.length===3&&sizes.every((r,i)=>Math.abs(r.width-sizes[0].width)<1&&Math.abs(r.height-sizes[0].height)<1&&(i===0||r.y>sizes[i-1].y))&&Math.abs(left.width/(left.width+right.width)-.62)<.03&&!!document.querySelector('[data-toll-analytics]')&&!!document.querySelector('[data-toll-history]')&&!routeReturn&&cards.every(e=>e.querySelector('dl')&&e.querySelectorAll('.dx442-toll-provider-actions button').length===3&&!e.querySelector('dl button'))");
 await check('All official logos decode and mock is labelled once', "Promise.all([...document.querySelectorAll('[data-toll-dashboard] .dx441-toll-logo')].map(e=>e.decode())).then(()=>{const dashboard=document.querySelector('[data-toll-dashboard]');return [...dashboard.querySelectorAll('.dx441-toll-logo')].every(e=>e.naturalWidth>0)&&dashboard.textContent.split('ข้อมูลจำลอง').length===2})");
 await check('Periods, provider and vehicle analytics exclude a mock top-up', "const provider='easy',old=dx441TollState(provider),today=batteryToday();const added={...old,statement:[...old.statement,{kind:'topup',ledgerId:'test-topup',date:today,amount:999}]};dx441TollSave(provider,added);const result=['day','week','month','year','all'].every(key=>{dx442SetTollPeriod(key);return !!document.querySelector('[data-toll-period='+key+'][aria-pressed=true]')&&Number(document.querySelector('[data-toll-total]').dataset.tollTotal)<999&&document.querySelectorAll('meter').length===3});dx441TollSave(provider,old);dx442SetTollPeriod('month');result");
 await check('Toll history shares the existing inbox and read-all stays scoped', "const prior=dx438Read(dx439NoticeKey,{});dx438Write(dx439NoticeKey,{...prior,easy:{enabled:true},mPass:{enabled:true},tollDue:{enabled:true}});enqueueNotice({key:'rev442-toll-1',category:'easy',title:'Easy Pass · เติมเงินสำเร็จ',body:'ยอด 500.00 บาท',level:'info'});enqueueNotice({key:'rev442-toll-2',category:'mPass',title:'M-Pass · มีรายการค่าผ่านทาง',body:'ด่านจำลอง · 30.00 บาท',level:'info'});enqueueNotice({key:'rev442-toll-3',category:'tollDue',title:'M-Flow · สถานะจำลอง',body:'ตรวจสอบรายการล่าสุด',level:'info'});enqueueNotice({key:'rev442-other',category:'soc',title:'Other notice',body:'Different category',level:'info'});dx438Write(dx439NoticeKey,prior);dx442FilterToll(true);const unread=document.querySelectorAll('.dx442-toll-notice').length;dx442ReadToll();const empty=document.querySelectorAll('.dx442-toll-notice').length;dx442FilterToll(false);unread===3&&empty===0&&document.querySelectorAll('.dx442-toll-notice').length===3&&!noticeHistory.find(n=>n.key==='rev442-other').read");
 await query("markNoticesRead();setDashboardSkin('Luxury');setDashboardTheme('Light')");
 await screenshot('after-toll-light.png');
 await query("setDashboardTheme('Dark')");
 await check('Default car preview shows all three providers and history without scrolling', "const content=document.querySelector('#content');const cards=[...document.querySelectorAll('.dx442-toll-card')];cards.every(card=>card.getBoundingClientRect().bottom<=content.getBoundingClientRect().bottom+1)");
 await screenshot('after-toll-dark.png');
 await check('Payment opens a mock-only dialog and alert settings keep inline navigation', "dx442TollPayment('easy');const mock=!!document.querySelector('#dialogtext')&&document.querySelector('#dialogtext').textContent.includes('ตัวอย่าง');closeDialog();const alertButton=document.querySelectorAll('[data-toll-provider=easy] .dx442-toll-provider-actions button')[1];alertButton.click();mock&&page==='Settings'&&sub==='ตั้งค่าแจ้งเตือน'&&!routeReturn&&!!document.querySelector('[data-notice-category=lowTire]')");
 await check('Provider history and account popups are isolated', "const ok=dx439Providers.every(p=>{dx441OpenToll(p.id,'history');const pop=document.querySelector('#dx441TollPopup'); const history=pop.dataset.provider===p.id&&pop.classList.contains('ui-popup-inner')&&pop.querySelectorAll('section').length===2;dx441OpenToll(p.id,'account');const forms=pop.querySelectorAll('form').length===3&&!!pop.querySelector('input[type=file]');hideUiPopup(pop);return history&&forms}); ok");
 await check('Mock account, card, registration, and refresh persist per provider', "dx441OpenToll('easy','account'); const fields=['accounts','cards','vehicles']; for(const key of fields)dx441EditToll('easy',key,null,{value:'Test '+key}); dx441RefreshToll('easy','account'); const state=dx441TollState('easy'); const ok=fields.every(key=>state[key].length===1&&dx441TollState('m-pass')[key].length===0)&&Number.isFinite(state.updatedAt); hideUiPopup(document.querySelector('#dx441TollPopup'));ok");
 await check('Mock CSV import, provider check, expense dedup', "dx441OpenToll('m-pass','account');const text='provider,transaction_id,date,kind,amount\\nm-pass,case-441,2026-12-09,trip,34.50\\nm-pass,case-pay,2026-12-09,topup,100';const file={size:text.length,text:async()=>text}; (async()=>{await dx441ImportToll('m-pass',{files:[file]});await dx441ImportToll('m-pass',{files:[file]});let rejected=false;try{dx441ParseTollStatement('easy',text)}catch{rejected=true}const row=dx441TollPageRows().find(r=>r.ledgerId.endsWith(':case-441'));dx439RecordToll(row.ledgerId,false);dx439RecordToll(row.ledgerId,false);hideUiPopup(document.querySelector('#dx441TollPopup'));return rejected&&dx441TollState('m-pass').statement.length===2&&expenseLedgerRows().filter(r=>r.tollId===row.ledgerId).length===1})()");
 await check('Smart Trip expense calculation reads the same deduplicated ledger', "(()=>{const original=dxOdoRecord;try{dxOdoRecord=()=>({days:{'2026-12-09':{km:10}}});const withToll=dxOdoExpenseStats();const item=expenseLedgerRows().find(r=>r.tollId==='dx441-statement:m-pass:case-441');const previous=expenses;let withoutToll;try{expenses=expenses.filter(r=>r.tollId!==item.tollId);withoutToll=dxOdoExpenseStats()}finally{expenses=previous}return Math.abs(withToll.amount-withoutToll.amount-34.50)<.001}finally{dxOdoRecord=original}})()");
 await check('All 14 category controls persist a custom threshold independently', "goMain('Settings','ตั้งค่าแจ้งเตือน');const before=dx438Read(dx439NoticeKey,{});const outcome=Object.entries(dx439Rules).every(([key,rule])=>{const row=document.querySelector('[data-notice-category='+key+']'),header=row.querySelector('button'),input=row.querySelector('input[type=number]'),toggle=row.querySelector('[role=switch]'),saved=dx439Pref(key);header.click();input.value=String(key==='lowTire'?21:key==='highTire'?46:Math.min(rule[4],saved.value+1));const next=input.valueAsNumber;input.dispatchEvent(new Event('change',{bubbles:true}));toggle.checked=!saved.enabled;toggle.dispatchEvent(new Event('change',{bubbles:true}));return dx439Pref(key).value===next&&dx439Pref(key).enabled===!saved.enabled&&header.getAttribute('aria-expanded')==='true'});dx438Write(dx439NoticeKey,before);outcome");
 await check('All existing themes can render Smart Toll', "goMain('Expense','Smart Toll'); dashboardSkins.every(skin=>{setDashboardSkin(skin);return document.querySelectorAll('.dx441-toll-provider').length===3})");
 await check('Existing HYPTEC HT 16:9 preview retains OEM bar', "setDashboardSkin('Luxury');setDashboardTheme('Dark');goMain('Home');setDemoPreset('ht-real');const b=document.querySelector('#demoBezel').getBoundingClientRect();Math.abs(demoSize.w/demoSize.h-16/9)<.003&&b.width>demoSize.w&&getComputedStyle(document.querySelector('#vehicleOemBar')).display!=='none'");
 await query('markNoticesRead()');
 await check('13-inch 16:10 frame, centring and OEM separation', "setDemoPreset('car13');const b=document.querySelector('#demoBezel').getBoundingClientRect(),f=document.querySelector('#demoFrame').getBoundingClientRect(); Math.abs(f.width/f.height-1.6)<.003&&Math.abs(b.width/f.width-30/28)<.003&&Math.abs(b.height/f.height-19/17.5)<.003&&Math.abs(b.x+b.width/2-f.x-f.width/2)<1&&Math.abs(b.y+b.height/2-f.y-f.height/2)<1&&getComputedStyle(document.querySelector('#vehicleOemBar')).display==='none'");
 await query('markNoticesRead()');
 await call('Page.reload');
 await ready();
 await check('13-inch preset and mock account survive reload', "demoSize.preset==='car13'&&!!document.querySelector('#demoBezel.dx441-car13')&&dx441TollState('easy').accounts.length===1");
 for(const [w,h] of [[1920,1200],[1280,800]]){
  await viewport(w,h);
  await check(w+'×'+h+' full screen uses native viewport with no frame overflow', "toggleCarFullscreen().then(async()=>{const f=document.querySelector('#demoFrame');const shape=f.getBoundingClientRect();const good=carFullscreenActive()&&Math.abs(shape.width-innerWidth)<2&&Math.abs(shape.height-innerHeight)<2&&f.scrollWidth<=f.clientWidth+1;await toggleCarFullscreen();return good})");
 }
 for(const [w,h] of [[1920,1080],[1920,1200],[1280,720],[1280,800]]){
  await viewport(w,h);
  await check(w+'×'+h+' Smart Toll main figures fit the car viewport', "toggleCarFullscreen().then(async()=>{goMain('Expense','Smart Toll');const dashboard=document.querySelector('[data-toll-dashboard]');const content=document.querySelector('#content');const cards=[...dashboard.querySelectorAll('.dx442-toll-card')];const good=dashboard.scrollWidth<=dashboard.clientWidth+1&&cards.every(e=>e.getBoundingClientRect().bottom<=content.getBoundingClientRect().bottom+1);await toggleCarFullscreen();return good})");
 }
 await viewport(390,844,true);
 await check('Phone toll stack has no horizontal overflow', "setMode('mobile');goMain('Expense','Smart Toll');const dash=document.querySelector('[data-toll-dashboard]'),lanes=dash.querySelectorAll('.dx442-toll-lane');const ok=dash.scrollWidth<=dash.clientWidth+1&&lanes[1].getBoundingClientRect().y>=lanes[0].getBoundingClientRect().bottom;setMode('car');ok");
 await viewport(1920,976);
 await check('Charging threshold is adjustable and shows a single alert during charging', "markNoticesRead();dx438Write(dx439NoticeKey,{...dx438Read(dx439NoticeKey,{}),charging:{enabled:true,value:79}});goMain('Home');startAutoCharge('plug');const sample={tires:[],soc:79,aux:null,hvTemp:null,charging:true};dx440CheckThresholds(sample);dx440CheckThresholds(sample);updateNoticeDisplay();const ok=noticeHistory.filter(n=>n.category==='charging').length===1&&!document.querySelector('#autoNotice').hidden;clearInterval(autoChargeTimer);stopChargeClockFrames();autoChargeSession=null;autoChargeSummary=null;demo.chargeRunning=false;render();ok");
 await check('Smart Charging original popup, unplug and expense', "goMain('Home');startAutoCharge('plug');const icon=!!document.querySelector('#topChargeStatus .dx439-battery')&&!document.querySelector('#autoChargeScreen').hidden;autoChargeSession.lastTick-=120000;disconnectAutoCharge();const btn=document.querySelector('#chargeConfirmPopup .charge-review-form button[onclick*=saveCharge]');saveCharge(btn);icon&&!document.querySelector('#topChargeStatus')&&pendingCharges.length===0&&confirmedChargeRows().filter(row=>row.id).length===1");
 for(const [modeName,w,h,touch] of [['car',1280,720,false],['car',1440,900,false],['tablet',1024,768,true],['mobile',390,844,true]]){
  await viewport(w,h,touch);
  await check(modeName+' responsive routes', "setMode('"+modeName+"'); goMain('Home'); const home=!!document.querySelector('.home7'); goMain('Settings','ตั้งค่าแจ้งเตือน'); home&&document.querySelectorAll('.dx441-notice-card').length===14");
  const routes=await query("(()=>{let count=0;for(const [name,subs] of Object.entries(menu[mode]))for(const sub of subs){goMain(name,sub);if(!document.querySelector('#content'))throw Error(name+'/'+sub);count++}return count})()");
  assert.ok(routes>10);
  console.log('PASS '+modeName+' route smoke '+routes+' routes');
 }
 await query('navigator.serviceWorker.ready.then(()=>true)');
 await check('Rev.442 shell and vehicle dependency cached', "caches.open('dashx-shell-442').then(async c=>!!await c.match('./index.html')&&!!await c.match('./vehicle-cloud/vehicle-data.js?rev=437')&&!!await c.match('./assets/toll/easy-pass.svg'))");
 assert.deepEqual(errors,[]);
}finally{
 socket?.close();
 if(server.listening)server.close();
 if(chrome.exitCode===null){chrome.kill();await once(chrome,'exit').catch(()=>{})}
 await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
