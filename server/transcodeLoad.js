// One controller per source revision. Time only completed encodes, never network transfers.
const tiers=['smooth','standard','high']
const minimum=(a,b)=>tiers[Math.min(tiers.indexOf(a),tiers.indexOf(b))]
const idleMs=20000

class TranscodeLoad {
  constructor(video){
    this.video=video
    this.clients=new Map()
    this.samples=new Map()
    this.cap=null
    this.reason=''
    this.healthySince=null
    this.last=null
    this.generation=0
  }
  expire(now){
    for(const [id,c] of this.clients)if(now-c.at>idleMs)this.clients.delete(id)
    for(const [index,s] of this.samples)if(now-s.at>idleMs)this.samples.delete(index)
    if(this.last && now-this.last.at>idleMs)this.healthySince=null
  }
  limit(tier,reason){
    if(this.cap===tier)return
    this.cap=tier
    this.reason=reason
    this.healthySince=null
    this.samples.clear()
    this.generation++
  }
  request(id,tier,now,preload=false){
    this.expire(now)
    if(!preload)this.clients.set(id,{tier,at:now})
    if(this.cap && tier==='smooth' && !preload)this.limit('smooth','跟随较低的播放档位')
    return this.cap?minimum(this.cap,tier):tier
  }
  // Two independent bitrates on a shared device can consume all available
  // time even if neither individual encode has hit 3.2s yet. Only intervene
  // on sustained encoder pressure AND a viewer about to run dry.
  predict(now,atRisk){
    this.expire(now)
    if(this.cap || !atRisk)return
    const requested=new Set([...this.clients.values()].map(c=>c.tier))
    if(requested.size<2)return
    if([...this.samples.values()].filter(s=>s.ms>=2600).length>=2)
      this.limit([...requested].reduce(minimum),'双档连续转码偏慢，播放缓存不足')
  }
  record(index,ms,now,generation){
    this.expire(now)
    if(generation!==this.generation)return
    this.last={ms,at:now}
    if(this.cap){
      if(ms>2800)this.healthySince=null
      else {
        this.healthySince??=now
        if(now-this.healthySince>=60000){
          this.limit(null,'')
          return
        }
      }
      if(this.cap==='smooth')return
    }
    const requested=new Set(Array.from(this.clients.values(),c=>c.tier))
    if(!this.cap && requested.size<2){
      this.samples.clear()
      return
    }
    // Both encodes of one segment count as a single observation.
    const worst=Math.max(this.samples.get(index)?.ms||0,ms)
    this.samples.set(index,{ms:worst,at:now})
    if(this.samples.size>3)this.samples.delete(this.samples.keys().next().value)
    const recent=[...this.samples.values()]
    if(recent.filter(s=>s.ms>=4000).length>=2){
      this.limit('smooth','多个分片转码耗时达到 4 秒')
    }else if(recent.filter(s=>s.ms>=3200).length>=2){
      this.limit(this.cap?'smooth':[...requested].reduce(minimum),'多个分片转码耗时达到 3.2 秒')
    }
  }
  status(now){
    this.expire(now)
    return {video:this.video,clients:this.clients.size,cap:this.cap,reason:this.reason,
      ms:this.last?.ms,healthy:this.healthySince===null?0:Math.floor((now-this.healthySince)/1000)}
  }
}
module.exports=TranscodeLoad
