const {test}=require('node:test')
const assert=require('node:assert/strict')
const {tracks}=require('../server/pgs')
test('只列出 PGS 轨道并保留默认标志',()=>{
  const found=tracks([{index:1,codec_type:'subtitle',codec_name:'ass'},
    {index:6,codec_type:'subtitle',codec_name:'hdmv_pgs_subtitle',tags:{title:'简英双语特效',language:'chi'},disposition:{default:1}}])
  assert.equal(found.length,1)
  assert.equal(found[0].file,'pgs-6')
  assert.ok(found[0].preferred)
})
test('PGS 时间戳、调色板、跨段位图、透明像素与清屏',async()=>{
  const {parseSup,bitmap}=await import('../web/src/components/VideoPlayer/pgs.mjs')
  function segment(type,payload=[],time=1){
    const header=Buffer.alloc(13)
    header.write('PG')
    header.writeUInt32BE(time*90000,2)
    header[10]=type
    header.writeUInt16BE(payload.length,11)
    return Buffer.concat([header,Buffer.from(payload)])
  }
  const pcs=[7,128,4,56,16,0,1,128,0,0]
  const data=Buffer.concat([
    segment(22,[...pcs,1,0,7,0,0,0,10,0,20]),
    segment(20,[0,0,1,235,128,128,255]),
    segment(21,[0,7,0,128,0,0,10,0,4,0,1,0,131]),
    segment(21,[0,7,0,64,1,0,1,0,0]),segment(128),
    segment(22,[...pcs,0],2),segment(128,[],2)
  ])
  const [a,b]=parseSup(Uint8Array.from(data).buffer)
  assert.equal(a.time,1)
  assert.equal(b.time,2)
  assert.equal(b.objects.length,0)
  const rgba=bitmap(a.objects[0].picture,a.colors)
  assert.deepEqual([...rgba],[255,255,255,255,255,255,255,255,255,255,255,255,0,0,0,0])
  assert.throws(()=>parseSup(Uint8Array.from(data.subarray(0,15)).buffer))
})
