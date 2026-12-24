"""Local SoulStream dual-browser playback verification. Run after building the player with python3 -u tests/playback.py [cases]."""
import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import traceback
from playwright.async_api import async_playwright, Error

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CASES = ('steady', 'stall', 'repeat', 'holdseek', 'manual', 'pause', 'leave', 'source')
SEED = """
require('./server/config')
const db = require('./server/db')
db.init()
const d = db.getDb()
d.exec("INSERT INTO users(username,password,role) VALUES ('A','x','admin'),('B','x','user')")
d.prepare("INSERT INTO videos(title,duration,status,owner_id) VALUES ('Test',?,'ready',1)").run(+process.env.SECONDS_QA)
d.exec("INSERT INTO rooms(name,video_id,owner_id) VALUES ('QA',1,1)")
const sign = require('./server/node_modules/jsonwebtoken').sign
console.log(JSON.stringify([1,2].map(userId=>sign({userId},process.env.JWT_SECRET,{expiresIn:'30m'}))))
d.close()
"""

@asynccontextmanager
async def sandbox(movie, duration, captions=False):
    with tempfile.TemporaryDirectory(prefix='soulstream-playback-') as td:
        target=Path(td)/'uploads/1/original.mp4'
        target.parent.mkdir(parents=True)
        shutil.copyfile(movie,target)
        if captions:
            directory=Path(td)/'streams/1/subtitles'
            directory.mkdir(parents=True)
            (directory/'index.json').write_text(json.dumps({'tracks':[
                {'file':'test.vtt','lang':'zh-CN','label':'简体中文'}
            ]}))
            (directory/'test.vtt').write_text('WEBVTT\n\n00:00:00.000 --> 00:00:25.000\n双端字幕测试\n',encoding='utf8')
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        prefix=os.getenv('BASE_PATH','').rstrip('/')
        env={'BASE_PATH':prefix,'HOST':'127.0.0.1','PORT':str(port),'PATH':os.environ['PATH'],'NODE_ENV':'test',
             'DATA_DIR':td,'HOME':td,'TMPDIR':td,'SECONDS_QA':str(duration),
             'HW_ACCEL':os.getenv('HW_ACCEL','cpu')}
        for key in ['FFMPEG_DIR','VAAPI_DEVICE','LIVE_MAX_WORKERS','LIVE_CACHE_MIB','LIVE_PREFETCH_SECONDS']:
            if os.getenv(key): env[key]=os.environ[key]
        output=subprocess.check_output(['node','-e',SEED],cwd=ROOT,env=env,text=True)
        tokens=json.loads(output.splitlines()[-1])
        with open(Path(td)/'server.log','w+') as log:
            proc=subprocess.Popen(['node','server/server.js'],cwd=ROOT,env=env,
                                  stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
            try:
                for _ in range(160):
                    if proc.poll() is not None: raise RuntimeError('Server exited')
                    if 'Server Running' in (Path(td)/'server.log').read_text():break
                    await asyncio.sleep(.05)
                else: raise TimeoutError('Waiting for server')
                yield f'http://127.0.0.1:{port}{prefix}', tokens
            except Exception:
                print((Path(td)/'server.log').read_text()[-2000:])
                raise
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid,signal.SIGTERM)
                    try:proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        os.killpg(proc.pid,signal.SIGKILL)
                        proc.wait()

# Limit measurements to the buffered range that actually contains the playhead.
PROBE = """() => {
  const v=document.querySelector('video')
  if(!v)throw Error('no video')
  let ahead=0
  for(let i=0;i<v.buffered.length;i++)
    if(v.buffered.start(i)<=v.currentTime && v.buffered.end(i)>v.currentTime)
      ahead=v.buffered.end(i)-v.currentTime
  return [+v.currentTime.toFixed(3),+ahead.toFixed(2),v.paused,v.readyState,v.seeking,
    document.body.innerText.includes('保持暂停'),v.error?.code||0]
}"""
INIT = """window.qatrace=[]
for(const type of ['waiting','playing','pause','seeked','ended','error'])
  document.addEventListener(type, e=>{
    if(e.target.tagName==='VIDEO')qatrace.push([type,+e.target.currentTime.toFixed(3)])
  },true)
localStorage.setItem('soulstream-auth',JSON.stringify(%s))
"""

