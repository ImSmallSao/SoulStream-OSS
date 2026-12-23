const fs = require('node:fs/promises')
const path = require('node:path')
const subtitles = require('./subtitles')

function library({db,root,streams,allowed,add,stableMs=180000}) {
  db.exec('CREATE TABLE IF NOT EXISTS media_sources(source TEXT PRIMARY KEY, signature TEXT NOT NULL, video_id INTEGER NOT NULL)')
  const seen = new Map()
  const cached = new Map()
  let running = false
  async function scan(now=Date.now()) {
    if(running || !root) return
    running = true
    try {
      const owner = db.prepare("SELECT id FROM users WHERE role='admin' AND is_banned=0 ORDER BY id LIMIT 1").get()
      if(!owner) return
      const active = new Set()
      let imported = false
      async function visit(dir) {
        const entries = (await fs.readdir(dir,{withFileTypes:true})).filter(e=>!e.name.startsWith('.'))
        const files = entries.filter(e=>e.isFile()).map(e=>e.name)
        const movies = files.filter(allowed)
        const subs = new Map(movies.map(m=>[m,[]]))
        for(const file of files) subs.get(subtitles.match(file,movies))?.push(path.join(dir,file))
        for(const name of movies) {
          const file = path.join(dir,name)
          try {
            const s = await fs.lstat(file)
            if(!s.isFile() || !s.size) continue
            active.add(file)
            const signature = [s.ino,s.size,s.mtimeMs].join(':')
            const row = db.prepare('SELECT * FROM media_sources WHERE source=?').get(file)
            let id = row?.video_id
            if(row?.signature !== signature) {
              if(seen.get(file)?.signature !== signature) seen.set(file,{signature,since:now})
              if(now-seen.get(file).since<stableMs || imported) continue
              if(db.prepare("SELECT 1 FROM videos WHERE status='processing' AND created_at>datetime('now','-24 hours')").get()) continue
              const result = await add(file,owner.id,1)
              id = result.videoId
              imported = result.status==='processing'
              db.prepare('INSERT OR REPLACE INTO media_sources VALUES(?,?,?)').run(file,signature,id)
            }
            // A removed library entry stays removed while its source is unchanged.
            if(!db.prepare("SELECT 1 FROM videos WHERE id=? AND status='ready'").get(id)) continue
            const external = subs.get(name)
            const key = JSON.stringify([signature,id,await Promise.all(external.map(async f=>{
              const stat = await fs.lstat(f)
              return [f,stat.size,stat.mtimeMs,stat.ino]
            }))])
            if(cached.get(file)!==key) {
              await subtitles.update(file,external,path.join(streams,String(id)))
              cached.set(file,key)
            }
          } catch(err) { console.warn('[Media]',file,err.message) }
        }
        for(const e of entries) if(e.isDirectory()) await visit(path.join(dir,e.name)).catch(e=>console.warn('[Media]',e.message))
      }
      await visit(root)
      for(const map of [seen,cached]) for(const f of map.keys()) if(!active.has(f)) map.delete(f)
    } finally { running=false }
  }
  return scan
}
module.exports=library
