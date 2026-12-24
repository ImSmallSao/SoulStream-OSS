for (const key of ['FFMPEG_DIR','LIVE_CACHE_MIB','LIVE_MAX_WORKERS','LIVE_PREFETCH_SECONDS']) delete process.env[key]
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const {EventEmitter}=require('node:events')
test('顺序请求连续分片，共享同档，拖动回到单片，音视频时间戳连续',async t=>{
  const dir=fs.mkdtempSync('/tmp/soul-segments-')
  process.env.HW_ACCEL='cpu'
  const live=require('../server/live')
  const input=dir+'/source.mkv'
  t.after(()=>{live.release('a');live.release('b');fs.rmSync(dir,{recursive:true,force:true})})
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=320x180:r=24000/1001','-f','lavfi','-i','anullsrc','-t','24','-c:v','libx264','-preset','ultrafast','-c:a','aac',input])
  let opens=0
  const open=()=>{opens++;return {input,close(){}}}
  async function get(index,client='a'){
    const res=Object.assign(new EventEmitter(),{req:{method:'GET'},
      set(name,value){this[name]=value},get(name){return this[name]},type(){return this},
      send(bytes){this.bytes=bytes;this.writableFinished=true;this.emit('close')},
      sendStatus(code){assert.fail(String(code))}})
    const meta={key:'movie',videoId:1,room:1,client,tier:'standard',duration:24,stream:{width:320,height:180,avg_frame_rate:'24000/1001'}}
    await live.segment(open,meta,index,res)
    return res.bytes
  }
  await get(0)
  const [first,other]=await Promise.all([get(1),get(1,'b')])
  assert.deepEqual(first,other)
  const data=[first,await get(2),await get(3)]
  assert.equal(opens,2)
  for(const [i,part] of data.entries()){
    const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=start_time,codec_name','-of','json','pipe:0'],{input:part}))
    assert.equal(streams.length,2)
    for(const track of streams)assert.ok(Math.abs(Number(track.start_time)-4*(i+1))<0.1)
  }
  await get(5)
  assert.equal(opens,3)
})
