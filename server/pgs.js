const {execFile}=require('node:child_process')
const {inputFlags}=require('./renditions')

function tracks(streams){
  return streams.filter(s=>s.codec_type==='subtitle' && s.codec_name==='hdmv_pgs_subtitle').map(s=>{
    const lang=s.tags?.language||'und'
    const title=s.tags?.title || ({eng:'英语',chi:'中文',zho:'中文',jpn:'日语',kor:'韩语'})[lang] || lang
    return {file:'pgs-'+s.index,index:s.index,lang,pgs:true,preferred:!!s.disposition?.default,
      label:title+' · PGS '+s.index}
  })
}

// Copy only the selected bitmap stream. Include earlier display sets for seeks.
async function send(input,meta,index,block,res){
  if(!meta.pgs.some(t=>t.index===index) || !(block*60<meta.duration))return res.sendStatus(404)
  const at=block*60, start=Math.max(0,at-20)
  const args=['-nostdin','-v','error',...inputFlags(input),'-ss',String(start),'-t',String(at+61-start),
    '-copyts','-i',input,'-map','0:'+index,'-c:s','copy','-f','sup','pipe:1']
  await new Promise(resolve=>{
    const child=execFile('ffmpeg',args,{encoding:'buffer',timeout:15000,maxBuffer:24*1024*1024},(err,data)=>{
      res.off('close',cancel)
      if(!res.destroyed){
        if(err)res.sendStatus(502)
        else res.type('application/octet-stream').send(data)
      }
      resolve()
    })
    const cancel=()=>child.kill('SIGKILL')
    res.once('close',cancel)
  })
}
module.exports={tracks,send}
