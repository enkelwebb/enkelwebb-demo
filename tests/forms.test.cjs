const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
let checks = 0;
function ok(value, message) { assert.ok(value, message); checks++; }
function makeContext(file, search = '') {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id, {id, value:'Test', checked:true, disabled:false, style:{}, dataset:{}, textContent:'', innerHTML:'', removeAttribute(){}, children:[], insertBefore(n,ref){const i=this.children.indexOf(ref); i<0?this.children.push(n):this.children.splice(i,0,n);}, replaceChildren(...n){this.children=n;}, classList:{toggle(){}}, focus(){}, scrollIntoView(){}, addEventListener(){}});
    return nodes.get(id);
  };
  const context = {
    console:{error(){}}, URLSearchParams, URL, AbortController, Date, location:{search},
    setTimeout(){return 1;}, clearTimeout(){}, alert(){},
    document:{getElementById:el, createElement:()=>({textContent:''}), querySelectorAll(){return [];}, addEventListener(){}, querySelector(selector){
      if(selector.includes('name="paket"')) return el('package');
      if(selector.includes('name="publicering"')) return el('publishing');
      if(selector.startsWith('[name=')) return el(selector.match(/"([^"]+)"/)[1]);
      return search ? el(selector) : null;   // trades mode (?bransch=) touches labels and lists: any node will do
    }},
    window:{addEventListener(){},scrollTo(){}},
    FormData:class extends Map {constructor(form){super(form.entries);}},
    HTMLFormElement:{prototype:{submit(){context.nativeSubmissions++;}}},
    nativeSubmissions:0,
    fetch:async()=>({ok:true,json:async()=>({ok:true})}),
  };
  vm.createContext(context);
  for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) vm.runInContext(match[1],context,{filename:file});
  context.successes=0; context.status=''; context.busy=false;
  context.setSending=on=>context.busy=on;
  context.showStatus=message=>context.status=message;
  context.showSuccess=()=>context.successes++;
  el('package').value='Grundpaket — 3 000 kr';
  el('publishing').value='nej';
  el('pkg2').checked=false;
  el('f-telefon').value='070-555 01 01'; el('f-epost').value='test@example.com';   // W52: phone and e-mail are checked for shape
  const form={action:'/api/order',dataset:{},reportValidity:()=>true,entries:[['foretagsnamn','Test'],['bokningslank','https://example.com/book'],['om_oss','Premium only'],['team_namn_1','Premium only'],['villkor_godkanda','ja']]};
  return {context,el,form,event:{target:form,preventDefault(){}}};
}
(async()=>{
  for(const file of ['enkel-webb-formular-public.html','enkel-webb-formular.html']) {
    let c=makeContext(file);
    for(const [premium,publishing,total] of [[false,false,3000],[false,true,3500],[true,false,5000],[true,true,5500]]){
      c.el('package').value=premium?'Premiumpaket — 5 000 kr':'Grundpaket — 3 000 kr';
      c.el('publishing').value=publishing?'ja':'nej';
      c.context.updateTotalPrice();
      ok(c.el('hidden-total').value.replace(/\D/g,'')===String(total),file+': total '+total);
    }
    c=makeContext(file); c.el('f-telefon').value=' '; c.el('f-epost').value='';
    let calls=0; c.context.fetch=async()=>{calls++;};
    await c.context.submitOrder(c.event);
    ok(calls===0 && !c.form.dataset.sending,file+': missing contact cannot submit');
    c=makeContext(file); c.el('f-beskrivning').value='   ';
    c.context.fetch=async()=>{throw new Error('must not fetch');};
    await c.context.submitOrder(c.event);
    ok(!c.form.dataset.sending,file+': blank description rejected');
    c=makeContext(file); c.form.reportValidity=()=>false;
    await c.context.submitOrder(c.event);
    ok(!c.form.dataset.sending,file+': browser validation respected');
    c=makeContext(file); c.el('cb2').checked=false;
    await c.context.submitOrder(c.event);
    ok(!c.form.dataset.sending,file+': order approval required');
    c=makeContext(file); let submitted;
    c.context.fetch=async(url,options)=>{submitted=options.body; return {ok:true,json:async()=>({ok:true})};};
    await c.context.submitOrder(c.event);
    ok(c.context.successes===1,file+': accepted order succeeds');
    ok(submitted.get('bokningslank')==='https://example.com/book',file+': booking link included');
    ok(!submitted.has('om_oss')&&!submitted.has('team_namn_1'),file+': basic order excludes premium content');
    ok(c.el('hidden-replyto').value==='test@example.com',file+': reply address set');
    await c.context.submitOrder(c.event);
    ok(c.context.successes===1,file+': duplicate submit blocked');
    c=makeContext(file); c.el('pkg2').checked=true;
    c.context.fetch=async(url,options)=>{submitted=options.body; return {ok:true,json:async()=>({})};};
    await c.context.submitOrder(c.event);
    ok(submitted.has('om_oss')&&submitted.has('team_namn_1'),file+': premium content included');
    c=makeContext(file); c.context.fetch=async()=>{throw new Error('network timeout');};
    await c.context.submitOrder(c.event);
    ok(c.context.successes===0&&!c.context.busy&&!c.form.dataset.sending,file+': failure permits recovery');
    ok(c.context.status.includes('kunde inte bekräfta')&&!c.context.status.includes('Inget har skickats'),file+': uncertain receipt described honestly');
    c=makeContext(file); c.context.fetch=async()=>({ok:false,status:429,json:async()=>({error:'Många beställningar från samma uppkoppling i dag.'})});
    await c.context.submitOrder(c.event);
    // EW-RELEASE-WALK (2026-12-23): the server's day limit saved nothing and a retry fails until tomorrow, so the
    // customer is told that and given the mail and phone instead of 'vänta en stund och försök igen'
    ok(c.context.successes===0&&!c.context.busy&&!c.form.dataset.sending,file+': day limit stays on form');
    ok(c.context.status.includes('inte skickad')&&c.context.status.includes('enkelwebb@outlook.com')&&c.context.status.includes('+46 72 213 26 87')
      &&!/försök igen|skicka igen|hos oss/.test(c.context.status),file+': day limit says it was not sent and how to order instead');
    c=makeContext(file); c.context.fetch=async()=>({ok:false,status:500,json:async()=>({})});
    await c.context.submitOrder(c.event);
    ok(c.context.successes===0&&c.context.status.includes('hos oss'),file+': backend errors stay on form');
    c=makeContext(file); let url; c.context.fetch=async(u)=>{url=u; return {ok:true,json:async()=>({ok:true})};};
    await c.context.submitOrder(c.event);
    ok(url==='/api/order',file+': posts to our own server, not Formspree');
    ok(!/formspree/i.test(fs.readFileSync(path.join(root,file),'utf8')),file+': no Formspree left');
    // Trades (W48a): a Grund order gets what the mall3 demo shows (ew-deliver.mjs fillTrades: map, own photos, reviews),
    // so the form lists it and lets a Grund buyer write reviews; Premium lists only what it really adds; no team (mall3 has none).
    c=makeContext(file,'?bransch=el'); c.context.applyTrade(); c.context.applyPackage();
    const grund=c.el('label[for="pkg1"] .pkg-features').children.map(n=>n.textContent);
    ok(['Karta som visar var ni finns','Era egna bilder som referensjobb','Omdömen från era kunder'].every(t=>grund.includes(t)),file+': trades Grund lists map, own photos, reviews');
    const prem=c.el('label[for="pkg2"] .pkg-features').children.map(n=>n.textContent).join('|');
    ok(prem.includes('Allt i grundpaketet')&&!/team|galleri|karta|recension/i.test(prem),file+': trades Premium promises no team, gallery or map of its own');
    ok(c.el('lock-reviews').inert===false&&c.el('badge-reviews').textContent.includes('Grundpaket'),file+': trades Grund reviews field open');
    ok(c.el('lock-text').inert===true&&c.el('lock-team').hidden===true,file+': trades: longer texts stay Premium, team hidden');
    ok(/karta.*egna bilder.*omdömen/.test(c.el('legal-inc').textContent),file+': trades order summary names map, photos, reviews');
    c.form.entries.push(['omdomen','Namn: Anna\nOmdöme: Bra']);
    c.context.fetch=async(url,options)=>{submitted=options.body; return {ok:true,json:async()=>({ok:true})};};
    await c.context.submitOrder(c.event);
    ok(submitted.has('omdomen')&&!submitted.has('om_oss')&&!submitted.has('team_namn_1'),file+': trades Grund order keeps reviews, drops Premium texts and team');
    c=makeContext(file); c.context.applyPackage();
    ok(c.el('lock-reviews').inert===true,file+': salon Grund reviews still Premium');
    c=makeContext(file); c.form.entries.push(['omdomen','Namn: Anna']);
    c.context.fetch=async(url,options)=>{submitted=options.body; return {ok:true,json:async()=>({ok:true})};};
    await c.context.submitOrder(c.event);
    ok(!submitted.has('omdomen'),file+': salon Grund order drops reviews');
    ok(c.context.esc('<img src=x onerror=alert(1)>').startsWith('&lt;img'),file+': preview HTML escaped');
    // W52: errors are shown under the fields in Swedish, never in an alert box; wrong shapes stop the order
    const src=fs.readFileSync(path.join(root,file),'utf8');
    ok(!/\balert\(/.test(src)&&/<form id="orderForm"[^>]*novalidate/.test(src),file+': no alert(), own Swedish checks (novalidate)');
    for(const [field,value] of [['f-epost','ingen-snabel-a'],['f-telefon','ring mig']]){
      c=makeContext(file); c.el(field).value=value; let sent=0; c.context.fetch=async()=>{sent++;};
      await c.context.submitOrder(c.event);
      ok(sent===0&&!c.form.dataset.sending,file+': '+field+' "'+value+'" stops the order');
    }
    c=makeContext(file); c.el('f-epost').value=''; let sent=0; c.context.fetch=async()=>{sent++; return {ok:true,json:async()=>({ok:true})};};
    await c.context.submitOrder(c.event);
    ok(sent===1,file+': phone alone is enough');
    c=makeContext(file); Object.assign(c.el('f-bokning'),{name:'bokningslank',value:'bokadirekt.se/places/prov-123'});
    await c.context.submitOrder(c.event);
    ok(c.el('f-bokning').value==='https://bokadirekt.se/places/prov-123'&&c.context.successes===1,file+': booking link without https gets it and the order goes');
    c=makeContext(file); Object.assign(c.el('f-bokning'),{name:'bokningslank',value:'min bokning'});
    await c.context.submitOrder(c.event);
    ok(c.context.successes===0,file+': a booking link that is no address stops the order');
    c=makeContext(file,'?bransch=el'); Object.assign(c.el('f-bokning'),{name:'omrade',value:'Uppsala med omnejd'});
    await c.context.submitOrder(c.event);
    ok(c.context.successes===1,file+': trades area field is free text');
  }
  for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.html'))){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    // Structured data (W53) is JSON, not script: it must parse as JSON instead.
    for(const match of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
      if(/type="application\/ld\+json"/.test(match[1])) JSON.parse(match[2]);
      else new vm.Script(match[2],{filename:file});
    }
  }
  // The front page's trades mode and both forms use the same words for what a trades order includes
  const words=['Karta som visar var ni finns','Era egna bilder som referensjobb','Omdömen från era kunder','Längre texter om företaget och tjänsterna'];
  for(const file of ['index.html','enkel-webb-formular.html','enkel-webb-formular-public.html']){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    ok(words.every(w=>text.includes(w)),file+': same trades package words');
  }
  ok(!/Den har plats för bilder/.test(fs.readFileSync(path.join(root,'src/admin.html'),'utf8')),'admin beauty line promises no gallery');
  // EW-WALK-b (release walk 2026-12-23 finding 5, WCAG 2.4.7): text fields, selects and textareas get the same 3 px ring
  // as buttons on keyboard focus, not only a darker border (.field input has outline:none).
  for(const file of ['enkel-webb-formular.html','enkel-webb-formular-public.html']){
    const css=fs.readFileSync(path.join(root,file),'utf8');
    const m=css.match(/\.field input:focus-visible,\.field textarea:focus-visible,\.field select:focus-visible[^{]*\{([^}]*)\}/);
    ok(m&&/outline:3px solid #8B6517/.test(m[1])&&/outline-offset:\s*\d/.test(m[1]),file+': text fields get the 3 px focus ring');
    ok(/\.field input:focus,\.field textarea:focus,\.field select:focus\{border-color:var\(--ink\);\}/.test(css),file+': darker border on focus stays');
    for(const sel of ['.hours-table select','.svc-row input','.svc-row select','.team-member-header input'])
      ok(css.includes(sel+':focus-visible'),file+': '+sel+' gets the focus ring too');
  }
  console.log(checks+' form behavior checks passed; all inline JavaScript parses.');
})().catch(err=>{console.error(err);process.exitCode=1;});
