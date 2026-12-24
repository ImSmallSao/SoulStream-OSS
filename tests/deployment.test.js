const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {once} = require('node:events')
const {spawn,execFileSync} = require('node:child_process')
const {randomUUID} = require('node:crypto')

test('空库初始化、改密、分片合并、重启、子目录和代理', {timeout:30000}, async t=>{
  const dir = fs.mkdtempSync('/tmp/soul-boot-')
  const base = '/cinema'
  let proc
  async function stop(){
    if (!proc || proc.exitCode!==null || proc.signalCode) return
    const exit = once(proc,'exit')
    proc.kill()
    await exit
  }
  t.after(async()=>{await stop(); fs.rmSync(dir,{recursive:true,force:true})})
  async function start(prefix, strip){
    proc=spawn(process.execPath,[__dirname+'/../server/server.js'],{
      env:{PATH:process.env.PATH,PORT:'39179',NODE_ENV:'test',DATA_DIR:dir,BASE_PATH:prefix,
        PROXY_STRIPS_PREFIX:String(strip),HW_ACCEL:'cpu'},stdio:['ignore','pipe','inherit']
    })
    for await(const b of proc.stdout.iterator({destroyOnReturn:false})) if(b.toString().includes('Server Running')) return
    throw Error('startup failed')
  }
  const origin='http://127.0.0.1:39179'
  const url=origin+base
  await start(base,false)
  assert.equal((await fetch(url+'/api/health')).status,200)
  assert.equal((await fetch(origin+'/api/health')).status,404)
  assert.equal((await fetch(url+'/api/videos')).status,401)
  assert.equal((await fetch(url+'/streams/1/poster.jpg')).status,401)
  assert.equal((await fetch(url+'/socket.io/?EIO=4&transport=polling')).status,200)
  const file=dir+'/initial-admin.txt'
  assert.equal(fs.statSync(file).mode & 0o777,0o600)
  const password=fs.readFileSync(file,'utf8').trim()
  const post=(route,body,token)=>fetch(url+'/api/'+route,{method:'POST',
    headers:{'Content-Type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)})
  const login=await (await post('auth/login',{username:'admin',password})).json()
  assert.ok(login.user.mustChangePassword)
  const token=login.token
  const change=await post('auth/change-password',{oldPassword:password,newPassword:randomUUID()},token)
  assert.equal(change.status,200)
  const manifest=await fetch(url+'/streams/1/subtitles/index.json',{headers:{authorization:'Bearer '+token}})
  assert.equal(manifest.status,200)
  assert.match(manifest.headers.get('set-cookie'),/Path=\/cinema\/streams\//)
  assert.ok(!fs.existsSync(file))
  const {id}=await (await post('videos',{title:'test'},token)).json()
  const movie=dir+'/test.mp4'
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=160x90:d=1','-c:v','libx264',movie])
  const bytes=fs.readFileSync(movie)
  for(const [i,chunk] of [bytes.subarray(0,100),bytes.subarray(100)].entries()){
    const form=new FormData()
    form.append('chunkIndex',String(i))
    form.append('originalName','test.mp4')
    form.append('chunk',new Blob([chunk]))
    const res=await fetch(url+'/api/videos/'+id+'/chunk',{method:'POST',body:form,headers:{authorization:'Bearer '+token}})
    assert.equal(res.status,200)
  }
  assert.equal((await post('videos/'+id+'/finalize',{totalChunks:3,size:bytes.length},token)).status,400)
  assert.ok(fs.existsSync(dir+'/uploads/'+id+'/chunk_0'))
  assert.equal((await post('videos/'+id+'/finalize',{totalChunks:2,size:bytes.length},token)).status,200)
  assert.deepEqual(fs.readFileSync(dir+'/uploads/'+id+'/original.mp4'),bytes)
  await stop()
  // Model a shutdown after the merged original was committed, mid-probe.
  const Database=require('../server/node_modules/better-sqlite3')
  const db=new Database(dir+'/database.sqlite')
  db.prepare("UPDATE videos SET status='processing',duration=NULL WHERE id=?").run(id)
  const missing=db.prepare("INSERT INTO videos(title,status,owner_id) VALUES ('missing','processing',1)").run().lastInsertRowid
  db.close()
  const get=route=>fetch(origin+'/api/'+route,{headers:{authorization:'Bearer '+token}}).then(r=>r.json())
  for (const prefix of [base,'/']){
    await start(prefix,true)
    assert.equal((await fetch(origin+'/api/auth/me',{headers:{authorization:'Bearer '+token}})).status,200)
    assert.ok(!fs.existsSync(file))
    for(let n=0;n<100 && (await get('live-status')).importing;n++)
      await new Promise(done=>setTimeout(done,50))
    const ready=(await get('videos/'+id)).video
    assert.equal(ready.status,'ready')
    assert.ok(ready.duration>0)
    assert.equal((await get('videos/'+missing)).video.status,'error')
    assert.equal((await get('live-status')).importing,0)
    await stop()
  }
})
