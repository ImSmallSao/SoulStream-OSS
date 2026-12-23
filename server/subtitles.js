const fs = require('node:fs/promises')
const path = require('node:path')
const run = require('node:util').promisify(require('node:child_process').execFile)
const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex').slice(0,24)
const stem = name => path.parse(name).name.toLowerCase()

function match(name, movies) {
  if (!/\.(srt|ass|ssa|vtt)$/i.test(name)) return
  if (movies.length === 1) return movies[0]
  const base = stem(name)
  return movies.filter(m => base === stem(m) ||
    (base.startsWith(stem(m)) && /^[ ._\-[(]/.test(base.slice(stem(m).length))))
    .sort((a,b)=>stem(b).length-stem(a).length)[0]
}

function language(text) {
  const s = text.toLowerCase()
  if (/双语|chs.*eng|eng.*chs/.test(s)) return ['zh','中英双语']
  if (/cht|big5|繁|zh[-_]?(tw|hant|hk)/.test(s)) return ['zh-TW','繁体中文']
  if (/chs|简|zh|chi|中文/.test(s)) return ['zh-CN','简体中文']
  if (/^en|英语|英文/.test(s)) return ['en','英语']
  if (/^ja|^jpn|日语/.test(s)) return ['ja','日语']
  return ['und',text || '默认字幕']
}

function decode(data, lang) {
  for (const codec of ['utf-8', ...(lang==='zh-TW'?['big5','gb18030']:['gb18030','big5'])]) {
    try { return new TextDecoder(codec,{fatal:true}).decode(data) } catch {}
  }
  throw Error('字幕编码无法识别')
}

async function render(movie, files, output, external) {
  const dir = path.join(output,'subtitles')
  await fs.mkdir(dir,{recursive:true})
  const manifest = path.join(dir,'index.json')
  const old = await fs.readFile(manifest,'utf8').then(JSON.parse).catch(()=>({}))
  const stat = external ? null : await fs.stat(movie)
  const videoKey = external ? old.videoKey : hash([stat.ino,stat.size,stat.mtimeMs].join(':'))
  const tracks = (old.tracks || []).filter(t=> external ? t.disk!==hash(external.name) : t.disk)
  async function convert(input, map, key, lang, label, format, data) {
    const file = key+'.vtt'
    const target = path.join(dir,file)
    if (!await fs.stat(target).catch(()=>null)) {
      const tmp = target+'.tmp'
      try {
        const job = run('ffmpeg',['-nostdin','-v','error','-y','-protocol_whitelist',format?'pipe':'file',
          ...(format?['-f',format]:require('./renditions').inputFlags(input)),'-i',input,'-map',map,'-f','webvtt',tmp],{timeout:600000})
        if(format) {
          job.child.stdin.on('error',()=>{}) // FFmpeg reports malformed input on stderr.
          job.child.stdin.end(data)
        }
        await job
        await fs.rename(tmp,target)
      } finally { await fs.rm(tmp,{force:true}) }
    }
    tracks.push({file,lang,label})
  }
  for(const sub of files.sort()) {
    try {
      const info = external ? await fs.stat(sub) : await fs.lstat(sub)
      if(!info.isFile() || info.size>16*1024*1024) continue
      const base = stem(external?.name || sub)
      const suffix = external ? base.split(/[._]/).pop() : base.startsWith(stem(movie)) ? base.slice(stem(movie).length).replace(/^[ ._-]+/,'') : base
      const [lang,title] = language(suffix)
      const data = decode(await fs.readFile(sub),lang)
      const ext = path.extname(external?.name || sub).slice(1).toLowerCase()
      const key = hash(ext+data)
      await convert('pipe:0','0:s:0',key,lang,(external?.label||title)+' · 外挂',({ssa:'ass',vtt:'webvtt'})[ext]||ext,data)
      if(external) tracks.at(-1).disk=hash(external.name)
    } catch(e) { if(external) throw e; console.warn('[Subtitle]',sub,e.message) }
  }
  if(!external && old.videoKey===videoKey && old.complete) {
    tracks.push(...old.tracks.filter(t=>t.internal))
  } else if(!external) {
    const {stdout} = await run('ffprobe',['-v','error',...require('./renditions').inputFlags(movie),'-select_streams','s','-show_entries',
      'stream=index,codec_name:stream_tags=language,title','-of','json',movie])
    for(const s of JSON.parse(stdout).streams||[]) {
      if(!['subrip','ass','ssa','mov_text','webvtt','text'].includes(s.codec_name)) continue
      const [lang,title] = language(s.tags?.title || s.tags?.language || '')
      try {
        await convert(movie,'0:'+s.index,hash(videoKey+':'+s.index),lang,title+' · 内封 '+s.index)
        tracks.at(-1).internal = true
      } catch(e) { console.warn('[Subtitle]',movie,e.message) }
    }
  }
  const next = JSON.stringify({videoKey,complete:external ? old.complete : true,tracks})
  if(next!==JSON.stringify(old)) {
    await fs.writeFile(manifest+'.tmp',next)
    await fs.rename(manifest+'.tmp',manifest)
  }
}
const jobs = new Map()
function update(movie,files,out,external) {
  const k=path.resolve(out)
  const task=(jobs.get(k)||Promise.resolve()).catch(()=>{}).then(()=>render(movie,files,out,external))
  jobs.set(k,task)
  return task.finally(()=>{if(jobs.get(k)===task)jobs.delete(k)})
}
function append(input,name,out,label) { return update(null,[input],out,{name,label}) }
module.exports={match,update,append}
