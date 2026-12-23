const test=require('node:test')
const assert=require('node:assert/strict')
const Load=require('../server/transcodeLoad')
function pair(low='standard'){
  const load=new Load(8)
  load.request('a','high',0)
  load.request('b',low,0)
  return load
}
test('同一分片两次慢转码仅算一次，持续变慢优先共享标准，继续过载降流畅',()=>{
  const l=pair()
  l.record(1,3300,3300,0)
  l.record(1,4100,4100,0)
  l.record(2,1800,6000,0)
  assert.equal(l.cap,null)
  l.record(3,3500,9500,0)
  assert.equal(l.request('a','high',9500),'standard')
  assert.equal(l.request('b','standard',9500),'standard')
  l.record(4,4400,10000,0)
  l.record(5,4300,12000,1)
  assert.equal(l.cap,'standard')
  l.record(6,4500,16500,1)
  assert.equal(l.cap,'smooth')
})
test('单端切档、预读和不同影片不触发双路降级',()=>{
  const l=new Load(9)
  for(let i=0;i<4;i++){
    l.request('a',i%2?'high':'standard',i*4000)
    l.request('b','smooth',i*4000,true)
    l.record(i,4500,i*4000+4500,0)
  }
  const dual=pair()
  dual.record(1,4200,4200,0)
  dual.record(2,4300,8500,0)
  assert.equal(dual.cap,'smooth')
  assert.equal(l.cap,null)
})
test('实际分片持续健康 60 秒恢复，慢分片重置恢复计时',()=>{
  const l=pair('smooth')
  l.record(1,3300,3300,0)
  l.record(2,3500,6800,0)
  assert.equal(l.request('a','high',7000),'smooth')
  for(let i=0;i<=18;i++){
    const t=8000+i*4000
    l.request('a','high',t)
    l.request('b','smooth',t)
    l.record(3+i,i===2?3100:1900,t,1)
    if(i<18)assert.equal(l.cap,'smooth')
  }
  assert.equal(l.request('a','high',80500),'high')
  assert.equal(l.cap,null)
})
