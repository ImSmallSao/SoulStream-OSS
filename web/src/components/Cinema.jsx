import {useEffect,useRef,useState} from 'react'
import api from '../utils/api'
import {withBase} from '../utils/path'
import landscape from './landscape'

const paths={back:'M20 12H4M11 5l-7 7 7 7',play:'M6 4l14 8-14 8z',pause:'M8 5v14M16 5v14',add:'M12 5v14M5 12h14',search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',more:'M5 12h.1M12 12h.1M19 12h.1',close:'M6 6l12 12M18 6L6 18',expand:'M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4',chat:'M5 4h14q2 0 2 2v10q0 2-2 2h-9l-6 4v-4q-2 0-2-2V6q0-2 3-2Z',sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 1 0 4 0',sound:'M3 9v6h4l5 4V5L7 9zM16 8q4 4 0 8M19 5q7 7 0 14',send:'M3 3l18 9-18 9 4-9zM7 12h14'}
export function Icon({name}){
  return <svg className="ss-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={paths[name]} strokeWidth={name==='more'?3.6:1.8} fill={name==='play'?'currentColor':'none'}/>
  </svg>
}
export function Menu({label,trigger,children}){
  const menu=useRef(null)
  useEffect(()=>{
    const close=e=>{if(!menu.current?.contains(e.target))menu.current.open=false}
    const escape=e=>{if(e.key==='Escape')menu.current.open=false}
    document.addEventListener('pointerdown',close)
    document.addEventListener('keydown',escape)
    return ()=>{
      document.removeEventListener('pointerdown',close)
      document.removeEventListener('keydown',escape)
    }
  },[])
  return <details className="ss-menu" ref={menu}>
    <summary aria-label={label} title={label}>{trigger}</summary>
    <div onClick={()=>menu.current.open=false}>{children}</div>
  </details>
}
export function Sheet({title,close,children}){
  const ref=useRef()
  useEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} aria-label={title} className="ss-sheet" onCancel={close}
    onClick={e=>{if(e.target===ref.current)close()}}>
    <section>
      <header><h2>{title}</h2><button aria-label="关闭" onClick={close}><Icon name="close"/></button></header>
      {children}
    </section>
  </dialog>
}

// Preserve the local artwork, with a landscape fallback for missing or black opening frames.
export function Cover({movie,wide=false}){
  const [art,setArt]=useState('')
  const id=movie?.id
  useEffect(()=>{
    setArt('')
    if(!movie?.hasArt)return
    let url
    const request=new AbortController()
    api.get('/videos/'+id+'/art',{responseType:'blob',signal:request.signal}).then(({data})=>{
      if(!request.signal.aborted)setArt(url=URL.createObjectURL(data))
    }).catch(()=>{})
    return ()=>{request.abort();if(url)URL.revokeObjectURL(url)}
  },[id,movie?.hasArt])
  const poster=movie?.poster_url && withBase(movie.poster_url.replace(/^.*?\/streams\//,'streams/'))
  const url=art || poster
  function loaded(e){
    const img=e.currentTarget
    if(!art){
      try{
        const c=document.createElement('canvas').getContext('2d')
        c.drawImage(img,0,0,32,40)
        const pixels=c.getImageData(0,0,32,40).data
        if(pixels.filter((x,i)=>i%4!==3 && x>55).length<80)return
        const black=row=>pixels.subarray(row*128,(row+1)*128).every((x,i)=>i%4===3 || x<16)
        let bars=0
        while(bars<6 && black(bars) && black(39-bars))bars++
        if(bars>=2)img.style.setProperty('--poster-zoom',40/(39-2*bars))
      }catch{}
    }
    img.style.opacity=1
  }
  return <div className="ss-cover" aria-hidden="true">
    <img alt="" src={landscape(id,wide)}/>
    {url && <img alt="" key={url} style={{opacity:0}} src={url} loading={wide?'eager':'lazy'} onLoad={loaded}/>}
  </div>
}
export function quality(v){
  const [w,h]=String(v.resolution||'').split('x').map(Number)
  const size=w>=3800 || h>=2160?'4K':w>=1900 || h>=1080?'1080P':h?h+'P':v.resolution
  return [size,/\b(?:HDR(?:10)?|DV)\b/i.test(v.filename||v.title)?'HDR':''].filter(Boolean).join(' ')
}
export function duration(s){
  if(!Number.isFinite(s))return ''
  const h=Math.floor(s/3600)
  const m=Math.floor(s/60)%60
  return [h||null,h?String(m).padStart(2,'0'):m,String(Math.floor(s%60)).padStart(2,'0')].filter(x=>x!==null).join(':')
}
