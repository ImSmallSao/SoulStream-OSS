// The authoritative position comes from the room. Client telemetry can only
// influence how far ahead to prepare, never where users are watching.
const causes=new Set(['network','encode','decode','gesture','seek','loading'])
function update(previous,p,position,holding,now){
  const valid=previous && now-previous.at<6500 && Math.abs(position-previous.position)<8
  const cause=causes.has(p.cause)?p.cause:'unknown'
  const weak=p.constrained===true || (p.isBuffering===true && cause==='network')
  return {
    position,at:now,holding,cause,
    buffer:Number.isFinite(p.buffer)?Math.min(48,Math.max(0,p.buffer)):0,
    since:valid?previous.since:now,
    weakUntil:weak?now+20000:valid?previous.weakUntil:0
  }
}
function target(signal,load,now){
  if(!signal || now-signal.at>6500)return 0
  if(load.cap || (load.last && now-load.last.at<20000 && load.last.ms>=2800))return 12
  if(now-signal.since<4000)return 12
  if(signal.weakUntil>now)return signal.holding?64:88
  if(signal.holding)return 32
  return now-signal.since>=30000?56:40
}
// Skip media that is already on the device. Include the partial segment at
// the frontier, and count only contiguous cached segments beyond it.
function windowFor(signal,load,now,duration,has,limit=88){
  const goal=Math.min(target(signal,load,now),limit)
  if(!goal)return {goal:0,ahead:0,count:0}
  const position=signal.position
  let index=Math.floor((position+signal.buffer+.12)/4)
  const end=Math.ceil(duration/4)
  while(index<end && has(index))index++
  const ahead=Math.min(duration-position,Math.max(signal.buffer,index*4-position))
  const count=Math.min(3,Math.floor((position+goal)/4)-index,end-index)
  return {goal, ahead:Math.max(0,Math.round(ahead)), index, count:Math.max(0,count)}
}
module.exports={update,target,windowFor,causes}
