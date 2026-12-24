const test=require('node:test')
const assert=require('node:assert/strict')
const policies=import('../web/src/components/VideoPlayer/recovery.mjs')
const adaptive=import('../web/src/components/VideoPlayer/adaptive.mjs')
const hold=revision=>({action:'wait',status:'paused',waitingFor:1,revision})

test('同一轮只计一次，反复卡顿提高续播门槛，对端等待和主动暂停不增加本机门槛',async()=>{
  const {waitPolicy}=await policies
  const target=waitPolicy()
  assert.equal(target(hold(1),0,0,true,true),3.8)
  assert.equal(target(hold(1),500,0,true,true),3.8)
  assert.equal(target(hold(2),10000,0,false,true),3.8)
  assert.equal(target(hold(3),20000,0,true,false),6)
  assert.equal(target(hold(4),30000,0,true,true),11.5)
  assert.equal(target(hold(5),31000,0,false,true),3.8)
  assert.equal(target(hold(6),100000,0,true,true),3.8)
  assert.equal(target(hold(7),110000,0,true,true),7.5)
  target({action:'pause',status:'paused'},120000,0,false,true)
  assert.equal(target(hold(8),121000,0,true,true),3.8)
})

test('下载很晚才完成时预留续播缓冲，遇到解码器缓存上限时有界回落',async()=>{
  const {waitPolicy,recovery}=await policies
  const target=waitPolicy()
  target(hold(1),0,0,true,true)
  target(hold(2),5000,0,true,true)
  assert.equal(target(hold(3),10000,0,true,true),11.5)
  assert.equal(target(hold(3),39000,2,true,true),11.5)
  assert.equal(target(hold(3),45000,2,true,true),3)
  const reserve=target(hold(3),49000,2,true,true)
  assert.equal(reserve,1.5)
  const video={currentTime:6,paused:true,duration:56,readyState:4,
    buffered:{length:1,start:()=>4,end:()=>8}}
  assert.equal(recovery(video,6,39000,0,reserve).ready,true)
  assert.equal(recovery(video,6,39000,0,11.5).ready,false)
  assert.equal(recovery({...video,duration:8},6,100,0,11.5).ready,true)
  assert.equal(recovery({...video,readyState:2},6,39000,0,reserve).ready,false)
  const moved={...hold(4),action:'seek'}
  assert.equal(target(moved,51000,2,true,true),3.8)
  assert.equal(target(moved,61000,2,true,true),1.5)
})

test('首字节延迟与实际下载分开处理，定位只慢一次保留档位',async()=>{
  const {controller}=await adaptive
  const choose=controller()
  const sample={elapsed:7,buffer:0,download:.2,mbps:35}
  assert.equal(choose({...sample,now:0,locating:true}),1)
  assert.deepEqual(choose.status(0),{tier:'standard',constrained:false,cause:'unknown'})
  assert.equal(choose({...sample,now:4000,encode:6.7}),1)
  assert.equal(choose.status(4000).cause,'encode')
  assert.equal(choose({...sample,now:8000,encode:6.7}),0)
  assert.equal(choose.status(8000).constrained,false)
  const local=controller()
  assert.equal(local({...sample,now:0,locating:true,download:4.7,mbps:4}),0)
  assert.deepEqual(local.status(0),{tier:'smooth',constrained:true,cause:'network'})
  const decoder=controller()
  assert.equal(decoder({...sample,now:0,elapsed:2,dropped:true}),0)
  assert.deepEqual(decoder.status(0),{tier:'smooth',constrained:false,cause:'decode'})
})

test('一分钟内反复弱网延后升档，暂停时不能累计稳定时间',async()=>{
  const {controller}=await adaptive
  const choose=controller()
  const slow={buffer:3,elapsed:6,download:4.5,mbps:3}
  const good={buffer:15,elapsed:1,download:.5,mbps:25}
  choose({...slow,now:0})
  choose({...slow,now:5000})
  assert.equal(choose({...good,now:9000}),0)
  assert.equal(choose({...good,now:39000}),0)
  assert.equal(choose({...good,now:61000,paused:true}),0)
  assert.equal(choose({...good,now:62000}),0)
  assert.equal(choose({...good,now:92000}),1)
})

test('同步等待时 HLS 继续预缓冲，切为手动暂停时无需第二个 pause 事件',async()=>{
  const {monitor}=await adaptive
  const video=new EventTarget()
  video.paused=true
  const callbacks={}
  const hls={config:{},on:(name,fn)=>{callbacks[name]=fn}}
  const events={FRAG_LOADED:'load',DESTROYING:'destroy'}
  let waiting=true,metrics
  const read=monitor(hls,video,events,()=>{},m=>{metrics=m},()=>waiting)
  assert.equal(hls.config.maxMaxBufferLength,24)
  callbacks.load('load',{frag:{type:'main',duration:4,level:1,
    stats:{loaded:2000000,loading:{start:0,first:7500,end:7800}}},
    networkDetails:{getResponseHeader:key=>({'X-Stream-Encode-Ms':'5500','X-Stream-Mode':'shared'})[key]}})
  assert.equal(read().tier,'standard')
  assert.equal(metrics.encode,'5.50')
  assert.equal(metrics.download,'0.30')
  assert.equal(metrics.ttfb,'7.50')
  waiting=false
  read()
  assert.equal(hls.config.maxBufferLength,8)
  assert.equal(hls.config.maxMaxBufferLength,12)
  waiting=true
  callbacks.load('load',{frag:{type:'main',duration:4,level:1,
    stats:{loaded:2000000,loading:{start:0,first:100,end:6000}}}})
  assert.equal(read().constrained,true)
  assert.equal(hls.config.maxBufferLength,28)
  assert.equal(hls.config.maxMaxBufferLength,36)
  callbacks.destroy()
})

test('流畅档刚好能播时保留弱网缓存，避免恢复普通窗口后再次卡顿',async()=>{
  const {controller}=await adaptive
  const choose=controller()
  const sample={elapsed:2.6,download:2.5,mbps:4.3,buffer:21}
  for(let now=0;now<=80000;now+=4000)assert.equal(choose({...sample,now}),0)
  assert.equal(choose.status(80000).constrained,true)
})

test('慢速连接只调整首档，缺少网络提示时默认标准，后续按实测恢复',async()=>{
  const {controller,startingLevel}=await adaptive
  assert.equal(startingLevel(),1)
  assert.equal(startingLevel({downlink:0}),1)
  assert.equal(startingLevel({downlink:12}),1)
  assert.equal(startingLevel({downlink:4.3}),0)
  assert.equal(startingLevel({saveData:true}),0)
  const choose=controller(0)
  const good={buffer:15,elapsed:1,download:.5,mbps:25}
  assert.equal(choose({...good,now:0}),0)
  assert.equal(choose({...good,now:30000}),1)
})
