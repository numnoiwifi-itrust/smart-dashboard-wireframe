const CACHE='dashx-shell-457',PREFIX='dashx-shell-';
const SHELL=new URL('./index.html',self.location).href;
const VEHICLE_DATA=new URL('./vehicle-cloud/vehicle-data.js?rev=437',self.location).href;
const TOLL_ADAPTER=new URL('./smart-toll-adapter.js',self.location).href;
const TOLL_LOGOS=['easy-pass.svg','m-pass.png','m-flow.svg'].map(name=>new URL('./assets/toll/'+name,self.location).href);
const SHOWROOM_ART=['crystal-showroom-day.jpg','crystal-showroom-night.jpg','luxury-gold-showroom.jpg','sport-studio-dark.jpg','sport-studio-light.jpg','sport-performance-dark.svg','sport-performance-light.svg']
 .map(name=>new URL('./assets/themes/'+name,self.location).href);
const CONTRAST_ASSETS=['adaptive-contrast.css','adaptive-contrast.js'].map(file=>new URL('./'+file,self.location).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const shell=await fetch(SHELL,{cache:'reload'});
 if(!shell.ok)throw Error('shell unavailable');
 const markup=await shell.clone().text();
 if(!markup.includes('DX365_REV=457')||!markup.includes('vehicle-data.js?rev=437'))throw Error('version mismatch');
 const vehicleData=await fetch(VEHICLE_DATA,{cache:'reload'});
 if(!vehicleData.ok)throw Error('vehicle data module');
 const cache=await caches.open(CACHE);
 await Promise.all([cache.put(SHELL,shell),cache.put(VEHICLE_DATA,vehicleData),cache.addAll([TOLL_ADAPTER,...TOLL_LOGOS,...SHOWROOM_ART,...CONTRAST_ASSETS])]);
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith(PREFIX)&&k!==CACHE)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('message',e=>{if(e.data?.type==='DX_ACTIVATE')self.skipWaiting()});
self.addEventListener('fetch',e=>{
 const r=e.request,u=new URL(r.url),scope=new URL(self.registration.scope);
 if(r.method!=='GET')return;
 if(r.url===VEHICLE_DATA||r.url===TOLL_ADAPTER||TOLL_LOGOS.includes(r.url)||SHOWROOM_ART.includes(r.url)||CONTRAST_ASSETS.includes(r.url)){
  e.respondWith(caches.match(r,{cacheName:CACHE}).then(cached=>cached||fetch(r)));
  return;
 }
 if(r.mode!=='navigate'||u.origin!==scope.origin||!(u.pathname===scope.pathname||u.pathname===scope.pathname+'index.html'))return;
 e.respondWith((async()=>{try{const net=await fetch(r,{cache:'no-store'});if(net.ok)return net;if(net.status<500)return net;throw Error('server')}catch(err){return await caches.match(SHELL,{cacheName:CACHE})||Response.error()}})());
});