async def check(pw,browser,base,tokens,case):
    t0=time.monotonic()
    def log(*args):print(case,round(time.monotonic()-t0,3),*args,flush=True)
    errors=[]
    actions=[[],[]]
    acks=[{},{}]
    pages=[]
    levels=[set(),set()]
    gates=[asyncio.Event() for _ in range(2 if case=='repeat' else int(case in ['stall','holdseek','manual']))]
    monitor=await pw.request.new_context(base_url=base,extra_http_headers={'Authorization':'Bearer '+tokens[0]})

    async def status(label):
        resp=await monitor.get(base+'/api/live-status')
        assert resp.ok,resp.status
        stats=await resp.json()
        log(label,json.dumps(stats,ensure_ascii=False))
        return stats

    async def route(r):
        index=int(re.search(r'-(\d+)\.ts$',r.request.url)[1])
        for gate,first in zip(gates,[1,3]):
            if index>=first and not gate.is_set():
                log('delaying',index)
                await gate.wait()
        try: await r.continue_()
        except Error:
            if not all(p.is_closed() for p in pages): raise

    async def make(i):
        p=await browser.new_page(viewport={'width':390,'height':844} if i else {'width':1100,'height':720},
                                 is_mobile=bool(i),has_touch=bool(i))
        pages.append(p)
        p.set_default_timeout(8000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        def segment(r):
            if r.url.endswith('.ts'):
                levels[i].add(r.headers.get("x-stream-tier"))
                log('segment',i,r.url.split('/')[-1],r.status,r.headers.get('x-stream-mode'),r.headers.get('x-stream-encode-ms'))
        p.on('response',segment)
        def recv(x):
            if isinstance(x,str) and x.startswith(('42["player:sync"','42["room:state"')):
                data=json.loads(x[2:])[1]
                if data['action']!='force-sync':
                    actions[i].append(data)
                    if not i:log('sync',data['action'],data['revision'],round(data['currentTime'],3),data['status'])
        def sent(x):
            if isinstance(x,str) and x.startswith('42["player:heartbeat"'):
                data=json.loads(x[2:])[1]
                if data.get('ready'):
                    acks[i][data['revision']]=data.get('buffer')
        def connected(ws):
            ws.on('framereceived',recv)
            ws.on('framesent',sent)
        p.on('websocket',connected)
        user={'id':i+1,'role':'user' if i else 'admin','username':'AB'[i]}
        await p.add_init_script(INIT%json.dumps({'version':0,'state':{'user':user,'token':tokens[i],'isAuthenticated':True}}))
        if i and gates:await p.route(re.compile(r'/api/original/1/\w+-\d+\.ts$'),route)
        if i and os.getenv('SLOW_MBPS'):
            cd=await p.context.new_cdp_session(p)
            await cd.send('Network.enable')
            await cd.send('Network.emulateNetworkConditions',dict(offline=False,latency=55,uploadThroughput=500000,downloadThroughput=int(float(os.environ['SLOW_MBPS'])*125000)))
        await p.goto(base+'/#/room/1',timeout=20000)
        await p.wait_for_function("document.querySelector('video')?.readyState>=2",timeout=20000)
        return p

    async def wait_action(name,count=1,timeout=18):
        for _ in range(timeout*20):
            seen=[[d for d in seq if d['action']==name] for seq in actions]
            if min(map(len,seen))>=count:
                assert seen[0][count-1]['revision']==seen[1][count-1]['revision']
                return seen[0][count-1]
            await asyncio.sleep(.05)
        raise TimeoutError(f'Missing {name} #{count}')

    async def sample(label):
        rows=await asyncio.gather(a.evaluate(PROBE),g.evaluate(PROBE))
        log(label,*rows)
        assert not any(r[-1] for r in rows),rows
        return rows

    async def seek():
        await a.mouse.move(240,210)
        slider=a.get_by_label('播放进度')
        bb=await slider.bounding_box()
        duration=float(await slider.get_attribute('max'))
        x=bb['x']+8+(bb['width']-16)*64/duration
        y=bb['y']+bb['height']/2
        await a.mouse.move(bb['x']+18,y)
        await a.mouse.down()
        await a.mouse.move(x,y,steps=5)
        await a.mouse.up()
        s=await wait_action('seek')
        assert abs(s['currentTime']-64)<.8,s
        await asyncio.sleep(.25)
        for seq in actions:assert sum(e['action']=='seek' for e in seq)==1,seq
        return s

    async def playing(reference,seconds):
        await asyncio.sleep(seconds)
        r=await sample('playing')
        assert all(not x[2] and not x[4] and not x[5] and x[0]>reference+seconds-.9 for x in r),r
        assert abs(r[0][0]-r[1][0])<.45,r

    async def paused(reference):
        await asyncio.sleep(2.8)
        r=await sample('paused')
        assert all(x[2] and not x[5] and abs(x[0]-reference)<.35 for x in r),r
        assert not any(x['action']=='resume' for x in actions[0])

    try:
        log('begin',base)
        a,g=await asyncio.gather(make(0),make(1))
        if os.getenv('START_DELAY'):await asyncio.sleep(float(os.getenv('START_DELAY')))
        await a.get_by_label('播放影片',exact=True).click()
        await wait_action('play')
        if case=='steady':
            n=int(os.getenv('STEADY_SECONDS','35'))
            drift=[]
            prev=[0.,0.]
            for j in range(n):
                await asyncio.sleep(1)
                rows=await sample('steady')
                drift.append(abs(rows[0][0]-rows[1][0]))
                assert all(not r[2] and not r[4] and not r[5] and .45<r[0]-prev[i]<1.65 for i,r in enumerate(rows)),rows
                prev=[r[0] for r in rows]
                if j in [5,15,25]:await status('in-play')
            for pg in [a,g]:
                log('decoded',await pg.evaluate("""()=>{const v=document.querySelector('video'),q=v.getVideoPlaybackQuality()
                 return [v.videoWidth,v.videoHeight,q.totalVideoFrames,q.droppedVideoFrames]}"""))
            log('max_drift',round(max(drift),4))
            if os.getenv('SLOW_MBPS'):
                log('tiers',levels)
                assert 'smooth' in levels[1],levels
                assert 'standard' in levels[0],levels
            assert max(drift)<.45 and not any(e['action']=='wait' for e in actions[0])
        elif case=='source':
            # Wait for a periodic room clock before swapping sources.
            await playing(0,2.6)
            for pg in (a,g):
                await pg.get_by_text('双端字幕测试',exact=True).wait_for(state='visible')
            quality=a.get_by_label('播放画质',exact=True)
            for mode in ('source','auto'):
                await a.mouse.move(245 if mode=='source' else 255,210)
                await quality.select_option(mode)
                await a.wait_for_function('''direct=>{
                    const v=document.querySelector('video')
                    return v.readyState>=3 && !v.paused && (direct?
                        v.currentSrc.endsWith('/api/original/1/play'):v.currentSrc.startsWith('blob:'))
                }''',arg=mode=='source')
                start=await g.evaluate(PROBE)
                await playing(start[0],2)
                await a.mouse.move(212,211)
                assert await quality.input_value()==mode
                for pg in (a,g):
                    assert await pg.get_by_text('双端字幕测试',exact=True).is_visible()
            assert not any(e['action'] in ('pause','seek','wait') for e in actions[1])
        elif case in ('pause','leave'):
            await playing(0,6)
            if case=='leave':
                await status('before-seek')
                await seek()
                await status('after-seek')
                await asyncio.gather(a.close(),g.close())
                await asyncio.sleep(1.8)
                s=await status('after-leave')
                assert not s['active'] and not s['queue'],s
                await asyncio.sleep(3)
                f=await status('idle')
                assert not f['active'] and (s['gpu'],s['cpu'])==(f['gpu'],f['cpu']),f
            else:
                await g.mouse.move(110,100)
                await g.get_by_label('暂停播放',exact=True).tap()
                s=await wait_action('pause')
                await paused(s['currentTime'])
                paused_status=await status('after-pause')
                assert not paused_status['active'] and not paused_status['queue']
                await asyncio.sleep(2)
                later=await status('still-paused')
                assert (paused_status['cpu'],paused_status['gpu'])==(later['cpu'],later['gpu'])
                await g.mouse.move(120,100)
                await g.get_by_label('播放影片',exact=True).tap()
                s=await wait_action('play',2)
                await playing(s['currentTime'],2.5)
        else:
            for turn,gate in enumerate(gates,1):
                s=await wait_action('wait',turn,24)
                await asyncio.sleep(.75)
                r=await sample('hold')
                assert abs(s['currentTime']-(4 if turn==1 else 12))<.5,s
                assert all(x[2] and x[5] and abs(x[0]-s['currentTime'])<.4 for x in r),r
                if case=='manual':
                    await a.get_by_text('保持暂停',exact=True).first.click()
                    pause=await wait_action('pause')
                    gate.set()
                    await paused(pause['currentTime'])
                    break
                if case=='holdseek':
                    s=await seek()
                    assert s.get('waitingFor') and s['status']=='paused',s
                    await asyncio.sleep(.8)
                    assert all(x[2] and x[5] for x in await sample('after-seek'))
                await status('holding')
                await asyncio.sleep(float(os.getenv('EXTRA_WAIT','0')))
                gate.set()
                resume=await wait_action('resume',turn,22)
                assert abs(resume['currentTime']-s['currentTime'])<.35,resume
                log('ready_buffers',turn,[ack.get(s['revision']) for ack in acks])
                await sample('resume')
                await playing(resume['currentTime'],3)
            assert sum(e['action']=='wait' for e in actions[0])==len(gates),actions[0]
        final=await status('end')
        assert final['cacheBytes']<=final['maxBytes']
        if case=='steady' and os.getenv('EXPECT_RECOVERY'):
            assert final['guard']['recoveries']==1 and final['guard']['state']=='healthy'
        if case=='steady' and os.getenv('SLOW_MBPS') and final['prefetchSeconds']>=4:
            assert any(w['constrained'] for s in final['streams'] for w in s['windows'])
        assert not errors,errors
    finally:
        for gate in gates:gate.set()
        await monitor.dispose()
        for p in pages:
            if not p.is_closed():
                try:log('trace',await p.evaluate('qatrace'))
                except Error:pass
                await p.close()

async def main(cases,movie):
    if any(case not in CASES for case in cases): raise SystemExit('Cases: '+' '.join(CASES))
    if not movie.is_absolute() or not movie.is_file():raise SystemExit('Expected absolute test fixture MOVIE')
    if not (ROOT/'dist/index.html').is_file():raise SystemExit('Build staging before running playback verification')
    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',movie]))
    if 'holdseek' in cases and duration<71:raise SystemExit('holdseek needs 71s or longer')
    if 'leave' in cases and duration<65:raise SystemExit('leave needs 65s or longer')
    if 'steady' in cases and duration<=int(os.getenv('STEADY_SECONDS','35'))+1:raise SystemExit('steady: fixture too short')
    failures=[]
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
        for case in cases:
            try:
                async with sandbox(movie,duration,captions=case=='source') as (base,tokens):
                    await asyncio.wait_for(check(pw,browser,base,tokens,case),
                        timeout=80+max(2*float(os.getenv('EXTRA_WAIT','0')),int(os.getenv('STEADY_SECONDS','35'))))
                print('PASS',case,flush=True)
            except Exception:
                failures.append(case)
                traceback.print_exc()
                print('FAIL',case,flush=True)
        await browser.close()
    if failures:raise SystemExit('Failures: '+' '.join(failures))

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='soulstream-fixture-') as temp:
        if os.getenv('MOVIE'):
            movie=Path(os.environ['MOVIE'])
        else:
            movie=Path(temp)/'demo.mp4'
            subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-f','lavfi','-i',
                'testsrc2=size=480x270:rate=24000/1001','-t','125','-c:v','libx264',
                '-preset','ultrafast','-crf','29','-g','48','-an',str(movie)],check=True)
        asyncio.run(main(sys.argv[1:] or CASES,movie))
