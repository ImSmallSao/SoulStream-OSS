// FFmpeg emits one CSV line after closing each transport stream. Send each
// part immediately. Never leave a full movie or an unbounded spool on disk.
const fs=require('node:fs/promises')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')

module.exports=async function batch(binary,env,args,job,deliver){
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'soul-hls-'))
  try{
    if(job.cancelled)return
    const seconds=4
    args[args.indexOf('-t')+1]=String(job.count*seconds)
    args.splice(args.indexOf('-output_ts_offset'))
    args.push('-avoid_negative_ts','disabled','-force_key_frames','expr:gte(t,n_forced*4)',
      '-f','segment','-segment_format','mpegts','-segment_format_options','mpegts_copyts=1',
      '-segment_time','4','-initial_offset',String(job.index*seconds),
      '-segment_list','pipe:1','-segment_list_type','csv',path.join(dir,'p%d.ts'))
    const proc=job.child=spawn(binary,args,{env,stdio:['ignore','pipe','ignore']})
    // A batch may span multiple segments. Bound time without progress, not
    // total batch duration. A normal seek/leave is never a hardware fault.
    let timer, timedOut=false
    function arm(){
      clearTimeout(timer)
      timer=setTimeout(()=>{
        timedOut=true
        proc.kill('SIGKILL')
      },job.mode==='VAAPI'?9000:18000)
    }
    arm()
    const closed=new Promise(resolve=>{
      proc.on('error',()=>resolve(-1))
      proc.once('close',resolve)
    })
    let n=0
    try{
      for await(const line of createInterface({input:proc.stdout})){
        if(job.cancelled)break
        const [file,from,to]=line.split(',')
        if(file!=='p'+n+'.ts' || n>=job.count || Math.abs(Number(from)-n*4)>.15 ||
          Math.abs(Number(to)-(n+1)*4)>.15)throw Error('分片时间异常')
        const target=path.join(dir,file)
        const {size}=await fs.stat(target)
        if(size<188||size>12*1024*1024)throw Error('分片大小异常')
        const data=await fs.readFile(target)
        if(!job.cancelled){deliver(n++,data);arm()}
      }
      const code=await closed
      if(timedOut || code!==0)throw Object.assign(Error('连续编码中断'),{reason:timedOut?'timeout':'exit'})
      if(n!==job.count)throw Error('连续分片不完整')
    }finally{
      clearTimeout(timer)
      if(proc.exitCode===null)proc.kill('SIGKILL')
      await closed
      job.child=null
    }
  }finally{
    await fs.rm(dir,{recursive:true,force:true}).catch(()=>{})
  }
}
