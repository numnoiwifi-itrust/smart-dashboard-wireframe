/* Dash X PWA view adapter. Provider authentication and data normalization stay in the authorized host. */
'use strict';
globalThis.DashXToll = (() => {
  const TYPES = new Set(['toll.easypass-account','toll.dashx-modules','toll.easypass-direct']);
  const ID = /^[a-zA-Z0-9._:|-]{1,128}$/;
  const STATUSES = {SIGNED_OUT:'disconnected', CONNECTED:'connected', EXPIRED:'expired', BLOCKED:'blocked'};
  const MAX = 1024 * 1024;
  const secretField = /^(?:username|password|passcode|otp|mfa|captcha|token|session|sessionCookie|cookie|authorization|accountNumber|cust_acct_id|IDCard|Address|serial|plateRaw|rawText|rawPayload|obu|cardNumber|storageKey|accessToken|refreshToken|access_token|refresh_token)$/i;
  const currency = value => Number.isFinite(value) && value >= 0 && value <= 1e9 ? value : null;
  const stamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
  const short = value => typeof value === 'string' && value.length <= 128 && !/[\r\n]/.test(value) ? value.trim() : '';
  const last4 = value => typeof value === 'string' && /^\d{4}$/.test(value) ? value : null;
  const validId = value => typeof value === 'string' && ID.test(value);
  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Bangkok', year:'numeric', month:'2-digit', day:'2-digit' });
  function day(iso) {
    const p = Object.fromEntries(dayFormat.formatToParts(new Date(iso)).map(({type,value})=>[type,value]));
    return [p.year,p.month,p.day].join('-');
  }

  function parse(value) {
    if (typeof value === 'string' && value.length <= MAX) return JSON.parse(value);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    throw Error('invalid payload');
  }

  function verify(value, depth=0) {
    if (depth > 15) throw Error('invalid depth');
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      if (secretField.test(key) || key === '__proto__' || key === 'constructor' ||
          (['source','dataStatus','dataMode','status'].includes(key) && /^(mock|test|demo)$/i.test(String(entry))) ||
          (['isMock','containsMockData'].includes(key) && entry === true) ||
          (['dataSources','sources'].includes(key) && Array.isArray(entry) && entry.some(x=>/^(mock|test|demo)$/i.test(x)))) throw Error('not a live view');
      verify(entry,depth+1);
    }
  }

  function rows(value, map) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 2000) throw Error('invalid rows');
    return value.map(map);
  }

  function mergeById(older, newer) {
    const map = new Map(older.map(item=>[item.id,item]));
    for (const item of newer) {
      const before = map.get(item.id);
      if (before && 'kind' in item &&
          (item.kind !== before.kind || item.date !== before.date || item.amount !== before.amount)) {
        throw Error('conflicting transaction identity');
      }
      map.set(item.id, before && 'kind' in item ? {...item,route:item.route||before.route,plaza:item.plaza||before.plaza} : item);
    }
    return [...map.values()];
  }

  function line(raw, kind) {
    const at = stamp(raw?.occurredAt);
    const amount = currency(raw?.amountTHB);
    if (!validId(raw?.txId) || !at || amount === null || (raw.provider && raw.provider!=='easypass')) throw Error('invalid transaction');
    return {id:raw.txId, occurredAt:at, date:day(at), amount, kind,
      plaza:short(raw.plazaName), route:raw.routeQuality==='unknown' ? '' : short(raw.route),
      last4:last4(raw.cardLast4)};
  }

  function read(input) {
    const message = parse(input);
    verify(message);
    const direct = message.contract === 'toll.easypass-direct';
    const type = direct ? message.contract : message.type;
    if (!TYPES.has(type) || (direct ? message.version !== '1.0' :
      message.schema !== 'dashx.smarttoll' || message.version !== '3.3')) throw Error('unsupported contract');
    const p = direct ? message : message.payload;
    if (!p || (type==='toll.easypass-account' && p.provider!=='easypass')) throw Error('invalid provider');
    const modules = type === 'toll.dashx-modules';
    const view = modules ? p.smartToll : p;
    const fresh = direct ? p.freshness : p.lastUpdate;
    const aggregate = direct ? p.spend : modules ? p.smartExpenses : p.spend;
    if (!view || !Array.isArray(view.cards) || (p.provider && p.provider!=='easypass')) throw Error('invalid view');
    const cards = rows(view.cards,c=>{
      if (!validId(c?.cardId)) throw Error('invalid card');
      const origin = direct ? c.balanceAsOf : c.balance?.asOf;
      const balance = direct ? c.balanceTHB : c.balance?.amountTHB;
      const balanceAsOf = stamp(origin);
      return {id:c.cardId,last4:last4(c.last4),balance:balanceAsOf ? currency(balance) : null,balanceAsOf};
    });
    const total = direct ? p.totalBalanceTHB : modules ? p.homeDashboard?.totalBalanceTHB : p.total?.amountTHB;
    const reportedAsOf = stamp(direct ? null : modules ? p.homeDashboard?.balanceAsOf : p.total?.asOf);
    const dates = cards.filter(c=>c.balance!==null).map(c=>c.balanceAsOf).sort();
    const isComplete = direct ? dates.length>0 && dates.length===cards.length :
      (modules ? p.homeDashboard?.totalComplete===true : p.total?.complete===true);
    const directRows = rows(direct ? p.tolls : view.passages,x=>line(x,'trip'));
    const topups = rows(view.topups,x=>line(x,'topup'));
    const latest = stamp(direct ? fresh?.asOf : fresh?.receivedAt) || stamp(p.generatedAt) || stamp(message.sentAt);
    if (!latest) throw Error('missing snapshot time');
    const matchRows = modules ? rows(p.smartTrip,x=>x).filter(x=>x?.provider==='easypass' && validId(x.txId) &&
      validId(x.tripId) && ['matched','confirmed'].includes(x.status)).map(x=>({id:x.txId,trip:x.tripId})) : [];
    const byId = mergeById([], [...directRows,...topups]);
    const reportingDay = day(stamp(p.generatedAt)||latest);
    const daily = direct || stamp(p.generatedAt) ? currency(direct ? aggregate?.todayTHB : aggregate?.today?.totalTHB) : null;
    const monthly = currency(direct ? aggregate?.monthTHB : aggregate?.thisMonth?.totalTHB);
    return { cards:mergeById([],cards), total:reportedAsOf || (direct && dates.length) ? currency(total) : null,
      balanceAsOf:reportedAsOf || dates[0] || null, complete:isComplete, included:dates.length,
      count:Number.isInteger(p.cardCount) && p.cardCount>=cards.length ? p.cardCount : cards.length,
      accountCount:Number.isInteger(p.account?.accounts) && p.account.accounts>=0 ? p.account.accounts : null,
      rows:byId, matches:matchRows,
      today:daily, month:monthly, cumulative:currency(aggregate?.cumulative?.totalTHB),
      reportingDay, asOf:latest, cached:direct && (fresh?.stale===true || fresh?.offlineCache===true) };
  }

  function merge(previous,next) {
    if (!previous) return next;
    const info = next.asOf >= previous.asOf ? next : previous;
    return {...info, rows:mergeById(previous.rows,next.rows).slice(-2000),
      matches:mergeById(previous.matches,next.matches).slice(-2000)};
  }

  function create({owner, live, host, storage, online, changed}) {
    let uid, current, data, observed, approved, busy, origin='statement', locked=false;
    const bucket = mode => uid && 'dashx:toll:view:v1:'+encodeURIComponent(uid)+':'+encodeURIComponent(mode);
    function load(mode) {
      try { return JSON.parse(storage.getItem(bucket(mode)) || 'null'); } catch { return null; }
    }
    function context() {
      const next = live() ? owner() : null;
      if (next === uid) return;
      uid=next; current=null; data=null; observed=null; approved=false; busy=null; origin='statement'; locked=false;
      const saved=uid && load('statement');
      if (saved?.mode==='statement') {data=saved.data;current='statement';}
    }
    function nativeStatus() {
      const bridge=host();
      if (!uid || !bridge || !['status','signIn','refresh','signOut','pickPdf'].every(key=>typeof bridge[key]==='function')) return null;
      try {
        const status = parse(bridge.status());
        return status.ownerUid===uid && Object.hasOwn(STATUSES,status.state) ? status : null;
      } catch { return null; }
    }
    function reconcile() {
      context();
      const status=nativeStatus();
      approved=Boolean(status);
      if (!status || !validId(status.accountRef) || status.state==='SIGNED_OUT') {
        if (origin==='native') {data=null;current=null;}
        if (!status && observed) busy=null;
      } else if (!locked && (current!=='native:'+status.accountRef || origin!=='native')) {
        current='native:'+status.accountRef; origin='native'; data=null;
        const saved=load(current);
        if (saved?.mode===current) data=saved.data;
      }
      observed=status;
    }
    function persist() {
      try {storage.setItem(bucket(current),JSON.stringify({mode:current,data}));} catch { /* memory-only when session storage is unavailable */ }
    }
    function view() {
      reconcile();
      const state = !online() || observed?.online===false ? 'offline' : busy==='signin'?'connecting':busy==='refresh'?'syncing':
        locked?'disconnected':observed ? STATUSES[observed.state] : data?'cached':'disconnected';
      return {data, state, approved, scope:data&&uid&&current?uid+':'+current:'', cached:Boolean(data&&(data.cached||origin==='statement'||state!=='connected'||
        Date.now()-Date.parse(data.asOf)>7200000)), origin};
    }
    function home() {
      const snapshot=view(),d=snapshot.data;
      if(!d)return null;
      const today=day(new Date().toISOString());
      return { totalBalanceTHB:d.total, totalComplete:d.complete, balanceAsOf:d.balanceAsOf,
        cardCount:d.count, todaySpendTHB:d.reportingDay===today?d.today:null,
        monthSpendTHB:d.reportingDay.slice(0,7)===today.slice(0,7)?d.month:null,
        connection:snapshot.state, cached:snapshot.cached };
    }
    function importView(input, expectedOwner) {
      reconcile();
      if (!uid || uid!==expectedOwner || (observed?.state==='CONNECTED' && origin==='native')) throw Error('invalid import scope');
      const next=read(input);
      data=next; current='statement'; origin='statement';
      persist(); changed();
      return data.rows.length;
    }
    function action(action) {
      reconcile();
      if (!uid || !approved || busy || (!online() && action!=='signOut')) return false;
      const bridge=host();
      if (['signIn','refresh'].includes(action) && observed.state==='BLOCKED') return false;
      if (action==='refresh' && observed.state!=='CONNECTED') return false;
      if (action==='signOut') {
        const prior=current;
        locked=true; data=null; current=null; busy=null;
        try {if(prior?.startsWith('native:'))storage.removeItem(bucket(prior));} catch { /* memory already cleared */ }
      }
      if (action==='signIn') {locked=false; busy='signin';}
      if (action==='refresh') busy='refresh';
      try {
        if (action==='signIn') bridge.signIn();
        else if (action==='refresh') bridge.refresh('owner');
        else if (action==='signOut') bridge.signOut(false);
        else if (action==='pickPdf') bridge.pickPdf();
        else return false;
      } catch { busy=null;changed();return false; }
      changed();
      return true;
    }
    function result(raw) {
      reconcile();
      if (!approved || locked || !busy || !online()) return false;
      busy=null;
      try {
        const reply=parse(raw);
        if (reply.ok && reply.payload && observed?.accountRef && reply.ownerUid===uid && reply.accountRef===observed.accountRef &&
            observed.state==='CONNECTED') {
          const next=read(reply.payload);
          data=merge(data,next);
          persist();
          return true;
        }
        return false;
      } catch { return false; } finally { changed(); }
    }
    function onStatus() {reconcile();changed();}
    function setBusy(value) {
      reconcile();
      if (approved && !locked) busy=['signin','refresh'].includes(value) ? value : null;
      changed();
    }
    return {view,home,importView,action,result,onStatus,setBusy};
  }

  return {read,merge,create,day};
})();
