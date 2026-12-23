// Ignore fades and small dark margins. Only accept matching, nearly black
// bands on opposing edges, with visible picture immediately inside both.
export function bounds(data,w,h){
  const bright=(x,y)=>{
    const i=(y*w+x)*4
    return Math.max(data[i],data[i+1],data[i+2])>23
  }
  function margin(rows){
    const length=rows?h:w, cross=rows?w:h
    function edge(reverse){
      for(let i=0;i<length*.23;i++){
        const p=reverse?length-1-i:i
        let lit=0
        for(let j=0;j<cross;j++)if(rows?bright(j,p):bright(p,j))lit++
        if(lit>cross*.015)return i
      }
      return null
    }
    const a=edge(false),b=edge(true)
    if(a===null||b===null||Math.abs(a-b)>2)return null
    return Math.min(a,b)/length<.025?0:Math.ceil((a+b)/2)/length
  }
  const x=margin(false),y=margin(true)
  if(x===null||y===null)return null
  return {width:1-2*x,height:1-2*y}
}

export function zoomFor(ratio,screen,box,mode){
  if(mode==='original'||!ratio||!screen)return 1
  const w=ratio*box.width,h=box.height
  const contain=Math.min(screen/w,1/h)
  const cover=Math.max(screen/w,1/h)
  // Limit automatic cropping for unusually wide displays and portrait screens.
  const fill=mode==='fill'||(mode==='auto' && contain/cover>=.85)
  return (fill?cover:contain)/Math.min(screen/ratio,1)
}
