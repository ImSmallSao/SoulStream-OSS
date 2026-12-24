const fs = require('node:fs')
const path = require('node:path')
const {spawn,execFile} = require('node:child_process')
const run = require('node:util').promisify(execFile)
const {randomBytes} = require('node:crypto')
const live=require('./live')
const pgs=require('./pgs')
const {authMiddleware,requireAdmin} = require('./middleware/auth')
const {inputFlags} = require('./renditions')

async function probe(input, options) {
  const {stdout}=await run('ffprobe',['-v','error',...inputFlags(input),...options,'-of','json',input],{timeout:15000})
  return JSON.parse(stdout)
}

function source(db,disk,videoId) {
  const ref=db.prepare('SELECT * FROM disk_sources WHERE video_id=?').get(videoId)
  if(ref) return disk.pin(ref.source,ref.signature)
  const dir=path.resolve(process.env.UPLOAD_DIR||path.join(__dirname,'../uploads'))
  const file=path.join(dir,String(videoId),'original.mp4')
  if(fs.realpathSync(file)!==file) throw Error('原片路径无效')
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
  return {input:'/proc/'+process.pid+'/fd/'+fd,close:()=>fs.closeSync(fd)}
}

function streamFile(req,res,input,type) {
  const {size}=fs.statSync(input)
  const range=req.range(size)
  if(range && (!Array.isArray(range)||range.type!=='bytes'||range.length!==1)) {
    res.set('Content-Range','bytes */'+size).sendStatus(416)
    return
  }
  const {start,end}=range?.[0]||{start:0,end:size-1}
  res.set({'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':String(end-start+1)})
  if(range) res.status(206).set('Content-Range',`bytes ${start}-${end}/${size}`)
  if(req.method==='HEAD') return res.end()
  const stream=fs.createReadStream(input,{start,end})
  stream.on('error',()=>res.destroy())
  res.once('close',()=>stream.destroy())
  stream.pipe(res)
}

