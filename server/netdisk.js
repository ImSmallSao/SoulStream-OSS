const fs = require('node:fs')
const path = require('node:path')
const {createHash}=require('node:crypto')
const captions = require('./subtitles')
const {authMiddleware, requireAdmin} = require('./middleware/auth')
const ROOT = process.env.MEDIA_DIR || path.resolve(__dirname,'../data/media')
const subtitle = name => /\.(srt|ass|ssa|vtt)$/i.test(name)
const check = (ok,message) => { if(!ok) throw new Error(message) }
const key = s => [s.dev,s.ino,s.size,s.mtimeMs].join(':')
const base = f => path.parse(f).name.toLowerCase()
const normalized = f => base(f).split(/\b(?:2160p|1080p|720p|uhd|bluray|web-dl|hdr10?|x26[45]|chs|cht|eng|zh|en)\b/i)[0].replace(/[\s._-]/g,'')

function suggest(file, movies) {
  const local = movies.filter(m=>path.dirname(m)===path.dirname(file))
  const list = local.length ? local : movies
  if(list.length===1) return list[0]
  const exact = list.filter(m=>base(file)===base(m) ||
    (base(file).startsWith(base(m)) && /^[ ._\-[(]/.test(base(file).slice(base(m).length))))
  if(exact.length===1) return exact[0]
  const same = list.filter(m=>normalized(file) && normalized(file)===normalized(m))
  if(same.length===1) return same[0]
  const episode = n => base(n).match(/s\d{1,2}e\d{1,3}/)?.[0]
  const episodes = list.filter(m=>episode(file) && episode(file)===episode(m))
  return episodes.length===1 ? episodes[0] : ''
}

// The device mapper number can change across boots. Recheck the live
// device and inode on open, but compare persisted identity within this root.
const sameFile=(a,b)=>a.split(':').slice(1).join(':')===b.split(':').slice(1).join(':')

function create({db,root=ROOT,allowed,streams,prepare}) {
  db.exec(`CREATE TABLE IF NOT EXISTS disk_sources(
    video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
    source TEXT UNIQUE NOT NULL, signature TEXT NOT NULL, subs TEXT NOT NULL DEFAULT '[]',
    job TEXT NOT NULL DEFAULT 'queued', note TEXT DEFAULT '')`)
  const rows = () => db.prepare(`SELECT d.*,v.title,v.status,v.transcode_progress FROM disk_sources d
    JOIN library_videos v ON v.id=d.video_id ORDER BY d.video_id`).all()
  function inspect(rel, directory=false) {
    check(typeof rel==='string' && !path.isAbsolute(rel) && !rel.includes('\\') && !rel.includes('\0'),'路径无效')
    check(fs.realpathSync(root)===root,'导入根目录不可用')
    let full=root
    for(const part of rel ? rel.split('/') : []) {
      check(part && !part.startsWith('.'),'不允许访问该路径')
      full=path.join(full,part)
      check(!fs.lstatSync(full).isSymbolicLink(),'不允许访问链接')
    }
    check(fs.realpathSync(full)===full,'不允许访问链接')
    const stat=fs.lstatSync(full)
    const type=stat.isDirectory()?'dir':stat.isFile() && allowed(rel)?'video':stat.isFile() && subtitle(rel)?'sub':null
    check(type && (directory || type!=='dir'),'不支持的文件')
    const busy=type!=='dir' && (!stat.size || Date.now()-stat.mtimeMs<5000 ||
      ['.aria2','.baiduyun.downloading','.part'].some(ext=>fs.existsSync(full+ext)))
    return {path:rel,name:path.basename(full),type,size:stat.size,signature:key(stat),busy}
  }
  function list(rel) {
    check(inspect(rel,true).type==='dir','请选择目录')
    return fs.readdirSync(path.join(root,rel),{withFileTypes:true}).flatMap(e=>{
      if(e.name.startsWith('.') || e.isSymbolicLink() || !(e.isDirectory() || e.isFile() && (allowed(e.name)||subtitle(e.name)))) return []
      return [inspect(path.join(rel,e.name),true)]
    }).sort((a,b)=>Number(b.type==='dir')-Number(a.type==='dir') || a.name.localeCompare(b.name,'zh',{numeric:true}))
  }
  function state(row) {
    try {return sameFile(inspect(row.source).signature,row.signature)?'正常':'原片已更新'} catch {return '原片缺失'}
  }
  function existing(file) {
    return db.prepare(`SELECT d.*,v.status,v.deleted_at,f.deleted_at AS folder_deleted,
      f.name AS folder_name,v.folder_id FROM disk_sources d
      JOIN videos v ON v.id=d.video_id LEFT JOIN folders f ON f.id=v.folder_id
      WHERE d.source=? OR d.signature=? ORDER BY d.source=? DESC LIMIT 1`).get(file.path,file.signature,file.path)
  }
  function preview(paths) {
    check(Array.isArray(paths) && paths.length && paths.every(p=>typeof p==='string' && p),'请选择导入内容')
    const picked=new Map()
    function walk(item,folder='') {
      if(item.type==='dir') {
        for(const child of list(item.path)) walk(child,folder||item.path)
      } else if(!picked.has(item.path)) {
        check(!item.busy,'下载可能尚未完成，请稍后再试：'+item.name)
        picked.set(item.path,{...item,folder})
      }
    }
    for(const p of [...paths].sort((a,b)=>a.length-b.length)) walk(inspect(p,true))
    const files=[...picked.values()]
    const movies=files.filter(f=>f.type==='video')
    const subs=files.filter(f=>f.type==='sub')
    for(const m of movies){
      const row=existing(m)
      if(!row)continue
      m.existing=row.video_id
      m.changed=!sameFile(row.signature,m.signature)
      if(row.deleted_at || row.folder_deleted){
        m.restore=true
        m.restoreTo=row.folder_deleted?null:row.folder_name
        m.trashVersion=[row.deleted_at,row.folder_deleted,row.folder_id]
      }
    }
    for(const s of subs) {
      const siblings=movies.filter(m=>m.folder===s.folder)
      s.target=suggest(s.path,siblings.map(m=>m.path))
      if(!s.target && !movies.length) {
        const matches=rows().filter(r=>r.status==='ready' && normalized(r.source) && normalized(r.source)===normalized(s.path))
        if(matches.length===1) s.targetId=matches[0].video_id
      }
    }
    check(files.length,'所选目录内没有视频或字幕')
    const version=createHash('sha256').update(JSON.stringify(files.map(f=>[f.path,f.signature,f.existing,f.trashVersion,f.restoreTo,f.changed]))).digest('hex')
    return {movies,subs,version}
  }
  const commit=db.transaction((body,user)=>{
    const {movies,subs,version}=preview(body.paths)
    check(!body.version || version===body.version,'目录内容有变化，请返回重新预览')
    const ids=new Map()
    let imported=0,restored=0,attached=0,unchanged=0
    for(const m of movies) {
      const duplicate=existing(m)
      if(duplicate && !m.restore){ids.set(m.path,duplicate.video_id);continue}
      if(m.restore)check(!m.changed,'回收站中的原片已被替换，请先恢复并重新关联：'+m.name)
      const name=(m.folder ? body.names?.[m.folder] ?? path.basename(m.folder) : body.name || '').trim()
      let folder=Number(body.folderId)
      if(m.restore && m.restoreTo)folder=duplicate.folder_id
      else if(name) {
        check(name.length<=255,'文件夹名过长')
        folder=db.prepare('SELECT id FROM folders WHERE deleted_at IS NULL AND name=? ORDER BY id LIMIT 1').get(name)?.id ||
          db.prepare('INSERT INTO folders(name,owner_id) VALUES(?,?)').run(name,user).lastInsertRowid
      } else check(!m.folder && db.prepare('SELECT id FROM folders WHERE deleted_at IS NULL AND id=?').get(folder),'请选择目标文件夹')
      if(m.restore){
        const id=duplicate.video_id
        db.prepare('UPDATE videos SET deleted_at=NULL,folder_id=? WHERE id=?').run(folder,id)
        if(duplicate.source!==m.path)db.prepare('UPDATE disk_sources SET source=?,signature=? WHERE video_id=?').run(m.path,m.signature,id)
        if(duplicate.status==='error'){
          db.prepare("UPDATE videos SET status='queued' WHERE id=?").run(id)
          db.prepare("UPDATE disk_sources SET job='queued',note='' WHERE video_id=?").run(id)
        }
        restored++
        ids.set(m.path,id)
        continue
      }
      const id=db.prepare("INSERT INTO videos(title,owner_id,folder_id,filename,file_size,status) VALUES(?,?,?,?,?,'queued')")
        .run(path.parse(m.name).name,user,folder,m.name,m.size).lastInsertRowid
      db.prepare('INSERT INTO disk_sources(video_id,source,signature) VALUES(?,?,?)').run(id,m.path,m.signature)
      ids.set(m.path,id)
      imported++
    }
    for(const s of subs) {
      const target=body.targets?.[s.path] ?? (s.target || s.targetId)
      if(target===false) continue
      const id=ids.get(target) || (typeof target==='number' && target)
      check(id && db.prepare("SELECT id FROM library_videos WHERE id=? AND status IN ('ready','queued','processing')").get(id),'请选择字幕关联影片：'+s.name)
      check(s.size<=16*1024*1024,'字幕文件超过 16 MiB')
      const old=db.prepare('SELECT * FROM disk_captions WHERE video_id=? AND source=?').get(id,s.path)
      const label=String(body.labels?.[s.path]||'').trim().slice(0,80) || old?.label || ''
      if(old && old.status!=='error' && sameFile(old.signature,s.signature) && (old.label||'')===label){
        unchanged++
        continue
      }
      db.prepare('INSERT OR REPLACE INTO disk_captions(video_id,source,signature,label) VALUES(?,?,?,?)')
        .run(id,s.path,s.signature,label)
      attached++
    }
    return {imported,restored,skipped:movies.length-imported-restored,attached,unchanged}
  })
  db.exec(`CREATE TABLE IF NOT EXISTS disk_captions(
    video_id INTEGER REFERENCES videos(id) ON DELETE CASCADE,source TEXT,signature TEXT,label TEXT,
    status TEXT DEFAULT 'queued',PRIMARY KEY(video_id,source))`)

  // Pin the opened file across probe, encoding and poster extraction.
  function pin(rel,signature) {
    const item=inspect(rel)
    check(!item.busy && sameFile(item.signature,signature),'原片已变更')
    const file=path.join(root,rel)
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
    const input='/proc/'+process.pid+'/fd/'+fd
    try {
      check(fs.realpathSync(input)===file && key(fs.fstatSync(fd))===item.signature,'文件已变更')
      return {input,close:()=>fs.closeSync(fd)}
    } catch(e) {fs.closeSync(fd);throw e}
  }

  let running=false, completed=0
  async function drain() {
    if(running) return
    running=true
    try {
      for(;;) {
        const sub=db.prepare("SELECT * FROM disk_captions WHERE status='queued' LIMIT 1").get()
        const task=sub || db.prepare("SELECT * FROM disk_sources WHERE job='queued' ORDER BY video_id LIMIT 1").get()
        if(!task) break
        const id=task.video_id
        let handle,failed=false
        try {
          handle=pin(task.source,task.signature)
          const out=path.join(streams,String(id))
          if(sub) {
            await captions.append(handle.input,task.source,out,task.label)
          } else {
            db.prepare("UPDATE disk_sources SET job='processing',note='' WHERE video_id=?").run(id)
            db.prepare("UPDATE videos SET status='processing',transcode_progress=0 WHERE id=?").run(id)
            await prepare(id,handle.input)
            await captions.update(handle.input,[],out)
          }
        } catch(e) {
          failed=true
          console.warn('[Netdisk]',id,e.message)
        } finally {handle?.close()}
        if(!failed) { try { failed=!sameFile(inspect(task.source).signature,task.signature) } catch { failed=true } }
        if(sub) db.prepare('UPDATE disk_captions SET status=? WHERE video_id=? AND source=? AND signature=?')
          .run(failed?'error':'done',id,sub.source,sub.signature)
        else {
          db.prepare('UPDATE disk_sources SET job=?,note=? WHERE video_id=?').run(failed?'error':'done',failed?'检查原片、编码或磁盘空间':'',id)
          if(failed) db.prepare("UPDATE videos SET status='error' WHERE id=? AND status!='ready'").run(id)
        }
        completed++
      }
    } finally {running=false}
  }
  function start() {

    db.prepare("UPDATE disk_sources SET job='queued' WHERE job IN ('processing','paused')").run()
    kick()
  }
  function kick(){setImmediate(()=>drain().catch(e=>console.error('[Netdisk]',e.message)))}
  function relink({id,source}) {
    const row=db.prepare('SELECT * FROM disk_sources WHERE video_id=?').get(id)
    check(row && !['processing','queued'].includes(row.job),'任务执行中或不存在')
    const item=inspect(source)
    check(item.type==='video' && !item.busy,'请选择已下载完成的视频')
    check(!existing(item) || existing(item).video_id===id,'该原片已关联其他影片')
    db.prepare("UPDATE disk_sources SET source=?,signature=?,job='queued' WHERE video_id=?").run(source,item.signature,id)
    db.prepare("UPDATE videos SET filename=?,file_size=? WHERE id=?").run(item.name,item.size,id)
  }
  function register(router) {
    function route(method,url,fn) {
      router[method](url,authMiddleware,requireAdmin,(req,res)=>{
        try {res.json(fn(req))} catch(e) {
          res.status(400).json({message:e.code?'文件不可用，请检查权限或刷新列表':e.message})
        }
      })
    }
    route('get','/server-files',req=>{
      const dir=req.query.path??''
      const items=list(dir)
      for(const item of items) {
        if(item.type==='video') {
          const row=existing(item)
          item.videoId=row?.video_id
          item.trashed=!!(row?.deleted_at || row?.folder_deleted)
          if(row) item.job=!sameFile(row.signature,item.signature)?'changed':row.job
        }
        if(item.type==='sub') item.attached=!!db.prepare('SELECT 1 FROM disk_captions WHERE source=? AND status=?').get(item.path,'done')
      }
      return {path:dir,items}
    })
    route('post','/disk-preview',req=>preview(req.body.paths))
    route('post','/scan',req=>{check(req.body.version,'请先预览导入内容');const result=commit(req.body,req.userId);kick();return result})
    route('post','/disk-relink',req=>{relink(req.body);kick();return {ok:true}})
    route('get','/disk-jobs',()=>({
      jobs:rows().map(r=>({...r,health:state(r)})),
      captions:db.prepare("SELECT c.*,v.title FROM disk_captions c JOIN library_videos v ON v.id=c.video_id ORDER BY c.rowid DESC LIMIT 100").all(),
      videos:db.prepare("SELECT id,title FROM library_videos WHERE status='ready' ORDER BY id DESC").all()
    }))
  }
  return {pin,start,register,preview,commit,drain,list,relink,rows,state,
    get revision(){return completed}}
}
module.exports={create,suggest}
