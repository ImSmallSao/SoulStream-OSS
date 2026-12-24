const test = require('node:test')
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const fs = require('node:fs')
const {io} = require('../web/node_modules/socket.io-client')
const jwt = require('../server/node_modules/jsonwebtoken')
const event = (socket, name) => new Promise(resolve => socket.once(name, resolve))

test('双人私密房间同步', {timeout:55000}, async t => {
  const dir = fs.mkdtempSync('/tmp/soul-test-')
  process.env.DB_PATH = dir + '/db'
  fs.mkdirSync(dir+'/uploads/1',{recursive:true})
  const file=dir+'/uploads/1/original.mp4'
  require('node:child_process').execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=160x90:d=1','-c:v','libx264',file])
  const db = require('../server/db')
  db.init()
  db.getDb().exec(`INSERT INTO users(username,password) VALUES ('a','a'),('b','b');
    INSERT INTO videos(title) VALUES ('demo');
    INSERT INTO rooms(name,video_id,owner_id,is_private,password) VALUES ('test',1,1,1,'abc');
    INSERT INTO room_members(room_id,user_id,socket_id,is_online) VALUES (1,1,'stale',1),(1,2,NULL,0);`)
  const secret = require('node:crypto').randomUUID()
  const proc = spawn(process.execPath,[__dirname+'/../server/server.js'],{env:{PATH:process.env.PATH,DB_PATH:process.env.DB_PATH,HW_ACCEL:'cpu',NODE_ENV:'test',DATA_DIR:dir,MEDIA_DIR:dir+'/media',UPLOAD_DIR:dir+'/uploads',STREAM_DIR:dir+'/streams',IMPORT_DIR:'',JWT_SECRET:secret,PORT:'39178',HOST:'127.0.0.1'},stdio:['ignore','pipe','inherit']})
  t.after(()=>{ proc.kill(); db.getDb().close(); fs.rmSync(dir,{recursive:true}) })
  await new Promise(resolve=>proc.stdout.on('data',b=>{if(b.toString().includes('Server Running'))resolve()}))
  function client(userId){
    const socket=io('http://127.0.0.1:39178',{auth:{token:jwt.sign({userId},secret)},forceNew:true})
    t.after(()=>{socket.disconnect()})
    return socket
  }
  assert.equal(db.getDb().prepare('SELECT count(*) n FROM room_members WHERE is_online=1').get().n,0)
  const host=client(1), guest=client(2)
  async function join(socket,password,name='room:state'){
    const result=event(socket,name)
    socket.emit('room:join',{roomId:1,password})
    return result
  }
  const endpoint='http://127.0.0.1:39178/api/original/1'
  const access=userId=>fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+jwt.sign({userId},secret)}})
  assert.equal((await access(2)).status,403)
  const old=client(1)
  const first=await join(old)
  assert.equal(first.isHost,true)
  assert.deepEqual(first.members.map(m=>m.user_id),[1])
  assert.ok(!('socket_id' in first.members[0]))
  const replaced=event(old,'room:replaced')
  assert.equal((await join(host)).isHost,true)
  assert.equal((await replaced).roomId,1)
  old.emit('room:leave',{roomId:1})
  old.disconnect()
  const grant=await access(1)
  assert.equal(grant.status,200)
  const cookie=grant.headers.get('set-cookie').split(';')[0]
  const read=()=>fetch(endpoint+'/play',{headers:{cookie,range:'bytes=5-18'}})
  assert.equal((await fetch(endpoint+'/play')).status,403)
  const liveFetch=part=>fetch(endpoint+'/'+part,{headers:{cookie}})
  assert.equal((await fetch(endpoint+'/auto.m3u8')).status,403)
  assert.equal((await fetch(endpoint+'/pgs-6-0.sup')).status,403)
  assert.equal((await liveFetch('pgs-6-0.sup')).status,404)
  const master=await (await liveFetch('auto.m3u8')).text()
  for(const tier of ['smooth','standard','high']){
    assert.ok(master.includes(tier+'.m3u8'))
    assert.ok((await (await liveFetch(tier+'.m3u8')).text()).includes(tier+'-0.ts'))
  }
  assert.equal((await liveFetch('other-0.ts')).status,404)
  assert.match(await (await liveFetch('stream.m3u8')).text(),/0\.ts/)
  const segments=await Promise.all([liveFetch('0.ts'),liveFetch('0.ts')])
  assert.equal(segments[0].status,200)
  assert.deepEqual(Buffer.from(await segments[0].arrayBuffer()),Buffer.from(await segments[1].arrayBuffer()))
  assert.equal((await liveFetch('1.ts')).status,404)
  const chunk=await read()
  assert.equal(chunk.status,206)
  assert.deepEqual(Buffer.from(await chunk.arrayBuffer()),fs.readFileSync(file).subarray(5,19))
  assert.equal((await join(guest,'bad','error')).code,'WRONG_PASSWORD')
  async function control(action,currentTime,receiver){
    const result=event(receiver,'player:sync')
    host.emit('player:action',{roomId:1,action,currentTime})
    assert.equal((await result).action,action)
  }
  await control('play',30,host)
  await new Promise(r=>setTimeout(r,400))
  const initial=await join(guest,'abc')
  assert.ok(initial.currentTime>=30.35)
  const beat=(s,revision,ready,currentTime=30.2)=>s.emit('player:heartbeat',{roomId:1,currentTime,revision,isBuffering:!ready,ready})
  const held=event(host,'player:sync')
  beat(guest,initial.revision,false)
  const waiting=await held
  assert.equal(waiting.waitingFor,2)
  assert.equal(waiting.status,'paused')
  assert.equal(waiting.currentTime,30.2)
  const resumed=event(host,'player:sync')
  beat(guest,waiting.revision,true)
  beat(host,waiting.revision,true)
  const running=await resumed
  assert.equal(running.action,'resume')
  const second=event(host,'player:sync')
  beat(guest,running.revision,false)
  const revision=(await second).revision
  // Seeking during a stall must invalidate old confirmations but retain auto-resume.
  const movedHold=event(host,'player:sync')
  host.emit('player:action',{roomId:1,action:'seek',currentTime:64})
  const seekHold=await movedHold
  assert.equal(seekHold.action,'seek')
  assert.equal(seekHold.currentTime,64)
  assert.equal(seekHold.waitingFor,2)
  assert.ok(seekHold.revision>revision)
  beat(host,revision,true,64)
  beat(guest,revision,true,64)
  const refresh=event(host,'player:sync')
  host.emit('player:snapshot',{roomId:1})
  const snapshot=await refresh
  assert.equal(snapshot.action,'refresh')
  assert.equal(snapshot.revision,seekHold.revision)
  assert.equal(snapshot.waitingFor,2)
  const newResume=event(host,'player:sync')
  beat(host,seekHold.revision,true,64)
  beat(guest,seekHold.revision,true,64)
  const atTarget=await newResume
  assert.equal(atTarget.action,'resume')
  assert.ok(atTarget.currentTime>=64 && atTarget.currentTime<64.05) // snapshot includes the running clock
  const third=event(host,'player:sync')
  beat(guest,atTarget.revision,false,64)
  const pausedRevision=(await third).revision
  await control('pause',64,host)
  beat(host,pausedRevision,true,64)
  beat(guest,pausedRevision,true,64)
  assert.equal((await join(guest,'abc')).status,'paused')
  await control('seek',81,guest)
  await control('pause',82,guest)
  async function denied(name,data){
    const error=event(guest,'error')
    guest.emit(name,{roomId:1,...data})
    assert.equal((await error).code,'NOT_HOST')
  }
  const permission=async allowed=>{
    const updated=event(guest,'room:seek-permission')
    host.emit('room:seek-permission',{roomId:1,allowed})
    assert.equal((await updated).allowed,allowed)
  }
  await denied('player:action',{action:'seek',currentTime:15})
  await denied('room:seek-permission',{allowed:true})
  async function guestPlayback(action,expected){
    const received=event(host,'player:sync')
    guest.emit('player:action',{roomId:1,action,currentTime:9999})
    const result=await received
    assert.equal(result.action,action)
    assert.equal(result.triggeredBy,2)
    assert.ok(result.currentTime>=expected && result.currentTime<expected+2)
  }
  await guestPlayback('play',82)
  await guestPlayback('pause',82)
  await permission(true)
  const moved=event(host,'player:sync')
  guest.emit('player:action',{roomId:1,action:'seek',currentTime:61})
  assert.equal((await moved).currentTime,61)
  await guestPlayback('play',61)
  await guestPlayback('pause',61)
  guest.disconnect()
  await control('seek',44,host)
  guest.connect()
  const state=await join(guest,'abc')
  assert.equal(state.status,'paused')
  assert.equal(state.currentTime,44)
  assert.equal(state.allowSeek,true)
  await permission(false)
  await denied('player:action',{action:'seek',currentTime:15})
  const immediate=event(guest,'room:host_changed')
  const leave=event(guest,'room:member_leave')
  const start=Date.now()
  host.emit('room:leave',{roomId:1})
  await leave
  assert.equal((await immediate).newHostId,2)
  assert.ok(Date.now()-start<2000)
  assert.equal((await read()).status,403)
  const returned=await join(host,'abc')
  assert.equal(returned.isHost,false)
  assert.equal(returned.currentTime,44)
  const exitUrl='http://127.0.0.1:39178/api/rooms/1/leave'
  const viaHttp=event(host,'room:host_changed')
  assert.equal((await fetch(exitUrl,{method:'POST',headers:{authorization:'Bearer '+jwt.sign({userId:2},secret)}})).status,200)
  assert.equal((await viaHttp).newHostId,1)
  assert.equal((await join(guest,'abc')).isHost,false)
  const dropped=event(guest,'room:member_leave')
  host.disconnect()
  await dropped
  host.connect()
  assert.equal((await join(host)).isHost,true)
  const lost=event(guest,'room:member_leave')
  const takeover=event(guest,'room:host_changed')
  host.disconnect()
  await lost
  const since=Date.now()
  const owner=()=>db.getDb().prepare('SELECT owner_id FROM rooms WHERE id=1').get()?.owner_id
  await new Promise(r=>setTimeout(r,6000))
  assert.equal(owner(),1)
  assert.equal((await takeover).newHostId,2)
  assert.ok(Date.now()-since>=29500)
  assert.equal(owner(),2)
  guest.disconnect()
  await new Promise(r=>setTimeout(r,5500))
  assert.equal(owner(),undefined)
  assert.equal(db.getDb().prepare('SELECT count(*) n FROM room_members').get().n,0)
})
