const fs=require('node:fs')
const path=require('node:path')
const cache=new Map()
const roots=new WeakMap()
const indexing=new WeakMap()

// Read only local sidecars of registered films. Ignore paths or URLs inside NFO files.
function file(candidate,limit){
  try{
    if(fs.realpathSync(candidate)!==candidate)return false
    const stat=fs.statSync(candidate)
    return stat.isFile() && stat.size>0 && stat.size<=limit
  }catch{return false}
}
// Keep the descriptor pinned if a download client renames a file while it is read.
function openLocal(filename,limit){
  let fd
  try{
    if(fs.realpathSync(filename)!==filename)return null
    fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
    const stat=fs.fstatSync(fd)
    if(stat.isFile() && stat.size>0 && stat.size<=limit &&
       fs.realpathSync('/proc/self/fd/'+fd)===filename)return fd
  }catch{}
  if(fd!==undefined)fs.closeSync(fd)
  return null
}
function mediaPath(db,source){
  const root=roots.get(db)||process.env.MEDIA_DIR
  if(!source || !root)return null
  const movie=path.resolve(root,source)
  return movie.startsWith(root+path.sep)?movie:null
}
function readNfo(movie){
  if(!movie)return {}
  const {dir,name}=path.parse(movie)
  const data={}
  const nfo=path.join(dir,name+'.nfo')
  const fd=openLocal(nfo,512*1024)
  if(fd!==null){
    try{
      const text=fs.readFileSync(fd,'utf8')
      data.title=text.match(/<title>\s*([^<>]{1,150})<\/title>/i)?.[1].trim().replaceAll('&amp;','&')
      data.year=text.match(/<year>\s*(\d{4})\s*<\/year>/i)?.[1]
    }catch{}finally{fs.closeSync(fd)}
  }
  return data
}

// NULL means unexamined. Save an empty string for films without an NFO title
// so further searches and restarts don't repeat filesystem probes for them.
async function backfill(db){
  if(!roots.has(db) && (!process.env.MEDIA_DIR ||
     !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='disk_sources'").get()))return
  const pending=db.prepare(`SELECT d.video_id,d.source FROM disk_sources d JOIN library_videos v ON v.id=d.video_id
    WHERE d.video_id>? AND v.status='ready' AND v.nfo_title IS NULL ORDER BY d.video_id LIMIT 16`)
  const update=db.prepare('UPDATE videos SET nfo_title=? WHERE id=? AND nfo_title IS NULL')
  const save=db.transaction(rows=>{for(const row of rows)update.run(row.title,row.video_id)})
  let after=0
  while(db.open){
    const rows=pending.all(after)
    if(!rows.length)return
    for(const row of rows)row.title=readNfo(mediaPath(db,row.source)).title||''
    save(rows)
    after=rows.at(-1).video_id
    await new Promise(resolve=>setImmediate(resolve))
  }
}
function indexTitles(db){
  if(!indexing.has(db))indexing.set(db,backfill(db).finally(()=>indexing.delete(db)))
  return indexing.get(db)
}
function initialize(db,root){
  roots.set(db,root||process.env.MEDIA_DIR||path.resolve(__dirname,'../data/media'))
  db.exec(`CREATE TRIGGER IF NOT EXISTS reset_nfo_title AFTER UPDATE OF source ON disk_sources
    WHEN OLD.source<>NEW.source BEGIN UPDATE videos SET nfo_title=NULL WHERE id=NEW.video_id; END`)
  indexTitles(db).catch(e=>console.warn('[NFO]',e.message))
}
function sidecars(db,id,fresh=false){
  if(!roots.has(db) && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='disk_sources'").get())return {}
  const source=db.prepare('SELECT source FROM disk_sources WHERE video_id=?').get(id)?.source
  const movie=mediaPath(db,source)
  if(!movie)return {}
  const cached=cache.get(movie)
  if(!fresh && cached?.until>Date.now())return cached
  const {dir,name}=path.parse(movie)
  const data={...readNfo(movie),until:Date.now()+60000}
  const names=[name+'-fanart',name+'-poster',name,'fanart','poster']
  data.art=names.flatMap(n=>['.jpg','.jpeg','.webp','.png'].map(ext=>path.join(dir,n+ext)))
    .find(f=>fs.existsSync(f) && file(f,12*1024*1024))
  if(cache.size>=512)cache.delete(cache.keys().next().value)
  cache.set(movie,data)
  return data
}
function decorate(db,v){
  const info=sidecars(db,v.id)
  const raw=v.title.trim()
  const year=raw.match(/(?:^|[ ._(\[])(19\d{2}|20\d{2})(?=$|[ ._)\]])/)?.[1]
  const clean=raw.replace(/[ ._-]+(?:2160p|1080p|720p|bluray|web[.-]?dl|uhd)\b.*/i,'')
    .replace(/[ ._-]+[([]?(?:19|20)\d{2}[)\]]?$/,'').replace(/\./g,' ').trim()
  if((v.nfo_title || null)!==(info.title || null)){
    v.nfo_title=info.title||''
    db.prepare('UPDATE videos SET nfo_title=? WHERE id=?').run(v.nfo_title,v.id)
  }
  v.label=v.display_title || info.title || clean || raw
  v.year=info.year || (year!==v.label ? year : '')
  v.hasArt=!!info.art
  try{
    const index=path.join(process.env.STREAM_DIR,String(v.id),'subtitles','index.json')
    v.subtitles=JSON.parse(fs.readFileSync(index,'utf8')).tracks.map(t=>t.label || t.lang)
  }catch{v.subtitles=[]}
  return v
}
function name(db,id){
  const row=db.prepare('SELECT id,title,display_title,nfo_title FROM videos WHERE id=?').get(id)
  return row?decorate(db,row).label:'影片已移除'
}
module.exports={decorate,name,sidecars,openLocal,initialize,indexTitles}
