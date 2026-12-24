// Each hold belongs to one playback revision. Late "ready" packets cannot
// restart playback after a manual pause, seek or subsequent stall.
module.exports=function roomBuffer(io,db,states,snapshot,onChange=()=>{}){
  const audience=id=>io.sockets.adapter.rooms.get('room:'+id)
  function cancel(state){
    if(!state)return
    clearTimeout(state.hold?.timer)
    state.hold=null
    state.revision=(state.revision||0)+1
  }
  function change(id,state,playing,action,p){
    state.status=playing?'playing':'paused'
    state.lastSyncTime=Date.now()
    db.prepare('UPDATE rooms SET status=?,current_time=? WHERE id=?').run(state.status,state.currentTime,id)
    onChange(id,state,action,p)
    io.to('room:'+id).emit('player:sync',snapshot(state,action))
  }
  function check(id){
    const state=states.get(id), peers=audience(id)
    if(!state?.hold)return
    if(!peers?.size){cancel(state);return}
    const now=Date.now()
    if([...peers].every(s=>{
      const ack=state.hold.reports.get(s)
      return ack?.ready && now-ack.at<15000
    })){
      cancel(state)
      change(id,state,true,'resume')
    }
  }
  // A slow download is recoverable while viewers still report their status.
  // Stop waiting on a silent client, or after two minutes without a recovery.
  function armTimeout(id,state,hold){
    const now=Date.now()
    let deadline=hold.started+120000
    for(const key of audience(id)||[]){
      const last=hold.reports.get(key)?.at ?? hold.started
      deadline=Math.min(deadline,last+30000)
    }
    if(now>=deadline){
      cancel(state)
      change(id,state,false,'timeout')
      return
    }
    hold.timer=setTimeout(()=>{
      if(states.get(id)===state && state.hold===hold)armTimeout(id,state,hold)
    },deadline-now)
  }
  // Starting a new wait (including a seek inside an existing one) invalidates
  // every acknowledgement for the previous position.
  function begin(id,state,userId){
    cancel(state)
    state.status='paused'
    const hold=state.hold={userId,reports:new Map(),started:Date.now()}
    armTimeout(id,state,hold)
  }
  function joined(id,socketId){
    const hold=states.get(id)?.hold
    if(hold && !hold.reports.has(socketId))
      hold.reports.set(socketId,{ready:false,at:Date.now()})
  }
  function report(socket,user,p){
    const {roomId:id,currentTime:t}=p||{}
    if(!Number.isSafeInteger(id)||!socket.rooms.has('room:'+id)||!Number.isFinite(t)||t<0)return
    const state=states.get(id)
    if(!state || p.revision!==state.revision)return
    const waiting=!!p.isBuffering
    const ready=!!state.hold && p.ready===true && !waiting && Math.abs(state.currentTime-t)<0.35
    socket.to('room:'+id).emit('member:state',{
      userId:user.userId,currentTime:t,isBuffering:waiting,revision:state.revision,ready
    })
    if(state.hold){
      state.hold.reports.set(socket.id,{ready,at:Date.now()})
      check(id)
    }else if(waiting && state.autoWait && state.status==='playing' &&
             audience(id)?.size>1 && Date.now()>=(state.ignoreUntil||0)){
      const now=snapshot(state,'wait').currentTime
      // Accept a delayed stall for up to two 4s segments only if the sender
      // has seen a recent room clock. Discard queued packets and pre-seek times.
      if(t>now+0.5 || t<now-8)return
      if(t<now-3 && (t<state.currentTime-.35 || !Number.isSafeInteger(p.serverTime) ||
         Math.abs(Date.now()-p.serverTime)>3000))return
      state.currentTime=Math.min(t,now)
      begin(id,state,user.userId)
      change(id,state,false,'wait',p)
    }
  }
  function toggle(socket,user,{roomId:id,enabled}={}){
    const state=states.get(id)
    if(!state||!socket.rooms.has('room:'+id)||state.ownerId!==user.userId||typeof enabled!=='boolean')return
    db.prepare('UPDATE rooms SET auto_wait=? WHERE id=?').run(enabled?1:0,id)
    state.autoWait=enabled
    if(!enabled && state.hold){
      cancel(state)
      change(id,state,true,'resume')
    }else io.to('room:'+id).emit('player:sync',snapshot(state,'settings'))
  }
  return {begin,joined,cancel,check,report,toggle}
}
