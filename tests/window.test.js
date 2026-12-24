const test=require('node:test')
const assert=require('node:assert/strict')
const {target,update,windowFor}=require('../server/playbackWindow')
const Load=require('../server/transcodeLoad')

test('预生成只跟随当前播放位置，起播、稳定、弱网、过载和过期各有限制',()=>{
  const load=new Load(2)
  const view=(now,weak=false,hold=false)=>signal=update(signal,{buffer:8,constrained:weak},now/1000,hold,now)
  let signal
  assert.equal(target(view(0),load,0),12)
  assert.equal(target(view(5000),load,5000),40)
  for(let t=10000;t<=30000;t+=5000)view(t)
  assert.equal(target(signal,load,30000),56)
  assert.equal(target(view(31000,true),load,31000),88)
  assert.equal(target(view(32000,false,true),load,32000),64)
  load.last={at:32000,ms:3100}
  assert.equal(target(signal,load,32000),12)
  assert.equal(target(signal,load,39000),0)
  load.last=null
  signal=update(signal,{buffer:Infinity,cause:'bogus'},100,false,33000)
  assert.equal(signal.buffer,0)
  assert.equal(signal.cause,'unknown')
  assert.equal(target(signal,load,33000),12)
})

test('播放器和服务器只合计连续可用时长，跳过已下载内容，不越过片尾',()=>{
  const signal=update(null,{buffer:8},64,false,0)
  const load=new Load(1)
  assert.deepEqual(windowFor(signal,load,0,200,()=>false),{goal:12,ahead:8,index:18,count:1})
  assert.equal(windowFor(signal,load,0,73,()=>false).count,1)
  const span=windowFor({...signal,at:5000},load,5000,200,n=>n===18 || n===20)
  assert.deepEqual(span,{goal:40,ahead:12,index:19,count:3})
  assert.equal(windowFor(signal,load,0,72,()=>true).count,0)
})

test('仅双档连续慢且缓存告急才提前合档，不重复计同一位置',()=>{
  const l=new Load(1)
  l.request('A','high',0)
  l.request('B','smooth',0)
  l.record(1,2700,2700,0)
  l.record(1,2900,2900,0)
  l.predict(3000,true)
  assert.equal(l.cap,null)
  l.record(2,2750,5650,0)
  l.predict(5700,false)
  assert.equal(l.cap,null)
  l.predict(5800,true)
  assert.equal(l.cap,'smooth')
  assert.equal(l.request('A','high',5900),'smooth')
})

test('提前准备上限覆盖弱网窗口，零值关闭预取',()=>{
  const signal={...update(null,{buffer:4,constrained:true},0,false,0),at:5000}
  const load=new Load(1)
  assert.deepEqual(windowFor(signal,load,5000,200,()=>false,8),{goal:8,ahead:4,index:1,count:1})
  assert.equal(windowFor(signal,load,5000,200,()=>false,0).count,0)
})
