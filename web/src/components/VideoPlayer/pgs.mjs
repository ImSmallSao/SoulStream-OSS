// Each SUP display set references a palette and zero or more RLE bitmaps.
// Keep compressed objects until the corresponding presentation time.
export function parseSup(buffer){
  const data=new Uint8Array(buffer), view=new DataView(buffer)
  const u16=i=>view.getUint16(i)
  const pictures=new Map(), palettes=new Map(), frames=[]
  let frame, budget=0
  for(let offset=0;offset<data.length;){
    if(u16(offset)!==0x5047)throw Error('Invalid SUP header')
    const time=view.getUint32(offset+2)/90000
    const type=data[offset+10], p=offset+13, end=p+u16(offset+11)
    if(end>data.length)throw Error('Incomplete SUP segment')
    offset=end
    if(type===0x16){
      if(data[p+7]&128){pictures.clear();palettes.clear()}
      const width=u16(p),height=u16(p+2)
      if(!width||!height||width>4096||height>2160)throw Error('Invalid PGS dimensions')
      frame={time,width,height,palette:data[p+9],objects:[]}
      let i=p+11
      for(let n=data[p+10];n>0;n--){
        if(i+8>end)throw Error('Invalid PGS composition')
        const obj={id:u16(i),x:u16(i+4),y:u16(i+6)}
        if(data[i+3]&128){
          if(i+16>end)throw Error('Invalid PGS crop')
          obj.crop=[u16(i+8),u16(i+10),u16(i+12),u16(i+14)]
          i+=8
        }
        i+=8
        frame.objects.push(obj)
      }
    }else if(type===0x14){
      const id=data[p], table=palettes.get(id)?.slice()||new Uint8ClampedArray(1024)
      const hd=frame?.height>=720
      for(let i=p+2;i+5<=end;i+=5){
        const k=data[i]*4, y=(data[i+1]-16)*1.164, cr=data[i+2]-128, cb=data[i+3]-128
        table[k]=y+(hd?1.793:1.596)*cr
        table[k+1]=y-(hd?0.533:0.813)*cr-(hd?0.213:0.392)*cb
        table[k+2]=y+(hd?2.112:2.017)*cb
        table[k+3]=data[i+4]
      }
      palettes.set(id,table)
    }else if(type===0x15){
      const id=u16(p),first=data[p+3]&128
      if(first){
        const w=u16(p+7),h=u16(p+9)
        if(!w||!h||w>4096||h>2160)throw Error('Invalid PGS object')
        pictures.set(id,{w,h,parts:[]})
      }
      pictures.get(id)?.parts.push(data.subarray(p+(first?11:4),end))
    }else if(type===0x80 && frame){
      frame.colors=palettes.get(frame.palette)
      for(const obj of frame.objects)obj.picture=pictures.get(obj.id)
      budget+=frame.objects.length+1
      if(budget>40000)throw Error('Excessive PGS frames')
      frames.push(frame)
      frame=null
    }
  }
  return frames
}

export function bitmap({w,h,parts},colors){
  const bytes=new Uint8Array(parts.reduce((n,a)=>n+a.length,0))
  let i=0
  for(const a of parts){bytes.set(a,i);i+=a.length}
  const pixels=new Uint32Array(w*h), palette=new Uint32Array(colors.buffer)
  let x=0,y=0
  i=0
  while(i<bytes.length && y<h){
    let color=bytes[i++],count=1
    if(!color){
      const flags=bytes[i++]
      if(!flags){x=0;y++;continue}
      count=flags&63
      if(flags&64)count=count*256+bytes[i++]
      if(flags&128)color=bytes[i++]
    }
    if(x+count>w || !count)throw Error('Invalid PGS run')
    pixels.fill(palette[color],y*w+x,y*w+x+count)
    x+=count
  }
  return new Uint8ClampedArray(pixels.buffer)
}

export function draw(canvas,frame,{scale=100,offset=0,controls=false}={}){
  const ctx=canvas.getContext('2d')
  if(frame && (canvas.width!==frame.width || canvas.height!==frame.height)){
    canvas.width=frame.width
    canvas.height=frame.height
  }
  ctx.clearRect(0,0,canvas.width,canvas.height)
  if(!frame?.colors)return
  const objects=frame.objects.filter(o=>o.picture)
  if(!objects.length)return
  const left=Math.min(...objects.map(o=>o.x))
  const top=Math.min(...objects.map(o=>o.y))
  const width=Math.max(...objects.map(o=>o.x+(o.crop?.[2]??o.picture.w)))-left
  const height=Math.max(...objects.map(o=>o.y+(o.crop?.[3]??o.picture.h)))-top
  if(!width || !height)return
  const zoom=Math.min(scale/100,canvas.width/width,canvas.height/height)
  const x0=Math.max(0,Math.min(canvas.width-width*zoom,left+width*(1-zoom)/2))
  const y0=Math.max(0,Math.min(canvas.height*(controls?0.86:1)-height*zoom,
    top+height*(1-zoom)/2-offset*canvas.height/100))
  ctx.save()
  try{
    ctx.translate(x0,y0)
    ctx.scale(zoom,zoom)
    for(const {x,y,picture,crop} of objects){
      const {w,h}=picture
      const image=new ImageData(bitmap(picture,frame.colors),w,h)
      const scratch=document.createElement('canvas')
      scratch.width=w
      scratch.height=h
      scratch.getContext('2d').putImageData(image,0,0)
      const area=crop||[0,0,w,h]
      ctx.drawImage(scratch,...area,x-left,y-top,area[2],area[3])
    }
  }finally{ctx.restore()}
}
