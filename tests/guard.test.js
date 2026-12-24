const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const jwt=require('../server/node_modules/jsonwebtoken')
const express=require('../server/node_modules/express')
test('在用视频后台删除可恢复，清空被拦截，分页稳定',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soul-guard-'))
  Object.assign(process.env,{DB_PATH:dir+'/db',UPLOAD_DIR:dir+'/uploads',STREAM_DIR:dir+'/streams',MEDIA_DIR:dir+'/media',JWT_SECRET:require('node:crypto').randomUUID()})
  const db=require('../server/db')
  db.init()
  const d=db.getDb()
  d.exec("INSERT INTO users(username,password,role) VALUES ('demo','local','admin')")
  for(let i=1;i<=26;i++)d.prepare("INSERT INTO videos(title,folder_id,owner_id,status) VALUES(?,1,1,'ready')").run('video'+i)
  d.exec("INSERT INTO rooms(name,video_id,owner_id,is_private,password) VALUES('demo',1,1,1,'private')")
  const app=express()
  app.use(express.json())
  app.use('/videos',require('../server/routes/videos'))
  app.use('/admin',require('../server/routes/admin'))
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>{server.close();d.close();fs.rmSync(dir,{recursive:true})})
  await new Promise(done=>server.once('listening',done))
  const file=dir+'/uploads/1/original.mp4'
  fs.mkdirSync(dir+'/uploads/1')
  fs.writeFileSync(file,'saved')
  const call=(path,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+path,{
    method,headers:{authorization:'Bearer '+jwt.sign({userId:1},process.env.JWT_SECRET),'content-type':'application/json'},body:JSON.stringify(body)})
  const pages=await Promise.all([1,2].map(n=>call('/videos?folderId=1&page='+n).then(res=>res.json())))
  assert.equal(new Set(pages.flatMap(p=>p.videos.map(v=>v.id))).size,26)
  const adminRooms=await (await call('/admin/rooms')).json()
  assert.equal('password' in adminRooms.rooms[0],false)
  const adminVideos=await (await call('/admin/videos')).json()
  assert.equal('file_path' in adminVideos.videos[0],false)
  assert.equal('hls_path' in adminVideos.videos[0],false)
  assert.equal((await call('/admin/videos/1','DELETE')).status,200)
  const videos=(await (await call('/videos/folders')).json()).trash
  assert.equal(videos[0].id,1)
  assert.equal((await call('/videos/folders/purge','POST',{folders:[],videos})).status,409)
  assert.equal((await call('/videos/1/restore','POST')).status,200)
  assert.equal(fs.readFileSync(file,'utf8'),'saved')

  // Removing an imported film only removes its reference and managed cache.
  fs.mkdirSync(dir+'/media')
  fs.writeFileSync(dir+'/media/film.mkv','original')
  fs.writeFileSync(dir+'/media/film.srt','subtitle')
  d.exec(`CREATE TABLE disk_sources(video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE, source TEXT);
    INSERT INTO disk_sources VALUES(2,'film.mkv');
    INSERT INTO watch_history VALUES(1,2,100,1000)`)
  assert.equal((await call('/admin/videos/2','DELETE')).status,200)
  const trash=(await (await call('/videos/folders')).json()).trash
  assert.equal((await call('/videos/folders/purge','POST',{folders:[],videos:trash})).status,200)
  assert.equal(d.prepare('SELECT * FROM disk_sources WHERE video_id=2').get(),undefined)
  assert.equal(d.prepare('SELECT * FROM watch_history WHERE video_id=2').get(),undefined)
  assert.equal(fs.readFileSync(dir+'/media/film.mkv','utf8'),'original')
  assert.equal(fs.readFileSync(dir+'/media/film.srt','utf8'),'subtitle')

  // Reject rewrites and retain pending chunks when client metadata disagrees.
  assert.equal((await call('/videos/1/finalize','POST',{})).status,404)
  const pending=await (await call('/videos','POST',{title:'pending'})).json()
  const part=path.join(dir,'uploads',String(pending.id),'chunk_0')
  fs.writeFileSync(part,'data')
  for (const body of [{totalChunks:2,size:4},{totalChunks:1,size:5}]) {
    assert.equal((await call('/videos/'+pending.id+'/finalize','POST',body)).status,400)
    assert.equal(fs.readFileSync(part,'utf8'),'data')
    assert.equal(fs.existsSync(path.join(path.dirname(part),'original.mp4')),false)
  }
})
