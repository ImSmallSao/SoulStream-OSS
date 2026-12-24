for (const key of ['FFMPEG_DIR','LIVE_CACHE_MIB','LIVE_MAX_WORKERS','LIVE_PREFETCH_SECONDS']) delete process.env[key]
const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const {execFileSync}=require('node:child_process')
const fs=require('node:fs')
process.env.HW_ACCEL='cpu'
const live=require('../server/live')
const encoder=require('../server/liveEncoder')
const meta={key:'rev-1',videoId:1,room:1,tier:'standard',duration:200,managed:true,
  stream:{width:320,height:180,avg_frame_rate:'24/1'}}
async function fetchPart(open,id,index,args={}){
  const r=Object.assign(new EventEmitter(),{req:{method:'GET'},
    set(name,value){this[name]=value},get(name){return this[name]},type(){return this},
    send(bytes){this.bytes=bytes;this.writableFinished=true;this.emit('close')},
    sendStatus(code){this.status=code;this.emit('close')}})
  await live.segment(open,{...meta,client:id,...args},index,r)
  return r
}
async function until(f){
  for(let i=0;i<120;i++){
    if(f())return
    await delay(30)
  }
  assert.fail('等待状态超时')
}

test('双路占满时新请求排队，相同任务共享，房间空时停止未完成任务',async t=>{
  let opens=0,closed=0
  const open=()=>{opens++;return {close(){closed++}}}
  const finish=[]
  t.mock.method(encoder,'run',async(file,job,deliver)=>{
    await new Promise(done=>{
      finish.push(()=>{deliver(0,Buffer.from('ok'));done()})
      job.child={kill:done}
    })
  })
  t.after(()=>live.releaseRoom(1))
  const requests=[fetchPart(open,'a',0),fetchPart(open,'b',8),
    fetchPart(open,'c',14),fetchPart(open,'d',14)]
  assert.equal(opens,2)
  assert.equal(live.status().queue,1)
  finish[0]()
  await until(()=>opens===3)
  assert.equal(live.status().active.length,2)
  finish[2]()
  live.releaseRoom(1,true)
  live.releaseRoom(1)
  const [a,b,c,d]=await Promise.all(requests)
  assert.equal(a.bytes.toString(),'ok')
  assert.equal(b.status,503)
  assert.deepEqual(c.bytes,d.bytes)
  assert.equal(d['X-Stream-Mode'],'shared')
  assert.equal(closed,opens)
  assert.equal(live.status().queue,0)
  assert.equal(live.status().active.length,0)
})

test('真实编码只差一段时仍预生成一次，命中后停播不会继续生成',async t=>{
  const dir=fs.mkdtempSync('/tmp/soul-window-')
  t.after(()=>{live.releaseRoom(1);fs.rmSync(dir,{recursive:true})})
  const input=dir+'/clip.mp4'
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=320x180:r=24','-t','8','-c:v','libx264','-preset','ultrafast',input])
  let opened=0
  const open=()=>{opened++;return {input,close(){}}}
  const opts={key:'short',duration:8}
  await fetchPart(open,'viewer',0,opts)
  const previous=live.status().prepared
  live.heartbeat('viewer',1,{buffer:4},0,false)
  await until(()=>live.status().prepared>previous)
  const hit=await fetchPart(open,'viewer',1,opts)
  assert.equal(hit['X-Stream-Mode'],'cache')
  assert.equal(hit['X-Stream-Encode-Ms'],'0')
  live.releaseRoom(1,true)
  await delay(650)
  assert.equal(opened,2)
  assert.equal(live.status().active.length,0)
})

test('收到原片心跳或房间不匹配时不再预生成实时版',async t=>{
  let opens=0
  t.mock.method(encoder,'run',async(file,job,deliver)=>deliver(0,Buffer.from('a')))
  await fetchPart(()=>{opens++;return {close(){}}},'v',1,{key:'direct'})
  live.heartbeat('v',2,{buffer:5},0,false)
  await delay(550)
  live.heartbeat('v',1,{tier:'source'},0,false)
  await delay(550)
  assert.equal(opens,1)
})