async function remux(req,res,input,meta) {
  const at=Math.max(0,Math.min(Number(req.query.at)||0,meta.duration))
  const seek=[...inputFlags(input),'-ss',String(at),'-noaccurate_seek','-copyts','-start_at_zero','-i',input]
  // Use exactly the same demuxer seek as the stream. A keyframe PTS used as
  // the seek argument can land one GOP earlier on video with B-frames.
  let start=0
  if(at>0) {
    const {stdout}=await run('ffmpeg',['-v','error',...seek,'-map','0:v:0','-frames:v','1','-c:v','copy','-f','framecrc','pipe:1'],{timeout:15000})
    const tb=stdout.match(/#tb 0: (\d+)\/(\d+)/)
    const first=stdout.match(/^0,\s*(-?\d+),/m)
    if(!tb||!first)throw Error('seek failed')
    start=Math.max(0,Number(first[1])*Number(tb[1])/Number(tb[2]))
  }
  if(res.destroyed)return
  const args=['-nostdin','-v','error',...seek,
    '-map','0:v:0','-map','0:a:0?','-c:v','copy',
    ...(meta.codec==='hevc'?['-tag:v','hvc1']:[]),
    '-c:a','aac','-ac','2','-ar','48000','-b:a','192k',
    '-movflags','+frag_keyframe+empty_moov+default_base_moof','-frag_duration','1000000','-f','mp4','pipe:1']
  const ff=spawn('ffmpeg',args,{stdio:['ignore','pipe','ignore']})
  res.set({'Content-Type':'video/mp4','X-Start-Time':String(start),'X-Accel-Buffering':'no'})
  res.on('close',()=>{ff.stdout.destroy();if(ff.exitCode===null)ff.kill('SIGKILL')})
  ff.on('error',()=>res.destroy())
  ff.on('close',code=>code===0?res.end():res.destroy())
  ff.stdout.pipe(res,{end:false})
}

function mediaKey(id,file){
  const stat=fs.statSync(file.input)
  return [id,stat.dev,stat.ino,stat.mtimeMs,stat.size].join(':')
}
// Keep no HTTP request, response or open descriptor in the rolling window.
function opener(db,disk,meta){
  return ()=>{
    const file=source(db,disk,meta.videoId)
    try{
      if(mediaKey(meta.videoId,file)!==meta.key)throw Error('影片已变更')
      return file
    }catch(e){file.close();throw e}
  }
}
function register(app,db,disk,io) {
  const tickets=new Map()
  const importing=db.prepare(`SELECT
    (SELECT COUNT(*) FROM videos WHERE status IN ('processing','queued')) +
    (SELECT COUNT(*) FROM disk_captions WHERE status='queued') AS n`)
  app.get('/api/live-status',authMiddleware,requireAdmin,(req,res)=>res.json({
    ...live.status(),importing:importing.get().n,importRevision:disk.revision
  }))
  const prefix='/api/original/:room'
  function membership(room,user) {
    const member=db.prepare(`SELECT r.video_id,r.status AS roomStatus,v.status,m.socket_id FROM room_members m
      JOIN rooms r ON m.room_id=r.id JOIN videos v ON v.id=r.video_id JOIN users u ON m.user_id=u.id
      WHERE m.room_id=? AND m.user_id=? AND m.is_online=1 AND u.is_banned=0`).get(room,user)
    if(!member || !io.sockets.sockets.get(member.socket_id)?.rooms.has('room:'+room))return null
    return member
  }
  app.post(prefix,authMiddleware,async(req,res)=>{
    const room=Number(req.params.room)
    const member=membership(room,req.userId)
    if(!member)return res.sendStatus(403)
    let file
    try{
      file=source(db,disk,member.video_id)
      const info=await probe(file.input,['-show_entries','stream:format=duration,format_name'])
      const v=info.streams.find(s=>s.codec_type==='video')
      const audio=info.streams.find(s=>s.codec_type==='audio')
      const direct=info.format.format_name.includes('mp4') && (!audio||['aac','mp3'].includes(audio.codec_name))
      const webm=info.format.format_name.includes('webm') && ['vp9','vp8','av1'].includes(v.codec_name) && (!audio||['opus','vorbis'].includes(audio.codec_name))
      const meta={pgs:pgs.tracks(info.streams),duration:Number(info.format.duration),codec:v.codec_name,width:v.width,height:v.height,
        level:v.level,profile:v.profile,audio:!!audio,type:direct?'video/mp4':webm?'video/webm':null}
      if(!req.body?.live && !meta.type && (!meta.duration||!['h264','hevc'].includes(meta.codec)))return res.sendStatus(415)
      const socket=io.sockets.sockets.get(member.socket_id)
      // The user may have left or switched rooms while ffprobe was running.
      if(res.destroyed)return
      const current=membership(room,req.userId)
      if(!socket || current?.socket_id!==member.socket_id || current.video_id!==member.video_id)
        return res.sendStatus(403)
      if(!req.body?.live)live.release(socket.id,true)
      const id=socket.data.originalTicket || randomBytes(24).toString('hex')
      if(!socket.data.originalTicket) {
        socket.data.originalTicket=id
        socket.once('disconnect',()=>{
          clearTimeout(tickets.get(id)?.timer)
          tickets.delete(id)
        })
      }
      clearTimeout(tickets.get(id)?.timer)
      const expire=()=>tickets.delete(id)
      const timer=setTimeout(expire,12*3600000)
      timer.unref()
      const key=mediaKey(member.video_id,file)
      tickets.set(id,{user:req.userId,room,member,meta:{...meta,key,stream:v,videoId:member.video_id},timer})
      res.cookie('soulSource'+room,id,{httpOnly:true,sameSite:'strict',maxAge:12*3600000,path:(process.env.BASE_PATH||'')+'/api/original/'+room})
      require('./middleware/auth').issueMediaCookie(res,req.userId)
      res.set('Cache-Control','no-store').json(meta)
    } catch {res.sendStatus(404)} finally {file?.close()}
  })
  app.get(prefix+'/:part',async(req,res)=>{
    const room=Number(req.params.room)
    const token=req.headers.cookie?.split(/;\s*/).find(s=>s.startsWith('soulSource'+room+'='))?.split('=')[1]
    const grant=tickets.get(token)
    if(!grant || grant.room!==room)return res.sendStatus(403)
    const current=membership(room,grant.user)
    if(!current||current.video_id!==grant.member.video_id||current.socket_id!==grant.member.socket_id)return res.sendStatus(403)
    const socket=io.sockets.sockets.get(current.socket_id)
    const cancel=()=>res.destroy()
    let file
    try{
      const part=req.params.part
      res.set('Cache-Control','private, no-store')
      if(part==='stream.m3u8')return res.type('application/vnd.apple.mpegurl').send(live.playlist(grant.meta.duration))
      if(part==='auto.m3u8')return res.type('application/vnd.apple.mpegurl').send(live.master(grant.meta.stream))
      const variant=/^(smooth|standard|high)\.m3u8$/.exec(part)
      if(variant)return res.type('application/vnd.apple.mpegurl').send(live.playlist(grant.meta.duration,variant[1]))
      const chunk=/^(?:(smooth|standard|high)-)?(\d+)\.ts$/.exec(part)
      if(chunk){
        socket.once('disconnect',cancel)
        res.once('close',()=>socket.off('disconnect',cancel))
        return await live.segment(opener(db,disk,grant.meta),{...grant.meta,managed:true,starting:current.roomStatus==='waiting',room,client:current.socket_id,tier:chunk[1]||'standard'},Number(chunk[2]),res)
      }
      const sub=/^pgs-(\d+)-(\d+)\.sup$/.exec(part)
      if(sub){
        file=source(db,disk,current.video_id)
        socket.once('disconnect',cancel)
        try{await pgs.send(file.input,grant.meta,Number(sub[1]),Number(sub[2]),res)}
        finally{socket.off('disconnect',cancel);file.close()}
        return
      }
      if(part!=='play')return res.sendStatus(404)
      file=source(db,disk,current.video_id)
      socket.once('disconnect',cancel)
      const timer=setInterval(()=>{if(!socket.rooms.has('room:'+room))cancel()},5000)
      res.once('close',()=>{clearInterval(timer);socket.off('disconnect',cancel);file.close()})
      res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
      if(grant.meta.type) streamFile(req,res,file.input,grant.meta.type)
      else await remux(req,res,file.input,grant.meta)
    } catch {if(!res.headersSent&&!res.destroyed)res.sendStatus(404);else res.destroy()}
  })
}
module.exports={register}
