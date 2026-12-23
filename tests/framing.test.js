const test=require('node:test')
const assert=require('node:assert/strict')
test('自动识别上下或左右黑边，暗场与单侧黑边不触发',async()=>{
  const {bounds,zoomFor}=await import('../web/src/components/VideoPlayer/framing.mjs')
  const frame=(left,right,top,bottom)=>{
    const data=new Uint8Array(320*180*4)
    for(let y=top;y<180-bottom;y++)data.fill(128,(y*320+left)*4,(y*320+320-right)*4)
    return bounds(data,320,180)
  }
  const movie=frame(0,0,22,22)
  const ratio=844/390
  assert.ok(Math.abs(zoomFor(16/9,ratio,movie,'auto')-1080/816)<0.001)
  assert.ok(Math.abs(zoomFor(16/9,ratio,movie,'trim')-ratio/(16/9))<0.001)
  assert.equal(zoomFor(16/9,ratio,movie,'original'),1)
  assert.equal(frame(0,0,22,0),null)
  assert.equal(frame(0,0,90,90),null)
  assert.equal(frame(32,32,0,0).width,0.8)
  assert.equal(zoomFor(4/3,ratio,frame(0,0,0,0),'auto'),1)
  assert.equal(zoomFor(3840/1616,ratio,frame(0,0,0,0),'fill'),3840/1616/ratio)
})
