import {useEffect,useRef,useState} from 'react'
// Our HLS has one muxed audio stream. Text and PGS subtitles use separate layers.
import Hls from 'hls.js/light'
import {monitor,startingLevel} from './adaptive.mjs'
import {openOriginal} from './original'
import {ahead} from './recovery.mjs'
import api from '../../utils/api'
import {withBase} from '../../utils/path'

const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)
const delays=[800,2000,5000]

// A retry owns only the local media element. It never sends a play or seek to
// the room. Read the current room clock again once the new ticket is available.
export default function usePlaybackSource(videoRef,roomId,src,connected,latest){
  const [original,setOriginal]=useState(false)
  const [sourceInfo,setSourceInfo]=useState(null)
  const [tier,setTier]=useState('')
  const [sourceError,setSourceError]=useState('')
  const [retry,setRetry]=useState(0)
  const transfer=useRef(null)
  const delivery=useRef(null)
  const attempts=useRef(0)
  function selectSource(next){
    attempts.current=0
    setSourceError('')
    if(next===original)setRetry(value=>value+1)
    else setOriginal(next)
  }

  useEffect(()=>{
    attempts.current=0
    setSourceError('')
  },[src,roomId,connected])

  useEffect(()=>{
    const video=videoRef.current
    if(!src || !connected || !video)return
    let active=true, hls, scheduled, closeOriginal, healthySince
    let lastProgress=performance.now(), lastPosition=video.currentTime, lastBuffer=0
    const controller=new AbortController()
    const route='original/'+roomId
    transfer.current=null
    delivery.current=null
    setTier('')
    function position(){
      const sync=latest.current
      if(!sync)return 0
      const elapsed=sync.status==='playing'?(performance.now()-sync.received)/1000+sync.delay:0
      return Math.max(0,sync.currentTime+elapsed)
    }
    function failed(){
      if(!active || scheduled!=null)return
      if(original){
        setSourceError('原片无法继续播放，已切回实时版')
        setOriginal(false)
        return
      }
      const delay=delays[attempts.current]
      if(delay==null){
        setSourceError('实时播放失败，请重试或切换原片')
        return
      }
      attempts.current++
      scheduled=setTimeout(()=>{
        if(active)setRetry(value=>value+1)
      },delay)
    }
    async function loadLive(){
      const {data}=await api.post('/'+route,{live:true},{signal:controller.signal,timeout:18000})
      if(!active)return
      setSourceInfo(data)
      const url=withBase('api/'+route+'/auto.m3u8')
      if((!isIOS || !video.canPlayType('application/vnd.apple.mpegurl')) && Hls.isSupported()){
        const startLevel=startingLevel(navigator.connection)
        hls=new Hls({
          startLevel,maxBufferLength:16,maxMaxBufferLength:24,backBufferLength:16,maxBufferSize:16*1000*1000,
          startPosition:position(),enableWorker:true,fragLoadingTimeOut:25000
        })
        delivery.current=monitor(hls,video,Hls.Events,setTier,data=>{transfer.current=data},
          ()=>latest.current?.waitingFor!=null,startLevel)
        hls.on(Hls.Events.ERROR,(_,event)=>{if(event.fatal)failed()})
        hls.loadSource(url)
        hls.attachMedia(video)
      }else{
        video.addEventListener('error',failed)
        video.src=url
      }
    }
    if(original)closeOriginal=openOriginal(video,roomId,position,failed,setSourceInfo)
    else loadLive().catch(failed)

    // A paused decoder or native stream can stop progressing without an error.
    // Allow long downloads and never treat an intentional pause as a stall.
    const watchdog=setInterval(()=>{
      const sync=latest.current
      const now=performance.now()
      const buffer=ahead(video)
      const moving=!video.paused && !video.seeking && video.readyState>=3 && video.currentTime>lastPosition
      if(moving){
        healthySince??=now
        if(now-healthySince>=10000)attempts.current=0
      }else healthySince=null
      if(document.hidden || !sync || video.ended || moving || buffer>lastBuffer+.2 ||
         (sync.status!=='playing' && sync.waitingFor==null) ||
         (video.paused && !video.seeking && video.readyState>=3 && buffer>=1.5)){
        lastProgress=now
      }else if(now-lastProgress>30000)failed()
      lastPosition=video.currentTime
      lastBuffer=buffer
    },2000)
    return ()=>{
      active=false
      delivery.current=null
      clearTimeout(scheduled)
      clearInterval(watchdog)
      controller.abort()
      if(closeOriginal){closeOriginal();return}
      video.removeEventListener('error',failed)
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  },[src,original,connected,roomId,retry,latest,videoRef])

  return {sourceInfo,original,selectSource,tier,sourceError,transfer,
    dismissError:()=>setSourceError(''),retry,delivery}
}
