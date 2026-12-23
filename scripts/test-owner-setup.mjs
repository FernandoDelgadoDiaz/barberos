import assert from 'node:assert/strict'
import { ownerSetupPath, ownerSetupProgress, readOwnerSetupCounts } from '../src/utils/ownerSetup.ts'

const tenant = {id:'test-tenant',slug:'test-shop'}
const owner = {role:'owner',tenant_id:tenant.id}
const signal = new AbortController().signal
let passed = 0
async function test(name, fn) { await fn(); passed++; console.log('  ✓',name) }

await test('Only explicit, matching owner setup request redirects to guide', () => {
  assert.equal(ownerSetupPath(owner,tenant,tenant.slug,true),'/owner/setup')
  for (const [p,t,s,flag] of [
    [owner,tenant,tenant.slug,false],
    [owner,tenant,'different-shop',true],
    [owner,tenant,null,true],
    [owner,null,tenant.slug,true],
    [owner,{...tenant,id:'other'},tenant.slug,true],
    [{...owner,role:'barber'},tenant,tenant.slug,true],
    [{...owner,role:'superadmin'},tenant,tenant.slug,true],
  ]) assert.equal(ownerSetupPath(p,t,s,flag),null)
})
await test('Empty setup: no essential steps complete', () => {
  assert.deepEqual(ownerSetupProgress({barbers:0,services:0,products:0,firstAttention:false},false),
    {teamReady:false,servicesReady:false,attentionReady:false,completed:0,total:3})
})
await test('Solo owner can work; products never block or count toward readiness', () => {
  const base = {barbers:0,services:1,products:0,firstAttention:true}
  assert.equal(ownerSetupProgress(base,true).completed,3)
  assert.equal(ownerSetupProgress({...base,products:10},true).completed,3)
  assert.equal(ownerSetupProgress(base,false).completed,2)
})
await test('Manager with staff and services needs only first real attention', () => {
  assert.equal(ownerSetupProgress({barbers:2,services:5,products:0,firstAttention:false},false).completed,2)
})

const seed = {
  profiles: [
    {id:'b1',tenant_id:tenant.id,role:'barber',is_active:true},
    {id:'b2',tenant_id:tenant.id,role:'barber',is_active:false},
    {id:'o',tenant_id:tenant.id,role:'owner',is_active:true},
    {id:'x',tenant_id:'other',role:'barber',is_active:true},
  ],
  services_catalog: [
    {id:'s1',tenant_id:tenant.id,category:'servicio',is_active:true},
    {id:'s2',tenant_id:tenant.id,category:'servicio',is_active:false},
    {id:'p1',tenant_id:tenant.id,category:'producto',is_active:true},
    {id:'p2',tenant_id:'other',category:'producto',is_active:true},
  ],
  service_logs: [
    {id:'product-only',tenant_id:tenant.id,status:'completed',price_charged:0},
    {id:'voided',tenant_id:tenant.id,status:'voided',price_charged:15000},
    {id:'other-sale',tenant_id:'other',status:'completed',price_charged:15000},
  ]
}
function clientFor(rows, failTable = '', nullCount = false) {
  const requests = []
  const client = {from(table) {
    const q = {table, filters:[],head:false,limit:Infinity,signal:null}
    const builder = {
      select(columns, options={}) { assert.equal(columns,'id'); q.head=options.head===true; return builder },
      eq(key,value) { q.filters.push({key,value,op:'eq'}); return builder },
      in(key,value) { q.filters.push({key,value,op:'in'}); return builder },
      gt(key,value) { q.filters.push({key,value,op:'gt'}); return builder },
      limit(n) { q.limit=n; return builder },
      abortSignal(s) { q.signal=s; return builder },
      then(resolve) {
        requests.push(q)
        if (failTable===table || q.signal.aborted) return resolve({error:{message:'forced error'},data:null,count:null})
        const filtered=rows[table].filter(r=>q.filters.every(f=>f.op==='eq'?r[f.key]===f.value:f.op==='in'?f.value.includes(r[f.key]):r[f.key]>f.value))
        return resolve({error:null,data:q.head?null:filtered.slice(0,q.limit).map(r=>({id:r.id})),count:q.head&&!nullCount?filtered.length:null})
      }
    }
    return builder
  }}
  return {client,requests}
}
await test('Scoped read-only queries ignore archived people, inactive catalog, another tenant, product-only or voided sales',async()=>{
  const data=structuredClone(seed)
  const {client,requests}=clientFor(data)
  assert.deepEqual(await readOwnerSetupCounts(client,tenant.id,signal),{barbers:1,services:1,products:1,firstAttention:false})
  assert.equal(requests.length,4)
  assert.ok(requests.every(q=>q.filters.some(f=>f.key==='tenant_id'&&f.value===tenant.id&&f.op==='eq')))
  assert.ok(requests.every(q=>q.signal===signal))
  assert.equal(requests.find(q=>q.table==='service_logs').limit,1)
  assert.deepEqual(data,seed)
})
await test('Real completed service counts; count scope remains the same',async()=>{
  const data=structuredClone(seed)
  data.service_logs.push({id:'real',tenant_id:tenant.id,status:'completed',price_charged:12000})
  assert.equal((await readOwnerSetupCounts(clientFor(data).client,tenant.id,signal)).firstAttention,true)
  // Cerrar el día pasa la venta a 'closed': sigue siendo una primera atención.
  data.service_logs.at(-1).status='closed'
  assert.equal((await readOwnerSetupCounts(clientFor(data).client,tenant.id,signal)).firstAttention,true)
})
for(const table of ['profiles','services_catalog','service_logs']) {
  await test('Read failure is not mistaken for empty data: '+table,async()=>{
    await assert.rejects(readOwnerSetupCounts(clientFor(seed,table).client,tenant.id,signal))
  })
}
await test('Missing counts are not mistaken for zero',async()=>{
  await assert.rejects(readOwnerSetupCounts(clientFor(seed,'',true).client,tenant.id,signal))
})
await test('Missing tenant is rejected before querying',async()=>{
  const {client,requests}=clientFor(seed)
  await assert.rejects(readOwnerSetupCounts(client,'',signal))
  assert.equal(requests.length,0)
})
await test('Cancelled requests reject instead of showing wrong readiness',async()=>{
  const c=new AbortController(); c.abort()
  await assert.rejects(readOwnerSetupCounts(clientFor(seed).client,tenant.id,c.signal))
})
console.log('Owner setup:',passed,'scenarios passed')
