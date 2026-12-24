const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
const {setTimeout:delay} = require('node:timers/promises')
const options = require('../server/liveOptions')

test('转码限制有默认值，接受关闭预取，非法配置会指出变量名', () => {
  assert.deepEqual(options({}), {capacity:2,maxBytes:224*1024**2,prefetchSeconds:88})
  assert.deepEqual(options({LIVE_MAX_WORKERS:'1',LIVE_CACHE_MIB:'32',LIVE_PREFETCH_SECONDS:'0'}),
    {capacity:1,maxBytes:32*1024**2,prefetchSeconds:0})
  for (const [key,value] of Object.entries({
    LIVE_MAX_WORKERS:'3', LIVE_CACHE_MIB:'31', LIVE_PREFETCH_SECONDS:'-1'
  })) assert.throws(()=>options({[key]:value}),new RegExp(key))
  for (const bad of ['0','1.5','bad']) assert.throws(()=>options({LIVE_MAX_WORKERS:bad}),/LIVE_MAX_WORKERS/)
})

test('低资源配置串行转码、合并相同请求，关闭预取后不多做分片', async t => {
  Object.assign(process.env,{LIVE_MAX_WORKERS:'1',LIVE_CACHE_MIB:'32',LIVE_PREFETCH_SECONDS:'0'})
  const encoder = require('../server/liveEncoder')
  const live = require('../server/live')
  const pending = []
  const counts = []
  t.after(()=>live.releaseRoom(1))
  t.mock.method(encoder,'run', (file, job, deliver) => new Promise(done=>{
    counts.push(job.count)
    pending.push(()=>{deliver(0,Buffer.alloc(1));done()})
  }))
  const request = async (client,index) => {
    const res=Object.assign(new EventEmitter(),{req:{method:'GET'},set(){},get(){},type(){return this},
      send(bytes){this.writableFinished=true;this.emit('close');return bytes}})
    return live.segment(()=>({close(){}}),{key:'fixture',room:1,videoId:1,managed:true,
      duration:90,starting:true,tier:'smooth',client},index,res)
  }
  const a = request('a',0), b = request('b',0), c = request('c',4)
  assert.equal(live.status().capacity,1)
  assert.equal(live.status().maxBytes,32*1024**2)
  assert.equal(live.status().queue,1)
  assert.deepEqual(counts,[1])
  pending.shift()()
  assert.equal(await a,await b)
  assert.deepEqual(counts,[1,1])
  pending.shift()()
  await c
  live.heartbeat('a',1,{buffer:4},0,false)
  const next=request('a',1)
  pending.shift()()
  await next
  await delay(650)
  assert.deepEqual(counts,[1,1,1])
  assert.equal(live.status().prepared,0)
})
