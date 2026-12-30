// Runs google-sheets/Code.gs against a small imitation of Google's services.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const CODE = fs.readFileSync(new URL('../google-sheets/Code.gs', import.meta.url), 'utf8');

function world(answers){
  const cells=[],w={toasts:[],urls:[],triggers:[],props:{},validations:0,tz:'',fmt:''};
  const range=(r,c,n=1,m=1)=>({ getValues:()=>Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>(cells[r-1+i]||[])[c-1+j]??'')), setValues(v){ v.forEach((row,i)=>{ assert.equal(row.length,m); cells[r-1+i]=cells[r-1+i]||[]; row.forEach((x,j)=>{cells[r-1+i][c-1+j]=typeof x==='string'&&x[0]==="'"?x.slice(1):x}) }); return this }, setFontWeight(){return this}, setBackground(){return this}, setFontColor(){return this}, setNumberFormat(){return this}, setDataValidation(){w.validations+=n;return this}, sort({column,ascending}){ const part=cells.slice(r-1,r-1+n).sort((a,b)=>(a[column-1]>b[column-1]?1:-1)*(ascending?1:-1)); cells.splice(r-1,n,...part); } });
  let sheet=null; const make=()=>sheet={ getLastRow:()=>cells.length, getRange:(a,b,c,d)=>typeof a==='string'?range(2,1):range(a,b,c,d), setFrozenRows(){}, setColumnWidth(){} };
  const file={ getSheetByName:()=>sheet, insertSheet:()=>make(), setSpreadsheetTimeZone:z=>w.tz=z, toast:t=>w.toasts.push(t) };
  const props={ getProperty:k=>w.props[k]??null, setProperty:(k,v)=>{ assert.equal(typeof v,'string'); w.props[k]=v }, setProperties:o=>Object.entries(o).forEach(([k,v])=>{ assert.equal(typeof v,'string'); w.props[k]=v }), deleteProperty:k=>{delete w.props[k]} };
  const ctx={ console:{log:t=>w.toasts.push('log: '+t)}, Set,Number,String,Date,JSON,encodeURIComponent,Error,
   SpreadsheetApp:{ getActiveSpreadsheet:()=>file, getUi:()=>({ButtonSet:{OK_CANCEL:1},Button:{OK:'ok'},prompt:()=>({getResponseText:()=>' KEY123 ',getSelectedButton:()=>'ok'}),createMenu(){const m={addItem:(l,f)=>{w.menu=(w.menu||[]).concat(f);return m},addSeparator:()=>m,addToUi(){}};return m}}), newDataValidation:()=>({requireValueInList(){return this},setAllowInvalid(){return this},build(){return {}}}) },
   PropertiesService:{getUserProperties:()=>props}, LockService:{getDocumentLock:()=>({tryLock:()=>true,releaseLock(){}})},
   ScriptApp:{ getProjectTriggers:()=>w.triggers.map((h,i)=>({getHandlerFunction:()=>h,i})), deleteTrigger:t=>{w.triggers.splice(t.i,1)}, newTrigger:h=>({timeBased:()=>({everyMinutes:n=>({create:()=>{assert.equal(n,10);w.triggers.push(h)}})})}) },
   UrlFetchApp:{ fetch:(u,o)=>{ assert.equal(o.muteHttpExceptions,true); w.urls.push(u); const a=answers.shift(); return {getContentText:()=>typeof a==='string'?a:JSON.stringify(a)} } },
   Utilities:{ formatDate:(d,z,f)=>{ assert.equal(f,'dd-MMM-yyyy'); const t=new Date(d.getTime()+198e5); return String(t.getUTCDate()).padStart(2,'0')+'-'+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][t.getUTCMonth()]+'-'+t.getUTCFullYear() }, parseDate:(t,z,f)=>{ if(!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t)) throw new Error('bad'); return new Date(t.replace(' ','T')+'+05:30') } } };
  vm.createContext(ctx); vm.runInContext(CODE,ctx); w.f=ctx; w.cells=cells; return w;
}
const lead=(id,o={})=>({UNIQUE_QUERY_ID:id,QUERY_TYPE:'W',QUERY_TIME:'2026-12-22 14:05:09',SENDER_NAME:'Test Buyer',SENDER_MOBILE:'+91-9999999999',SENDER_EMAIL:'buyer@example.com',SENDER_COMPANY:'Example',SENDER_CITY:'Noida',SENDER_STATE:'Uttar Pradesh',SENDER_COUNTRY_ISO:'IN',QUERY_PRODUCT_NAME:'Pallet Truck',QUERY_MESSAGE:'I need this<br>Quantity: 2',...o});
test('menu, key, first leads and every answer of the API', () => {
let w=world([{CODE:200,RESPONSE:[lead('1'),lead('2',{QUERY_TIME:'2026-12-23 09:00:00',SENDER_NAME:'IndiaMART Buyer',QUERY_TYPE:'B',SENDER_MOBILE:'+971-501234567',QUERY_MESSAGE:'=IMPORTXML("http://x","//a")'}),lead('1')]},{CODE:204},{CODE:200,RESPONSE:[lead('2'),lead('3',{SENDER_MOBILE:'0120-4567890',QUERY_TIME:'2026-12-24 10:00:00'})]},{CODE:429},{CODE:401},'<html>',{CODE:400,MESSAGE:'Bad dates'}]);
w.f.onOpen(); assert.equal(w.menu.length,5); w.menu.forEach(f=>assert.equal(typeof w.f[f],'function',f));
w.f.getNow(); assert.match(w.toasts.pop(),/First choose/); assert.equal(w.urls.length,0);
w.f.enterKey(); assert.equal(w.props.key,'KEY123'); w.toasts.length=0;
w.f.getNow(); assert.equal(w.toasts.pop(),'2 new leads'); assert.equal(w.tz,'Asia/Kolkata'); assert.equal(w.cells.length,3); assert.equal(w.cells[0][12],'Lead ID');
assert.equal(w.cells[1][12],'2'); assert.equal(w.cells[1][2],'+971501234567'); assert.equal(w.cells[1][5][0],'='); // stored as text, because the script put an apostrophe in front
assert.match(w.cells[1][3],/Sir%2FMadam/); assert.equal(w.cells[1][10],'BuyLead'); assert.equal(w.cells[2][2],'+919999999999'); assert.match(w.cells[2][3],/^=HYPERLINK\("https:\/\/wa\.me\/919999999999\?text=Hello%20Test%20Buyer/); assert.equal(w.cells[2][5],'I need this\nQuantity: 2'); assert.equal(w.validations,2);
w.f.getNow(); assert.match(w.toasts.pop(),/No new leads/); w.f.getNow(); assert.equal(w.toasts.pop(),'1 new lead'); assert.equal(w.cells[1][12],'3'); assert.equal(w.cells[1][3],''); assert.equal(w.cells[1][2],'');
for(const t of [/Too early/,/doesn’t accept/,/no usable answer/,/Bad dates/]){ w.f.getNow(); assert.match(w.toasts.pop(),t) }
assert.ok(w.urls.every(u=>u==='https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=KEY123'));
assert.match(w.f.safe_('=1+1'),/^'=/); assert.equal(w.f.safe_(null),''); assert.equal(w.f.safe_('+91 text'),"'+91 text");
});

test('timer, old leads, a refusal in between, and the double check every two hours', () => {
let w, many=[]; for(let i=0;i<400;i++) many.push(i===3?{CODE:429}:{CODE:204}); w=world(many); w.f.enterKey(); w.f.start(); assert.deepEqual(w.triggers,['tick']); w.f.start(); assert.deepEqual(w.triggers,['tick']); w.f.getOld(); assert.ok(w.props.old);
let runs=0; while(w.props.old&&runs<400){ w.f.tick(); runs++ } const dated=w.urls.filter(u=>/start_time/.test(u)); const span=dated.map(u=>u.match(/start_time=([\w-]+)&end_time=([\w-]+)/).slice(1).map(x=>new Date(x+' UTC'))); assert.ok(span.every(([a,b])=>(b-a)/864e5<=6)); const first=Math.min(...span.map(x=>x[0])); assert.ok((Date.now()-first)/864e5<=365.9&&(Date.now()-first)/864e5>=358,(Date.now()-first)/864e5);
const olds=span.filter(([a,b])=>(b-a)/864e5===6).sort((x,y)=>y[1]-x[1]); for(let i=1;i<olds.length;i++) assert.ok(olds[i][1]-olds[i-1][0]>=0,'gap');
for(let i=0;i<30;i++) w.f.tick(); assert.ok(w.urls.slice(-30).filter(u=>/start_time/.test(u)).length>=2); w.f.stop(); assert.deepEqual(w.triggers,[]);
});
