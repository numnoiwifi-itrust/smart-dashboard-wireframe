import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const root=resolve(import.meta.dirname,'..');
const profile=await mkdtemp(join(tmpdir(),'dashx-pwa-'));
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
   if(await query("document.readyState==='complete'&&typeof dx439Layout!=='undefined'&&!!document.querySelector('.home7')").catch(()=>false))return;
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('Dashboard did not load: '+errors.join('\n'));
 }
 const viewport=(width,height,mobile=false)=>call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
 const check=async (name,expression)=>{assert.equal(await query("eval("+JSON.stringify(expression)+")"),true,name);console.log('PASS '+name);};
 await call('Runtime.enable');
 await call('Network.enable');
 await call('Network.setBlockedURLs',{urls:['https://*','http://localhost/*']});
 await viewport(1920,976);
 await call('Page.navigate',{url:origin});
 await ready();
 await check('Revision 439 and isolated mock mode',"DX365_REV===439&&!dx365Live&&mode==='car'");
 await check('Home TPMS retains four PSI readings and hides captions',"[...document.querySelectorAll('.hero-tpms .dx389-tpms-reading')].length===4&&[...document.querySelectorAll('.hero-tpms .dx389-tpms-position')].every(e=>getComputedStyle(e).display==='none')&&document.querySelector('.hero-tpms').textContent.toLowerCase().includes('psi')");
 await check('Showroom background applied', "getComputedStyle(document.querySelector('.dx439-showroom')).backgroundImage.includes('radial-gradient')");
 await check('Home collapses to two and one, then restores', "dx439SetLayout(2); const two=document.querySelector('[data-panels=\"2\"]'); dx439SetLayout(1); const one=document.querySelector('[data-panels=\"1\"]'); dx439SetLayout(3); !!two&&!!one&&!!document.querySelector('#splitHome,#adaptiveHome')");
 await check('Smart Toll card available and survives layout change', "dx438Slots.ODO='Smart Toll'; dx439SetLayout(1); document.querySelector('[data-dx438-slot=ODO]')?.textContent.includes('Smart Toll')");
 await call('Page.reload');
 await ready();
 await check('Home layout restored after reload', "dx439Layout===1&&!!document.querySelector('[data-panels=\"1\"]')");
 await check('Showroom persists across light, dark and existing skins', "const frame=document.querySelector('#demoFrame'); const skin=frame.dataset.skin; const pass=['Light','Dark'].every(theme=>{setDashboardTheme(theme);return ['minimal','liquid glass','luxury gold'].every(value=>{frame.dataset.skin=value;return getComputedStyle(document.querySelector('.dx439-showroom')).backgroundImage.includes('radial-gradient')})}); frame.dataset.skin=skin; pass");
 const handle=await query("(()=>{const {x,y,width,height}=document.querySelector('.dx439-layout-control').getBoundingClientRect();return {x:x+width/2,y:y+height/2}})()");
 await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...handle});
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:handle.x+40,y:handle.y});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:handle.x+40,y:handle.y});
 await check('Pointer gesture expands without click cycling', 'dx439Layout===2');

 await check('General Settings links to Notification Center', "goMain('Settings','ทั่วไป'); generalSettingsPage().includes('Notification Settings') && menu.car.Settings.includes('ตั้งค่าแจ้งเตือน')");
 await check('Notification settings route and preferences', "go('Settings','ตั้งค่าแจ้งเตือน'); !!document.querySelector('.dx439-options')&&document.querySelectorAll('.dx439-option').length===12");
 await check('Mock notices deduplicate', "dx438Write(dx439NoticeKey,{tollLow:{enabled:true,value:100},tollDue:{enabled:true,value:7}}); dx439CheckMockNotices(); const n=noticeHistory.filter(row=>row.key.startsWith('dx439-')).length; dx439CheckMockNotices(); n>=2&&noticeHistory.filter(row=>row.key.startsWith('dx439-')).length===n");
 await check('Smart Toll route and accounting dedup', "go('Expense','Smart Toll'); const id=dx439TollRows()[0].ledgerId; dx439RecordToll(id); dx439RecordToll(id); !!document.querySelector('.dx439-toll')&&expenseLedgerRows().filter(row=>row.tollId===id).length===1");
 await check('Charging indicator and existing popup', "goMain('Home'); startAutoCharge('plug'); const b=document.querySelector('#topChargeStatus'); !!b?.querySelector('.dx439-battery')&&!b.textContent.trim()&&!document.querySelector('#autoChargeScreen').hidden");
 await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await check('Charging respects reduced motion', "getComputedStyle(document.querySelector('.dx439-battery'),'::before').animationName==='none'");
 await check('Charging unplug preserves summary flow', "autoChargeSession.lastTick-=120000; disconnectAutoCharge(); !document.querySelector('#topChargeStatus')&&pendingCharges.length===1&&!!document.querySelector('#chargeConfirmPopup .charge-review-form')");
 await check('Confirmed charging expense recorded once', "const btn=document.querySelector('#chargeConfirmPopup .charge-review-form button[onclick*=saveCharge]'); saveCharge(btn); pendingCharges.length===0&&confirmedChargeRows().filter(row=>row.id).length===1&&expenseLedgerRows().filter(row=>row.savedAt&&row.source==='การชาร์จอัตโนมัติ').length===1");
 await viewport(390,844,true);
 await check('Phone Home and Smart Toll routes', "setMode('mobile'); goMain('Home'); const home=!!document.querySelector('.home7')&&!document.querySelector('.dx439-layout-control'); go('Expense','Smart Toll'); home&&!!document.querySelector('.dx439-toll')");
 await check('Mock totals use date periods', "const today='2026-12-09',rows=dx439TollRows(today); dx439TollTotal(rows,'day',today)===110&&dx439TollTotal(rows,'month',today)===135&&dx439TollTotal(rows,'year',today)===190");
 await query('navigator.serviceWorker.ready.then(()=>true)');
 await check('Rev.439 shell and protected data dependency cached', "caches.open('dashx-shell-439').then(async c=>!!await c.match('./index.html')&&!!await c.match('./vehicle-cloud/vehicle-data.js?rev=437'))");
 await new Promise(resolve=>server.close(resolve));
 await call('Page.reload');
 await ready();
 await check('Offline shell opens the same revision', 'DX365_REV===439&&!dx365Live');
 assert.deepEqual(errors,[]);
}finally{
 socket?.close();
 if(server.listening)server.close();
 if(chrome.exitCode===null){chrome.kill();await once(chrome,'exit').catch(()=>{})}
 await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
