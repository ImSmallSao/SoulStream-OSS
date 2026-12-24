// Shared by all VAAPI jobs on the device. The encoder owns the actual timeout.
const cooldowns=[30000,60000,120000,240000]

module.exports=class GpuGuard {
  constructor(){
    this.active=new Set()
    this.generation=0
    this.probe=null
    this.retryAt=0
    this.consecutive=0
    this.failures=0
    this.timeouts=0
    this.lastReason=null
    this.probes=0
    this.recoveries=0
  }
  available(now){
    return !this.probe && now>=this.retryAt
  }
  start(now){
    if(!this.available(now))return null
    const token=Object.freeze({generation:this.generation,probe:this.consecutive>0})
    this.active.add(token)
    if(token.probe){
      this.probe=token
      this.probes++
    }
    return token
  }
  // Each token is consumed once, even if both an error and a close arrive.
  finish(token){
    if(!this.active.delete(token))return false
    if(token===this.probe)this.probe=null
    return true
  }
  success(token,now){
    if(!this.finish(token) || !token.probe || token.generation!==this.generation)return
    this.consecutive=0
    this.retryAt=0
    this.recoveries++
  }
  failure(token,now,reason){
    if(!this.finish(token))return
    this.failures++
    if(reason==='timeout')this.timeouts++
    // One reset can kill multiple in-flight jobs. Only its first failure
    // advances backoff. Late exits cannot invalidate a successful probe.
    if(token.generation!==this.generation)return
    this.generation++
    this.lastReason=reason==='timeout'||reason==='exit' ? reason : 'error'
    this.retryAt=now+cooldowns[Math.min(this.consecutive,cooldowns.length-1)]
    this.consecutive++
  }
  cancel(token,now){
    this.finish(token)
  }
  status(now){
    const cooldownSeconds=Math.max(0,Math.ceil((this.retryAt-now)/1000))
    const state=this.probe?'probing':cooldownSeconds?'cooldown':this.consecutive?'ready':'healthy'
    return {state,cooldownSeconds,failures:this.failures,timeouts:this.timeouts,
      consecutive:this.consecutive,lastReason:this.lastReason,active:this.active.size,
      probes:this.probes,recoveries:this.recoveries}
  }
}
