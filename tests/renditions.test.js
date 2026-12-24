for (const key of ['FFMPEG_DIR','LIVE_CACHE_MIB','LIVE_MAX_WORKERS','LIVE_PREFETCH_SECONDS']) delete process.env[key]
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {execFileSync} = require('node:child_process')
const {argumentsFor,playlist}=require('../server/live')
const {plan} = require('../server/renditions')
test('4K PQ/HLG and SDR HLS', t=>{
  const dir=fs.mkdtempSync('/tmp/soul-hls-')
  t.after(()=>fs.rmSync(dir,{recursive:true}))
  const run=args=>execFileSync('ffmpeg',['-loglevel','error',...args])
  const probe=file=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream:format=duration','-of','json',file])).streams
  const input=dir+'/test.mkv'
  for(const trc of ['smpte2084','arib-std-b67','bt709']){
    run(['-y','-f','lavfi','-i','color=gray:s=3840x2160:r=2,format=yuv420p10le','-f','lavfi','-i','anullsrc=cl=5.1','-t','1','-color_trc',trc,'-c:v','ffv1','-c:a','ac3',input])
    const levels=plan(probe(input)[0])
    assert.equal(levels[0].hdr,trc!=='bt709')
    assert.deepEqual(levels.map(v=>v.h),[1080])
    fs.writeFileSync(dir+'/0.ts',execFileSync('ffmpeg',argumentsFor(input,{stream:probe(input)[0],duration:1},0,false)))
    assert.ok(!fs.readdirSync(dir).some(f=>f.startsWith('2160p')))
    assert.equal(levels[0].w,1920)
    fs.writeFileSync(dir+'/master.m3u8',playlist(1))
    for(const v of levels){
      const [video,audio]=probe(dir+'/0.ts')
      assert.equal(video.height,v.h)
      assert.equal(audio.channels,2)
      if(v.hdr)assert.equal(video.color_transfer,'bt709')
    }
  }
})
test('no upscaling or profile 5 fallback',()=>{
  const src={width:1280,height:720}
  assert.deepEqual(plan(src).map(v=>v.h),[720])
  assert.throws(()=>plan({...src,side_data_list:[{dv_profile:5}]}))
})

test('4K Dolby Vision compatible base layer produces one widescreen SDR rendition',()=>{
  for (const [dv_profile,dv_bl_signal_compatibility_id] of [[7,6],[8,1],[8,4]]) {
    const levels=plan({width:3840,height:1616,side_data_list:[{dv_profile,dv_bl_signal_compatibility_id}]})
    assert.deepEqual(levels.map(v=>[v.w,v.h,v.hdr]),[[1920,808,true]])
    assert.equal(levels[0].hdr,true)
    assert.doesNotMatch(playlist(1),/2160p/)
  }
})
test('short final segment',()=>assert.match(playlist(5.5),/#EXTINF:1.500000,\n1.ts\n#EXT-X-ENDLIST/))
test('流畅档高帧率减半，低帧率及标准、高画质保留帧率',()=>{
  for(const [avg_frame_rate,target] of [['60000/1001','60000/2002'],['60/1','60/2'],['50/1','50/2'],['24000/1001',null],['30/1',null]]){
    for(const tier of ['smooth','standard','high']){
      const args=argumentsFor('/movie',{stream:{width:3840,height:2160,avg_frame_rate},duration:100,tier},7,true)
      const filter=args[args.indexOf('-vf')+1]
      if(tier==='smooth' && target) assert.ok(filter.includes(target))
      else assert.ok(!filter.includes('fps='))
      assert.equal(args[args.indexOf('-output_ts_offset')+1],'28')
      assert.equal(args[args.indexOf('-b:v')+1],{smooth:'2500k',standard:'5000k',high:'8000k'}[tier])
    }
  }
})
test('两端独立，弱网降档，稳定后逐级回升',async()=>{
  const {controller}=await import('../web/src/components/VideoPlayer/adaptive.mjs')
  const a=controller(),b=controller()
  const good={now:0,elapsed:2,buffer:15,mbps:25}
  assert.equal(a({...good,mbps:4}),0)
  assert.equal(b(good),1)
  assert.equal(a(good),0)
  assert.equal(a({...good,now:29000}),0)
  assert.equal(a({...good,now:30000}),1)
  assert.equal(b({...good,now:30000}),2)
  assert.equal(b({...good,now:32000,mbps:8}),1)
  assert.equal(b({stall:true}),0)
})

test('暂停或拖动期间不累计稳定时间，保留当前流畅档',async()=>{
  const {controller}=await import('../web/src/components/VideoPlayer/adaptive.mjs')
  const choose=controller()
  const good={elapsed:2,buffer:15,mbps:25}
  assert.equal(choose({stall:true}),0)
  assert.equal(choose({...good,now:0}),0)
  assert.equal(choose({reset:true}),0)
  assert.equal(choose({...good,now:35000}),0)
  assert.equal(choose({...good,now:65000}),1)
})
