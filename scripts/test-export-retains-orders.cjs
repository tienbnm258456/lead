const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const ts=require('typescript');
function load(file,mocks){const m={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>{if(n in mocks)return mocks[n];throw Error('Unexpected import '+n);},m,m.exports);return m.exports;}
const NextResponse={json:(body,opts)=>({body,status:opts?.status||200})};
function setup({fail=false,empty=false}={}){
 process.env.CRON_SECRET='test-cron';process.env.GOOGLE_APPS_SCRIPT_URL='https://example.test/exec';process.env.GOOGLE_APPS_SCRIPT_SECRET='test';
 const orders=empty?[]:[{id:1,external_id:'ORD-1',landing_slug:'kem',total_price:100,created_at:new Date(),sheets_exported_at:null}];
 const queries=[];const logs=[];const sent=[];
 const deny=async()=>{throw Error('Must not mark or delete orders');};
 const prisma={order:{findMany:async q=>{queries.push(q);return orders;},updateMany:deny,deleteMany:deny},orderSyncLog:{deleteMany:deny},landingPage:{findMany:async()=>[{name:'Kem trên UI',product:{slug:'kem'}}]},activityLog:{create:async({data})=>logs.push(data)}};
 const day={day:'2026-12-08',start:new Date('2026-12-07T17:00:00Z'),end:new Date('2026-12-08T17:00:00Z')};
 const api=load('src/app/api/cron/export-sheets/route.ts',{'next/server':{NextResponse},'@/lib/prisma':{prisma},'@/lib/google-sheets':{reportDay:()=>day,exportOrdersToGoogleSheets:async rows=>{sent.push(...rows);return fail?{success:false,error:'quota'}:{success:true,sheetName:day.day,totalRows:rows.length};}}});
 return {call:(secret='test-cron')=>api.GET(new Request('http://localhost',{headers:{'x-cron-secret':secret}})),orders,queries,logs,sent,day};
}
test('cron queries yesterday CRM changes plus new orders without CRM timestamp, all statuses, exports UI names, never marks/deletes on rerun',async()=>{
 const s=setup();assert.equal((await s.call()).status,200);await s.call();
 assert.deepEqual(s.queries[0].where,{OR:[
   {crm_status_updated_at:{gte:s.day.start,lt:s.day.end}},
   {crm_status_updated_at:null,created_at:{gte:s.day.start,lt:s.day.end}}
 ]});
 assert.equal(s.queries[0].select.crm_status_updated_at,true);
 assert.equal(s.queries[0].select.updated_at,true);
 assert.equal(s.queries[0].select.customer_phone,undefined);assert.equal(s.queries[0].select.delivery_address,undefined);
 assert.equal(s.sent[0].report_product_name,'Kem trên UI');assert.equal(s.orders[0].sheets_exported_at,null);
 assert.equal(s.logs.length,2);
});
test('failure, empty day and unauthorized calls never modify orders',async()=>{
 const failed=setup({fail:true});assert.equal((await failed.call()).status,500);assert.equal(failed.orders[0].sheets_exported_at,null);
 const empty=setup({empty:true});assert.equal((await empty.call()).body.skipped,true);assert.equal(empty.sent.length,0);
 const denied=setup();assert.equal((await denied.call('wrong')).status,401);assert.equal(denied.queries.length,0);
 delete process.env.CRON_SECRET;assert.equal((await denied.call('internal')).status,401);
 process.env.CRON_SECRET='test-cron';
});
test('scheduled log cleanup only deletes expired logs, never orders',async()=>{let deleted=0;const cutoff=[];const api=load('src/app/api/cron/cleanup/route.ts',{'next/server':{NextResponse},'@/lib/prisma':{prisma:{order:{deleteMany:async()=>{throw Error('Must keep orders');}},orderSyncLog:{deleteMany:async(args)=>{cutoff.push(args);deleted++;return {count:1};}},activityLog:{deleteMany:async(args)=>{cutoff.push(args);deleted++;return {count:1};}}}},'@/lib/settings-cache':{getSettings:async()=>({sync_log_cleanup_value:30,sync_log_cleanup_unit:'days',activity_log_cleanup_value:90,activity_log_cleanup_unit:'days'}),toMs:n=>n*86400000}});const result=await api.GET(new Request('http://localhost',{headers:{'x-cron-secret':'test-cron'}}));assert.equal(result.body.success,true);assert.equal(deleted,2);assert.ok(cutoff.every(q=>q.where.created_at.lt instanceof Date));});

function bootstrapSetup(denied=false){
 const queries=[];const writes=[];const calls=[];const logs=[];
 const api=load('src/app/api/orders/export-sheets/bootstrap/route.ts',{
  'next/server':{NextResponse},'@/lib/require-auth':{requireAdmin:async()=>denied?{error:NextResponse.json({error:'Forbidden'},{status:403})}:{user:{role:'ADMIN'}}},
  '@/lib/prisma':{prisma:{order:{findFirst:async()=>({id:502}),findMany:async q=>{
   queries.push(q);return Array.from({length:q.where.id.gt===0?500:2},(_,i)=>({id:q.where.id.gt+i+1,external_id:'ORD-'+(q.where.id.gt+i+1),landing_slug:null,total_price:100}));
  },updateMany:async()=>{writes.push(1);}},landingPage:{findMany:async()=>[]},activityLog:{create:async q=>logs.push(q)}}},
  '@/lib/google-sheets':{exportOrdersToGoogleSheets:async(rows,options)=>{calls.push({rows,options});return {success:true,totalRows:rows.length,sheetName:'Tổng hợp'};}}
 });
 return {call:body=>api.POST(new Request('http://localhost',{method:'POST',body:JSON.stringify(body)})),queries,writes,calls,logs};
}
test('ADMIN bootstrap traverses all IDs without date/status filters, pins year and never mutates orders',async()=>{
 const s=bootstrapSetup();const first=await s.call({});assert.equal(first.status,200);assert.equal(first.body.done,false);
 const cursor=first.body.nextCursor;assert.equal(cursor.afterId,500);assert.equal(cursor.upToId,502);
 assert.deepEqual(s.queries[0].where,{id:{gt:0,lte:502}});assert.equal(s.queries[0].take,500);assert.equal(s.queries[0].select.updated_at,true);
 assert.equal(s.calls[0].options.summaryYear,cursor.year);
 const next=await s.call({cursor});assert.equal(next.body.done,true);assert.equal(next.body.nextCursor,null);
 assert.equal(next.body.totalRows,2);assert.equal(s.calls[1].options.summaryYear,cursor.year);
 assert.deepEqual(s.writes,[]);assert.equal(s.logs.length,2);
});
test('bootstrap rejects non-admin and malformed cursor before reading orders',async()=>{
 const denied=bootstrapSetup(true);assert.equal((await denied.call({})).status,403);assert.equal(denied.queries.length,0);
 const s=bootstrapSetup();for(const cursor of ['bad',{afterId:-1,upToId:2,year:2026},{afterId:1,upToId:2,year:0}]){
  assert.equal((await s.call({cursor})).status,400);
 }assert.equal(s.queries.length,0);
});
