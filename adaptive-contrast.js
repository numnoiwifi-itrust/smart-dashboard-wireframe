(() => {
 'use strict';

 const frame = document.getElementById('demoFrame');
 if (!frame) return;

 const ink = [18, 28, 43, 1];
 const paper = [250, 252, 255, 1];
 const clear = [0, 0, 0, 0];
 const colorPattern = /(?:rgba?|color)\([^)]*\)|#[\da-f]{3,8}\b|\btransparent\b/gi;
 const rgbCache = new Map();
 const imageCache = new Map();
 const kinds = {
  ink: '--adaptive-ink', pill: '--adaptive-text-background', placeholder: '--adaptive-placeholder',
  before: '--adaptive-before', after: '--adaptive-after', edge: '--adaptive-border-color',
  'chart-stroke': '--adaptive-chart-line', 'chart-fill': '--adaptive-chart-fill', 'chart-stop': '--adaptive-chart-stop'
 };
 const chartSvg = '.dz285-chart,.bh-line,.bh-gauge svg,.ac-chart svg,.ac-ring,.mono-soc svg,.hero-speed svg,.dx370-route-chart,.dz280-chart';
 const crystalReadouts = '.home7 .vehicle-combined :is(.hero-speed,.vehicle-picker,.mono-soc)';
 const chartShell = '.charge-compare-graph,.expense-chart-widget,.dx442-toll-bars,.bh-bar-list,.ev-compare-bar,.service-progress-track';
 const chartPaint = '.expense-column-fill,.expense-pie,.dx419-tco-pie,.charge-compare-donut,.charge-compare-track>i,.bh-bar-track>span,.dx442-toll-bar>i,.dx442-toll-bar,.ev-compare-bar>i,.service-progress-fill,.service-progress-line,progress';
 const controls = 'button,input,textarea,select,[role="switch"],[role="button"],a[href],summary';
 const pseudoHosts = 'button,a,label,summary,li,[data-state],[data-tooltip],[role="tooltip"]';
 const graphic = '.line-icon,' + chartSvg + ',svg text,svg tspan,' + chartPaint + ',' + chartShell;
 const excluded = '.route-snapshot,.split-handle,[hidden],[disabled],[aria-disabled="true"],[data-adaptive-ignore],.vehicle-outline,.brand-logo,.brand-logo-image,[data-media-brand]';
 const seen = new WeakMap();
 const pending = new Set();
 const timings = {runs:0, maxDuration:0, lastDuration:0, lastElements:0, totalDuration:0};
 let scheduled = 0;
 let full = true;

 const clamp = v => Math.max(0, Math.min(1, v));
 function color(value) {
  if (!value) return null;
  if (rgbCache.has(value)) return rgbCache.get(value);
  let parsed = null;
  if (value === 'transparent') parsed = clear;
  else if (value.startsWith('#')) {
   let h = value.slice(1);
   if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
   if (h.length === 6 || h.length === 8) {
    const channels = h.match(/../g).map(v => parseInt(v,16));
    parsed = [channels[0],channels[1],channels[2],(channels[3] ?? 255)/255];
   }
  } else if (value.startsWith('rgb') || value.startsWith('color(srgb ')) {
   const srgb = value.startsWith('color(srgb ');
   const parts = (srgb ? value.slice(11,-1) : value.slice(value.indexOf('(')+1,-1)).trim().split(/[\s,/]+/);
   if (parts.length === 3 || parts.length === 4) {
    const component = (v,i) => parseFloat(v) * (v.endsWith('%') ? i===3 ? .01 : 2.55 : srgb && i<3 ? 255 : 1);
    const values = parts.map(component);
    if (values.every(Number.isFinite)) parsed = [values[0],values[1],values[2],clamp(values[3] ?? 1)];
   }
  }
  if (rgbCache.size > 1000) rgbCache.clear();
  rgbCache.set(value, parsed);
  return parsed;
 }
 function compose(over, under) {
  return over.slice(0,3).map((channel,i) => channel*over[3]+under[i]*(1-over[3])).concat(1);
 }
 function luma(rgb) {
  const [r,g,b] = rgb.slice(0,3).map(x => {
   const s = clamp(x/255);
   return s <= .04045 ? s/12.92 : ((s+.055)/1.055)**2.4;
  });
  return .2126*r+.7152*g+.0722*b;
 }
 function ratio(a,b) {
  const x=luma(a),y=luma(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
 }
 function paint(rgb) {
  return 'rgb('+rgb.slice(0,3).map(Math.round).join(' ')+')';
 }
 // Work in the skin's existing paint space. These skins already apply this legacy filter.
 function presented(rgb, inverted) {
  if (!inverted) return rgb;
  const [r,g,b]=rgb.map(value=>255-value);
  const y=.213*r+.715*g+.072*b;
  return [r,g,b].map(channel=>clamp((2*y-channel)/255)*255).concat(rgb[3]);
 }
 function bounds(samples) {
  if (samples.length<=2) return samples;
  const ordered=samples.map(p=>[luma(p),p]).sort((a,b)=>a[0]-b[0]);
  return [ordered[0][1],ordered.at(-1)[1]];
 }
 function imageLayers(image) {
  if (!image || image==='none') return [];
  if(imageCache.has(image))return imageCache.get(image);
  let depth=0,start=0;
  const layers=[];
  for(let i=0;i<=image.length;i++){
   const character=image[i];
   if(character==='(')depth++;
   if(character===')')depth--;
   if((character===','&&depth===0)||i===image.length){
    const layer=image.slice(start,i).trim();
    const stops=(layer.match(colorPattern)||[]).map(color);
    layers.push(layer.includes('gradient(')&&!/(?:url|image-set)\(/i.test(layer)&&stops.length&&stops.every(Boolean)?stops:null);
    start=i+1;
   }
  }
  if(imageCache.size>400)imageCache.clear();
  imageCache.set(image,layers);
  return layers;
 }
 function layered(style, base) {
  const fill=color(style.backgroundColor)||clear;
  let samples=base.samples.map(back=>compose(fill,back));
  let unknown=base.unknown&&fill[3]<1;
  for(const stops of [...imageLayers(style.backgroundImage)].reverse()){
   if(!stops){unknown=true;continue;}
   samples=bounds(stops.flatMap(stop=>samples.map(back=>compose(stop,back))));
   unknown=unknown&&stops.some(stop=>stop[3]<1);
  }
  return {samples,unknown};
 }
 function fit(preferred, samples, inverted, minimum) {
  const displaySamples=samples.map(sample=>presented(sample,inverted));
  const luminances=displaySamples.map(luma);
  const low=Math.min(...luminances),high=Math.max(...luminances);
  const score=rgb=>{
   const y=luma(presented(rgb,inverted));
   if (low<y && y<high) return 1;
   return Math.min(...samples.map((background,i)=>{
    const foreground=luma(presented(compose(rgb,background),inverted));
    return (Math.max(foreground,luminances[i])+.05)/(Math.min(foreground,luminances[i])+.05);
   }));
  };
  if (preferred && score(preferred)>=minimum) return {rgb:preferred,ratio:score(preferred),changed:false};
  const ends=[[0,0,0,1],[255,255,255,1]];
  const options=[];
  for (const end of ends) {
   if (score(end)<minimum+.04) continue;
   let lower=0,upper=1;
   const start=preferred||end;
   for(let i=0;i<9;i++){
    const mid=(lower+upper)/2;
    const sample=end.map((value,index)=>start[index]+(value-start[index])*mid);
    if(score(sample)>=minimum+.04)upper=mid;else lower=mid;
   }
   const rgb=end.map((value,index)=>index===3?1:Math.round(start[index]+(value-start[index])*upper));
   if(score(rgb)>=minimum)options.push({rgb,ratio:score(rgb),offset:upper,endpoint:end,changed:true});
   else options.push({rgb:end,ratio:score(end),offset:1,endpoint:end,changed:true});
  }
  return options.sort((a,b)=>a.offset-b.offset || b.ratio-a.ratio)[0]||null;
 }
 function fallbackColor(samples) {
  const average=samples.reduce((sum,p)=>sum+luma(p),0)/samples.length;
  return average<.28?ink:paper;
 }
 function surfaceFallback(preferred, base, inverted, minimum) {
  const background=fallbackColor(base.samples);
  return {...fit(preferred,[background],inverted,minimum),background};
 }
 function plotBackdrop(plot) {
  const first=plot?.querySelector(':scope > rect:first-of-type[fill]');
  return first && Number(first.getAttribute('width'))>100 && Number(first.getAttribute('height'))>40 ? first : null;
 }
 function plan(rootNodes) {
  const styles=new WeakMap(),bases=new WeakMap(),measuredColors=new Map();
  const chartSurfaces=new Map();
  const calculate=(preferred,surface,minimum)=>{
   const key=JSON.stringify([preferred,surface.samples,surface.inverted,minimum]);
   if(!measuredColors.has(key))measuredColors.set(key,fit(preferred,surface.samples,surface.inverted,minimum));
   return measuredColors.get(key);
  };
  const style=node=>{
   if(!styles.has(node))styles.set(node,getComputedStyle(node));
   return styles.get(node);
  };
  const frameStyle=style(frame);
  const value=frameStyle.getPropertyValue('--adaptive-surface').trim();
  const under=[color(value)||paper];
  const base=node=>{
   if (!node||node===frame.parentElement) return {samples:under,unknown:false,inverted:false};
   if(bases.has(node))return bases.get(node);
   const parent=base(node.parentElement);
   const s=style(node);
   const next=layered(s,parent);
   next.inverted=parent.inverted!==/invert\(\s*(?:1|100%)\s*\)/.test(s.filter);
   if (node.matches('.home7 .vehicle-combined') && frame.dataset.skin==='luxury') next.unknown=true;
   if ((node.matches(chartSvg)||node.matches(chartShell)) &&
       (next.unknown||!calculate(null,next,4.5))) {
    const backing=fallbackColor(next.samples);
    chartSurfaces.set(node,backing);
    next.samples=[backing];
    next.unknown=false;
   }
   if (node.ownerSVGElement && !node.matches('svg')) {
    const plot=node.closest(chartSvg);
    const plotBack=plotBackdrop(plot);
    if(plotBack && plotBack!==node) {
     const fill=color(style(plotBack).fill);
     if(fill){next.samples=next.samples.map(back=>compose(fill,back));if(fill[3]===1)next.unknown=false;}
    }
   }
   bases.set(node,next);
   return next;
  };
  const measurements=new Map();
  const withAlpha=(rgb,alpha)=>rgb&&rgb.slice(0,3).concat(rgb[3]*alpha);
  function mark(node,type,preferred,surface,minimum,allowBacking=false,opacity=1){
   const original=withAlpha(preferred,opacity);
   let quality=surface.unknown?null:calculate(original,surface,minimum);
   if(!quality&&allowBacking)quality=surfaceFallback(preferred,surface,surface.inverted,minimum);
   const result={type,minimum,background:quality?.background?[quality.background]:surface.samples,inverted:surface.inverted,original:original??null,paint:quality?.rgb??original,ratio:quality?.ratio??null,change:!!quality?.changed||!!quality?.background,backing:quality?.background??null,offset:quality?.offset,endpoint:quality?.endpoint};
   if(!measurements.has(node))measurements.set(node,[]);
   measurements.get(node).push(result);
  }
  const candidates=new Set(),gradientEnvironment=new WeakMap();
  function measureSvgPaint(node, value, kind, conf, opacity) {
   const solid=color(value);
   if(solid?.[3]>0){mark(node,kind,solid,conf,3,false,opacity);return;}
   const link=value.match(/^url\(["']?(?:[^#)"']*)#([^)"']+)/);
   if(!link)return;
   const gradient=node.ownerSVGElement?.querySelector('#'+CSS.escape(link[1]));
   if(!gradient?.matches('linearGradient,radialGradient'))return;
   for(const stop of gradient.querySelectorAll('stop')){
    const s=style(stop);
    if(gradientEnvironment.has(stop))continue;
    gradientEnvironment.set(stop,conf);
    candidates.add(stop);
    mark(stop,'chart-stop',color(s.stopColor),conf,3,false,Number(s.stopOpacity)*opacity);
   }
  }
  for(const root of rootNodes){
   if(!root.isConnected||root.closest(excluded))continue;
   candidates.add(root);
   for(const node of root.querySelectorAll(controls+','+graphic+','+pseudoHosts))candidates.add(node);
   const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
   for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(node.nodeValue.trim() && node.parentElement)candidates.add(node.parentElement);
   }
   const plots=[...(root.matches(chartSvg)?[root]:[]),...root.querySelectorAll(chartSvg)];
   for(const plot of plots){
    for(const node of plot.querySelectorAll('path,line,polyline,polygon,circle,rect,ellipse')){
     if(!node.closest('defs,mask,clipPath,pattern,marker'))candidates.add(node);
    }
   }
  }
  for(const node of candidates){
   if(!(node instanceof Element)||node.closest(excluded)||node.matches('script,style,option,title,defs,[aria-hidden="true"]:not(.line-icon)')||!node.getClientRects().length)continue;
   const s=style(node);
   if(s.visibility!=='visible'||s.display==='none'||Number(s.opacity)===0)continue;
   const conf=base(node);
   const isControl=node.matches(controls);
   const svgText=node.matches('svg text,svg tspan');
   const icon=node.matches('.line-icon');
   const hasText=svgText||node.matches('input,textarea,select')||Array.from(node.childNodes).some(child=>child.nodeType===Node.TEXT_NODE&&child.nodeValue.trim());
   if(hasText||icon){
    const minimum=icon?3:4.5;
    const preferred=color(svgText?s.fill:s.color)||color(s.color);
    mark(node,svgText?'svg-label':icon?'icon':'ink',preferred,conf,minimum,true,Number(s.opacity));
   }
   if(node.matches('input[placeholder],textarea[placeholder]')){
    const placeholder=getComputedStyle(node,'::placeholder');
    mark(node,'placeholder',color(placeholder.color),conf,4.5,true,Number(placeholder.opacity));
   }
   if(node.matches(pseudoHosts)){
    for(const side of ['before','after']){
     const pseudo=getComputedStyle(node,'::'+side);
     if(!/^["'].*\S.*["']$/.test(pseudo.content))continue;
     mark(node,side,color(pseudo.color),layered(pseudo,conf),4.5,false,Number(pseudo.opacity));
    }
   }
   const edge=isControl?color(s.borderTopColor):null;
   if(edge?.[3]>0 && s.borderTopStyle!=='none' && parseFloat(s.borderTopWidth)>=1 &&
      !node.matches('.mono-nav,.vehicle-picker,.mono-soc,#weatherTopButton,#airTopButton')){
    const outer=base(node.parentElement);
    mark(node,'edge',edge,outer.unknown?{...outer,unknown:false}:outer,3);
   }
   const chart=node.closest(chartSvg);
   if(chart && node.matches('svg :is(path,line,polyline,polygon,circle,rect,ellipse)')){
    const opacity=Number(s.opacity);
    if(opacity<.45 || node.matches('[data-soc-track]') || node===plotBackdrop(chart))continue;
    if(parseFloat(s.strokeWidth)>0)measureSvgPaint(node,s.stroke,'chart-stroke',conf,Number(s.strokeOpacity)*opacity);
    if(!node.matches('.dz285-chart>path[opacity],.dz285-chart rect[fill="transparent"]'))measureSvgPaint(node,s.fill,'chart-fill',conf,Number(s.fillOpacity)*opacity);
   }
   if(node.matches(chartPaint)){
    const outer=base(node.parentElement),border=base(node);
    const source=node.closest(chartShell);
    const backdrop=source&&chartSurfaces.get(source);
    const plotSurface=backdrop&&outer.unknown?{...outer,samples:[backdrop],unknown:false}:outer;
    const image=s.backgroundImage;
    const layers=imageLayers(image);
    const stops=layers.length===1?layers[0]:null;
    const palette=stops?.length?stops:color(s.backgroundColor)?.[3]?[color(s.backgroundColor)]:[];
    if(!palette.length)continue;
    const colors=palette.map(rgb=>calculate(rgb,{...plotSurface,inverted:border.inverted},3));
    if(!measurements.has(node))measurements.set(node,[]);
    measurements.get(node).push({type:'plot',minimum:3,background:plotSurface.samples,inverted:border.inverted,original:palette,paint:colors.map((entry,i)=>entry?.rgb||palette[i]),ratio:plotSurface.unknown||colors.some(c=>!c)?null:Math.min(...colors.map(c=>c.ratio)),change:colors.some(entry=>entry?.changed),image,colors});
   }
  }
  return {candidates,measurements,chartSurfaces};
 }
 function update(node, results, chartSurface){
  const attrs=new Map();
  const properties=new Map();
  if(chartSurface){
   const transparentGauge=frame.dataset.skin==='luxury' && node.closest(crystalReadouts);
   attrs.set(transparentGauge?'chart-halo':'chart-surface','');
   properties.set('--adaptive-chart-surface',paint(chartSurface));
  }
  for(const result of results){
   const {type,paint:rgb,backing,change}=result;
   if(!change)continue;
   if(type==='plot'){
    let index=0;
    const image=result.image?.replace(colorPattern,match=>result.colors[index]&&result.colors[index].changed?paint(result.colors[index++].rgb):(index++,match));
    attrs.set('plot','');
    properties.set('--adaptive-plot',image||'none');
    properties.set('--adaptive-plot-color',image==='none'?paint(rgb[0]):'transparent');
    continue;
   }
   const name=type==='svg-label'||type==='icon'?'ink':type;
   attrs.set(type==='svg-label'?'svg-label':name,'');
   if(kinds[name]&&rgb)properties.set(kinds[name],paint(rgb));
   if(type==='chart-stroke'&&node.matches('[data-drive-soc-arc]')&&result.endpoint){
    const weight=Math.min(99,Math.round(result.offset*1000)/10);
    properties.set(kinds[name],'color-mix(in srgb,var(--dx419-soc) '+(100-weight)+'%,'+paint(result.endpoint)+')');
   }
   if(['ink','svg-label','icon'].includes(type)&&result.original?.[3]<1)attrs.set('opaque-ink','');
   if(backing){
    attrs.set('pill','');
    properties.set(kinds.pill,paint(backing));
   }
  }
  const previous=seen.get(node);
  for(const key of previous?.attrs||[])if(!attrs.has(key))node.removeAttribute('data-adaptive-'+key);
  for(const key of previous?.properties||[])if(!properties.has(key))node.style.removeProperty(key);
  for(const key of attrs.keys())if(!node.hasAttribute('data-adaptive-'+key))node.setAttribute('data-adaptive-'+key,'');
  for(const [name,value] of properties)if(node.style.getPropertyValue(name)!==value)node.style.setProperty(name,value);
  seen.set(node,{attrs:[...attrs.keys()],properties:[...properties.keys()],results});
 }
 function sweep(){
  scheduled=0;
  const start=performance.now();
  const roots=full?[frame]:[...pending].filter(n=>!n.parentElement?.closest('[hidden]') && ![...pending].some(p=>p!==n&&p.contains(n)));
  full=false;
  pending.clear();
  frame.setAttribute('data-adaptive-measuring','');
  try {
   const {candidates,measurements,chartSurfaces}=plan(roots);
   frame.removeAttribute('data-adaptive-measuring');
   for(const node of new Set([...candidates,...chartSurfaces.keys()]))if(measurements.has(node)||chartSurfaces.has(node)||seen.has(node))update(node,measurements.get(node)||[],chartSurfaces.get(node));
   timings.lastElements=candidates.size;
  } finally {
   frame.removeAttribute('data-adaptive-measuring');
   const elapsed=performance.now()-start;
   timings.lastDuration=elapsed;
   timings.maxDuration=Math.max(timings.maxDuration,elapsed);
   timings.totalDuration+=elapsed;
   timings.runs++;
  }
 }
 function refresh(node=frame){
  if(node===frame)full=true;else if(node instanceof Element)pending.add(node);
  if(!scheduled)scheduled=requestAnimationFrame(sweep);
 }
 const paintStyle=(text='')=>(text||'').split(';').filter(part=>/^\s*(?:background(?:-color|-image)?|color|border(?:-color)?|fill|stroke|fill-opacity|stroke-opacity|opacity|filter|--dashboard-wallpaper|--dx419-soc)\s*:/.test(part)).join(';');
 const paintingAttributes=['class','fill','stroke','fill-opacity','stroke-opacity','stop-color','stop-opacity','opacity','filter','hidden','disabled','data-state','aria-pressed','aria-selected'];
 function carryChargingPaint(previous,current){
  if(!previous?.matches?.('.ac-status-popup')||!current?.matches?.('.ac-status-popup')||!current.isConnected)return false;
  const paintNodes=panel=>[panel,...panel.querySelectorAll(':not(.dx-system-unit)')];
  const oldNodes=paintNodes(previous);
  const newNodes=paintNodes(current);
  const paintChildren=node=>node.querySelectorAll(':scope > :not(.dx-system-unit)').length;
  if(oldNodes.length!==newNodes.length || !oldNodes.some(node=>seen.has(node)))return false;
  // Charging rebuilds these elements for changing numbers, even when their paint is identical.
  const samePaint=oldNodes.every((node,i)=>{
   const next=newNodes[i];
   return node.tagName===next.tagName && paintChildren(node)===paintChildren(next) &&
    paintingAttributes.every(name=>node.getAttribute(name)===next.getAttribute(name)) &&
    paintStyle(node.getAttribute('style'))===paintStyle(next.getAttribute('style'));
  });
  if(!samePaint)return false;
  oldNodes.forEach((node,i)=>{
   const previousPaint=seen.get(node);
   if(!previousPaint)return;
   const next=newNodes[i];
   for(const key of previousPaint.attrs)next.setAttribute('data-adaptive-'+key,'');
   for(const key of previousPaint.properties)next.style.setProperty(key,node.style.getPropertyValue(key));
   seen.set(next,previousPaint);
  });
  return true;
 }
 new MutationObserver(records=>{
  const reused=new Set();
  for(const record of records){
   const {target,type,attributeName}=record;
   if(!target.isConnected || [...reused].some(root=>root.contains(target)))continue;
   if(type==='childList'){
    // The shared heading is outside the content subtree that a route replaces.
    if(target.id==='content' && [...record.addedNodes].some(node=>node instanceof Element))refresh(frame.querySelector('#heading'));
    if(target.id==='autoChargeScreen'&&record.addedNodes.length===1&&record.removedNodes.length===1&&
       carryChargingPaint(record.removedNodes[0],record.addedNodes[0])){
     reused.add(record.addedNodes[0]);
     continue;
    }
    for(const node of record.addedNodes){
     if(!(node instanceof Element)||!node.isConnected||node.matches('style,.ac-status-popup .dx-system-unit'))continue;
     refresh(node);
    }
    continue;
   }
   const current=target.getAttribute(attributeName);
   if(current===record.oldValue)continue;
   if(attributeName==='style' && (target===frame || paintStyle(record.oldValue)===paintStyle(current)))continue;
   if(attributeName==='class' && target.matches('svg *,[data-drive-metric],.ac-timer-value'))continue;
   refresh(target);
  }
 }).observe(frame,{childList:true,subtree:true,attributes:true,attributeOldValue:true,attributeFilter:['class','style','hidden','open','data-appearance','data-skin','data-wallpaper','data-accent','aria-pressed','aria-selected','aria-expanded']});
 // Only audit metadata. No page text, telemetry values or user preferences are stored.
 window.DashXContrast=Object.freeze({
  refresh,
  contrast: (a,b)=>ratio(color(a),color(b)),
  stats:()=>({...timings}),
  audit: (root=frame)=>[root,...root.querySelectorAll('*')].flatMap(node=>(seen.get(node)?.results||[]).map(result=>({
   element:node.localName,className:node.getAttribute('class')||'',type:result.type,minimum:result.minimum,
   backgrounds:result.background.map(rgb=>paint(presented(rgb,result.inverted))),
   foreground:result.paint?(result.type==='plot'?result.paint: [result.paint]).map(rgb=>paint(presented(rgb,result.inverted))):[],
   ratio:result.ratio,backing:!!result.backing,status:result.ratio==null?'unverified':result.ratio>=result.minimum?'pass':'fail'
  })))
 });
 refresh();
})();
