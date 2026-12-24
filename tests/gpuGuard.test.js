const test=require('node:test')
const assert=require('node:assert/strict')
const GpuGuard=require('../server/gpuGuard')

test('核显故障后等待 30 秒，同一时刻只放行一次恢复探测',()=>{
  const guard=new GpuGuard()
  const first=guard.start(0)
  assert.equal(first.probe,false)
  guard.failure(first,100,'timeout')
  assert.deepEqual(guard.status(100),{state:'cooldown',cooldownSeconds:30,failures:1,
    timeouts:1,consecutive:1,lastReason:'timeout',active:0,probes:0,recoveries:0})
  assert.equal(guard.status(30099).cooldownSeconds,1)
  assert.equal(guard.start(30099),null)
  assert.equal(guard.status(30100).state,'ready')
  assert.equal(guard.available(30100),true)
  const probe=guard.start(30100)
  assert.equal(probe.probe,true)
  assert.equal(guard.start(30100),null)
  assert.equal(guard.status(30100).state,'probing')
  guard.success(probe,31000)
  assert.equal(guard.status(31000).state,'healthy')
  assert.equal(guard.status(31000).recoveries,1)
  assert.equal(guard.start(31000).probe,false)
  assert.equal(guard.start(31000).probe,false)
})

test('同轮多个任务退出只退避一次，迟到的成功、取消和失败不干扰恢复',()=>{
  const guard=new GpuGuard()
  const [a,b,c,d,e]=Array.from({length:5},()=>guard.start(0))
  guard.failure(a,20,'exit')
  guard.success(b,30)
  guard.failure(c,40,'timeout')
  assert.equal(guard.available(30019),false)
  const probe=guard.start(30020)
  guard.cancel(d,30021)
  guard.success(a,30022)
  assert.equal(guard.available(30022),false)
  guard.success(probe,30100)
  guard.failure(e,30101,'exit')
  assert.deepEqual(guard.status(30101),{state:'healthy',cooldownSeconds:0,failures:3,
    timeouts:1,consecutive:0,lastReason:'exit',active:0,probes:1,recoveries:1})
})

test('取消任务不算故障，取消探测后仍可重新探测，异常文本不会进入状态',()=>{
  const guard=new GpuGuard()
  const regular=guard.start(0)
  guard.cancel(regular,1)
  guard.failure(regular,2,'exit')
  assert.equal(guard.status(2).failures,0)
  guard.failure(guard.start(2),3,'ffmpeg failed for /private/media')
  const probe=guard.start(30003)
  guard.cancel(probe,30004)
  const retry=guard.start(30005)
  guard.success(probe,30006)
  guard.failure(null,30006,'timeout')
  guard.cancel({...retry},30007)
  assert.deepEqual(guard.status(30007),{state:'probing',cooldownSeconds:0,failures:1,
    timeouts:0,consecutive:1,lastReason:'error',active:1,probes:2,recoveries:0})
  guard.failure(retry,30008,'exit')
  assert.equal(guard.status(30008).cooldownSeconds,60)
})

test('探测反复失败退避封顶 4 分钟，健康恢复后下次故障从 30 秒开始',()=>{
  const guard=new GpuGuard()
  let now=0
  for(const delay of [30,60,120,240,240,240]){
    const job=guard.start(now)
    now+=10
    guard.failure(job,now,'error')
    assert.equal(guard.status(now).cooldownSeconds,delay)
    now+=delay*1000
    assert.equal(guard.start(now-1),null)
  }
  guard.success(guard.start(now),now+5)
  guard.failure(guard.start(now+6),now+7,'timeout')
  assert.equal(guard.status(now+7).cooldownSeconds,30)
})
