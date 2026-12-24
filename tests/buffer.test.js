const test=require('node:test')
const assert=require('node:assert/strict')
const createBuffer=require('../server/roomBuffer')

function room(t,elapsed=()=>0){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000})
  const state={autoWait:true,status:'playing',currentTime:4,revision:0}
  const sockets=new Set(['a','b'])
  const actions=[]
  const io={sockets:{adapter:{rooms:new Map([['room:1',sockets]])}},
    to:()=>({emit:(event,data)=>actions.push(data.action)})}
  const db={prepare:()=>({run:()=>{}})}
  const buffer=createBuffer(io,db,new Map([[1,state]]),(s,action)=>({currentTime:s.currentTime+elapsed(),action}))
  function beat(id,ready,currentTime=4,revision=state.revision,serverTime){
    const socket={id,rooms:new Set(['room:1']),to:()=>({emit(){}})}
    buffer.report(socket,{userId:id==='a'?1:2},{roomId:1,revision,serverTime,currentTime,ready,isBuffering:!ready})
  }
  beat('b',false)
  assert.equal(state.status,'paused')
  return {beat,actions,buffer,state,sockets}
}

test('同步等待超过 30 秒，恢复后需两端最新确认且只续播一次',t=>{
  const {beat,actions,state}=room(t)
  const held=state.revision
  for(let i=0;i<4;i++){
    t.mock.timers.tick(10000)
    beat('a',true)
    beat('b',false)
  }
  beat('a',true,4.46)
  beat('b',true)
  assert.deepEqual(actions,['wait'])
  beat('a',true,4.01)
  beat('a',true,4,held)
  beat('b',false,4,held)
  assert.deepEqual(actions,['wait','resume'])
  assert.equal(state.status,'playing')
})

test('陈旧就绪回报不能代替新确认，失联超时后保持暂停',t=>{
  const {beat,actions,state}=room(t)
  const held=state.revision
  beat('a',true)
  t.mock.timers.tick(16000)
  beat('b',true)
  assert.deepEqual(actions,['wait'])
  t.mock.timers.tick(14000)
  beat('a',true,4,held)
  beat('b',true,4,held)
  assert.deepEqual(actions,['wait','timeout'])
  assert.equal(state.status,'paused')
})

test('持续上报但无法缓冲时，两分钟后停止自动续播',t=>{
  const {beat,actions}=room(t)
  for(let i=0;i<12;i++){
    beat('a',true)
    beat('b',false)
    t.mock.timers.tick(10000)
  }
  assert.deepEqual(actions,['wait','timeout'])
})

test('等待期间重新校准进度，避免跨越未加载区间或将未解码的画面判为就绪',async()=>{
  const {recovery}=await import('../web/src/components/VideoPlayer/recovery.mjs')
  const ranges=[[0,4],[4.04,12]]
  const video={currentTime:4.46,paused:true,duration:48,readyState:4,
    buffered:{length:2,start:i=>ranges[i][0],end:i=>ranges[i][1]}}
  assert.deepEqual(recovery(video,4,1000),{ready:false,seek:4})
  video.currentTime=3.94
  assert.equal(recovery(video,3.94,1000).ready,false)
  const next=recovery(video,3.94,1000).seek
  assert.ok(next>4.04 && next<4.2)
  assert.equal(recovery({...video,currentTime:next},3.94,1000).ready,true)
  ranges[1][0]=5
  assert.deepEqual(recovery(video,3.94,4000),{ready:false})
  video.currentTime=2
  assert.equal(recovery(video,2,100).ready,false)
  assert.equal(recovery(video,2,3500).ready,true)
  for(const flags of [{seeking:true},{error:{}},{paused:false},{ended:true}])
    assert.equal(recovery({...video,...flags},2,3500).ready,false)
})

test('长暂停后已下载但未解码时仅尝试两次本地唤醒',async()=>{
  const {recovery}=await import('../web/src/components/VideoPlayer/recovery.mjs')
  const video={currentTime:4,paused:true,duration:48,readyState:2,
    buffered:{length:1,start:()=>0,end:()=>16}}
  const first=recovery(video,4,32000)
  assert.equal(first.ready,false)
  assert.equal(first.wake,true)
  assert.ok(first.seek>4 && first.seek<4.3)
  video.currentTime=first.seek
  const second=recovery(video,4,34000,1)
  assert.equal(second.wake,true)
  assert.ok(second.seek>first.seek && second.seek<4.3)
  video.currentTime=second.seek
  assert.deepEqual(recovery(video,4,36000,2),{ready:false})
  video.readyState=4
  assert.deepEqual(recovery(video,4,37000,2),{ready:true})
})

test('缓冲期间更换连接时，按新连接加入时间计算心跳超时',t=>{
  const {sockets,buffer,beat,actions}=room(t)
  beat('a',true)
  t.mock.timers.tick(29900)
  beat('a',true)
  sockets.delete('b')
  sockets.add('b2')
  buffer.joined(1,'b2')
  t.mock.timers.tick(1000)
  assert.deepEqual(actions,['wait'])
  beat('b2',true)
  assert.deepEqual(actions,['wait','resume'])
})

test('缓冲回报延迟时保留停顿位置，拒绝过期报文和上次拖动前的位置',t=>{
  let lag=0
  const {beat,state,actions}=room(t,()=>lag)
  beat('a',true)
  beat('b',true)
  const revision=state.revision
  const old=Date.now()
  t.mock.timers.tick(5000)
  lag=5
  beat('b',false,4,revision,old)
  beat('b',false,2,revision,Date.now())
  lag=9
  beat('b',false,4,revision,Date.now())
  assert.deepEqual(actions,['wait','resume'])
  lag=5
  beat('b',false,4,revision,Date.now())
  assert.deepEqual(actions,['wait','resume','wait'])
  assert.equal(state.currentTime,4)
  lag=0
  beat('a',true)
  beat('b',true)
  assert.deepEqual(actions,['wait','resume','wait','resume'])
})
