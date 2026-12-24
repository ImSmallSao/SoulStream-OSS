// Count only contiguous media. A later range cannot play through a gap by itself.
export function ahead(video){
  const ranges=video.buffered
  const at=video.currentTime
  for(let i=0;i<ranges.length;i++){
    if(ranges.start(i)<=at && ranges.end(i)>at)return ranges.end(i)-at
  }
  return 0
}

// Count only distinct local stalls in the last minute. Neither the peer's
// slowdown nor a user gesture should penalize this connection.
export function waitPolicy(){
  let stalls=[], revision=null, playableAt=null, count=0
  return (state,now,buffer,localStall,weak)=>{
    if(state.action==='seek' || (state.status!=='playing' && state.waitingFor==null))stalls=[]
    if(state.waitingFor==null)return 0
    if(revision!==state.revision){
      revision=state.revision
      playableAt=null
      stalls=stalls.filter(t=>now-t<60000)
      count=localStall && state.action==='wait' ? stalls.push(now) : 0
    }
    // Anchor the grace period at the first useful bytes, not when the network
    // first stalled. A long fetch must not immediately spend the whole reserve.
    if(buffer>=1.5)playableAt??=now
    const elapsed=playableAt==null?0:now-playableAt
    if(elapsed>=10000)return 1.5
    if(elapsed>=6000)return 3
    if(count>=3)return weak?11.5:9
    if(count===2)return weak?7.5:6
    return 3.8
  }
}

// Keep corrections inside the server's 350 ms tolerance. A paused HLS player
// may not cross a tiny timestamp hole at a segment boundary without a seek.
export function recovery(video,target,elapsed,decoderRetries=0,reserve=elapsed<3000?3.8:1.5){
  if(!video.paused || video.seeking || !video.readyState || video.error || video.ended)
    return {ready:false}
  const at=video.currentTime
  if(Math.abs(at-target)>=.3)return {ready:false,seek:target}
  const len=ahead(video)
  const nearEnd=Number.isFinite(video.duration) && at+len>=video.duration-.25
  if(video.readyState>=3 && (len>=reserve || nearEnd))return {ready:true}
  // Some browsers keep HAVE_CURRENT_DATA after bytes arrive during a long
  // pause. Wake the decoder inside the buffered range, never signal ready
  // solely because the network download has finished.
  if(video.readyState===2 && len>=reserve && elapsed>=1500 && decoderRetries<2){
    const seek=target+(decoderRetries===0 ? .12 : .2)
    if(seek>=at && seek<at+len)return {ready:false,seek,wake:true}
  }
  if(elapsed>=750 && len<.2){
    const ranges=video.buffered
    for(let i=0;i<ranges.length;i++){
      const start=ranges.start(i)
      if(start>at && start-at<.25 && start>=target && start-target<.25 && ranges.end(i)-start>.1)
        return {ready:false,seek:start+.02}
    }
  }
  return {ready:false}
}
