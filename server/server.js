const config = require('./config');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const path = require('path');
const jwt = require('jsonwebtoken');

const { init: initDb, getDb } = require('./db');
const { JWT_SECRET, authMiddleware } = require('./middleware/auth');
if (!JWT_SECRET) {
  console.error('错误：未设置 JWT_SECRET 环境变量，请在 .env 中配置');
  process.exit(1);
}
const authRoutes = require('./routes/auth');
const videoRoutes = require('./routes/videos');
const roomRoutes = require('./routes/rooms');
const adminRoutes = require('./routes/admin');

const app = express();
const rootApp = express();
if (config.mount) rootApp.get(config.mount, (req,res,next) =>
  req.path === config.mount ? res.redirect(config.mount+'/') : next());
rootApp.use(config.mount || '/',app);
const server = http.createServer(rootApp);
const io = new Server(server, {
  path: config.mount + '/socket.io/',
  transports: ['websocket', 'polling'],
  pingTimeout: 60000,
  pingInterval: 25000
});

// 初始化数据库
initDb();
config.bootstrap(getDb());
const disk = videoRoutes.initDisk();

// 同步上传限制到系统设置（ env 优先）
{
  const db = getDb();
  const maxUploadMb = process.env.MAX_UPLOAD_SIZE_MB || '51200';
  db.prepare("UPDATE system_settings SET value = ? WHERE key = 'max_upload_size_mb'")
    .run(maxUploadMb);
}

// 中间件
app.use(express.json({ limit: '1mb' }));

// 媒体资源只允许登录用户访问。
const STREAM_DIR = process.env.STREAM_DIR || path.join(__dirname, '..', 'streams');
app.use('/streams', (req,res,next)=>{
  if (!/^\/\d+\/(poster\.jpg|subtitles\/(index\.json|[\w-]+\.vtt))$/.test(req.path)) return res.sendStatus(404);
  res.set('Cache-Control','private, no-store');
  if (req.headers.authorization) return authMiddleware(req,res,next);
  const token = req.headers.cookie?.match(/(?:^|;\s*)soulMedia=([^;]+)/)?.[1];
  try {
    const {sub} = jwt.verify(token, JWT_SECRET, {audience:'media'});
    if (!getDb().prepare('SELECT 1 FROM users WHERE id=? AND is_banned=0').get(sub)) return res.sendStatus(403);
    next();
  } catch { return res.sendStatus(401); }
});
app.get('/streams/:id/subtitles/index.json', (req,res) => {
  res.set('Cache-Control','no-store');
  if (!/^\d+$/.test(req.params.id)) return res.sendStatus(404);
  const file = path.resolve(STREAM_DIR,req.params.id,'subtitles','index.json');
  require('node:fs').readFile(file,'utf8',(err,data)=>{
    if(err) return res.json({tracks:[]});
    res.type('json').send(data);
  });
});
app.use('/streams', express.static(STREAM_DIR, {cacheControl:false}));

app.use('/api/auth', authRoutes);
require('./original').register(app,getDb(),disk,io);
app.use('/api/videos', videoRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/admin', adminRoutes);

// 公开站点设置
app.get('/api/settings', (req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT key, value FROM system_settings").all();
  const settings = {};
  rows.forEach(r => settings[r.key] = r.value);
  res.json({ settings });
});

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: Date.now() });
});

// ======== WebSocket 同步核心 ========

// 从 socket 获取用户信息（同时校验账号状态）
async function getUserFromSocket(socket) {
  try {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) return null;
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = getDb();
    const user = db.prepare("SELECT id, username, role, is_banned, banned_until FROM users WHERE id = ? AND must_change_password = 0").get(decoded.userId);
    if (!user) return null;

    // 检查封禁
    if (user.is_banned) {
      if (!user.banned_until || new Date(user.banned_until) > new Date()) {
        return { banned: true, reason: user.banned_reason };
      }
      db.prepare("UPDATE users SET is_banned = 0, banned_until = NULL WHERE id = ?").run(user.id);
    }

    return { userId: user.id, username: user.username, role: user.role };
  } catch {
    return null;
  }
}

// 校验用户是否为房间成员
function isRoomMember(roomId, userId) {
  const db = getDb();
  const member = db.prepare('SELECT id FROM room_members WHERE room_id = ? AND user_id = ? AND is_online = 1')
    .get(roomId, userId);
  return !!member;
}

// 内存中的房间播放状态（用于快速同步）
const roomStates = new Map();

function snapshot(state, action) {
  const serverTime = Date.now();
  const elapsed = state.status === 'playing' ? Math.max(0, serverTime - state.lastSyncTime) / 1000 : 0;
  return { action, revision:state.revision, waitingFor:state.hold?.userId, autoWait:state.autoWait, status: state.status, currentTime: state.currentTime + elapsed, serverTime };
}

setInterval(() => {
  for (const [roomId, state] of roomStates) {
    if (state.status === 'playing') {
      io.to(`room:${roomId}`).emit('player:sync', snapshot(state, 'force-sync'));
    }
  }
}, 2000);

// Checkpoint the room clock for each active viewer. Never take a seek from a heartbeat.
function checkpoint(state,userId,position,force=false){
  const now=Date.now()
  if(!force && now-(state.history.get(userId)||0)<10000)return
  state.history.set(userId,now)
  const db=getDb()
  const duration=db.prepare('SELECT duration FROM videos WHERE id=?').get(state.videoId)?.duration
  if(!Number.isFinite(position) || !(duration>0))return
  if(position<2 || duration-position<Math.min(30,duration*.05)){
    db.prepare('DELETE FROM watch_history WHERE user_id=? AND video_id=?').run(userId,state.videoId)
    return
  }
  db.prepare(`INSERT INTO watch_history(user_id,video_id,position,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id,video_id) DO UPDATE SET position=excluded.position,updated_at=excluded.updated_at`)
    .run(userId,state.videoId,position,now)
}

// Independent deadlines: other viewers coming and going must not reset host grace.
const emptyTimers=new Map()
const hostTimers=new Map()
function cancelTimer(timers,id){
  clearTimeout(timers.get(id))
  timers.delete(id)
}
function transferHost(id,owner){
  const db=getDb()
  const next=db.prepare(`SELECT m.user_id,u.username FROM room_members m
    JOIN users u ON u.id=m.user_id WHERE m.room_id=? AND m.is_online=1
    ORDER BY m.joined_at,m.id LIMIT 1`).get(id)
  if(!next)return
  const changed=db.transaction(()=>{
    const updated=db.prepare(`UPDATE rooms SET partner_id=CASE WHEN partner_id IS NOT NULL THEN owner_id END,owner_id=? WHERE id=? AND owner_id=?
      AND NOT EXISTS(SELECT 1 FROM room_members WHERE room_id=? AND user_id=? AND is_online=1)`)
      .run(next.user_id,id,owner,id,owner)
    if(!updated.changes)return false
    db.prepare("UPDATE room_members SET role=CASE WHEN user_id=? THEN 'host' ELSE 'viewer' END WHERE room_id=?")
      .run(next.user_id,id)
    return true
  })()
  if(!changed)return
  const state=roomStates.get(id)
  if(state)state.ownerId=next.user_id
  io.to('room:'+id).emit('room:host_changed',{newHostId:next.user_id,newHostName:next.username})
}

const live=require('./live')
const buffering=require('./roomBuffer')(io,getDb(),roomStates,snapshot,(id,state,action,p)=>{
  live.note(id,state,action,p)
  if(action==='timeout')live.releaseRoom(id,true)
})
function cleanupRoom(id){
  live.note(id,roomStates.get(id),'leave')
  live.releaseRoom(id)
  buffering.cancel(roomStates.get(id))
  roomStates.delete(id)
  cancelTimer(hostTimers,id)
  cancelTimer(emptyTimers,id)
  io.to('room:'+id).emit('error',{code:'ROOM_NOT_FOUND',message:'房间已关闭'})
  io.in('room:'+id).socketsLeave('room:'+id)
}
function scheduleEmpty(id,ms){
  cancelTimer(emptyTimers,id)
  emptyTimers.set(id,setTimeout(()=>{
    emptyTimers.delete(id)
    if(getDb().prepare('SELECT 1 FROM room_members WHERE room_id=? AND is_online=1').get(id))return
    getDb().prepare('DELETE FROM rooms WHERE id=?').run(id)
    cleanupRoom(id)
  },ms))
}
app.locals.roomCreated=id=>scheduleEmpty(id,120000)
app.locals.roomClosed=cleanupRoom
// Socket ids are local to a single process. Give rejoining clients a grace period.
getDb().exec("UPDATE room_members SET is_online=0,socket_id=NULL; UPDATE rooms SET status='paused' WHERE status='playing'")
for(const {id,owner_id} of getDb().prepare('SELECT id,owner_id FROM rooms').all()){
  scheduleEmpty(id,120000)
  hostTimers.set(id,setTimeout(()=>{hostTimers.delete(id);transferHost(id,owner_id)},30000))
}
function depart(id,userId,explicit,socketId){
  const db=getDb()
  const member=db.prepare('SELECT * FROM room_members WHERE room_id=? AND user_id=?').get(id,userId)
  if(!member || (socketId && member.socket_id!==socketId))return
  const room=db.prepare('SELECT owner_id FROM rooms WHERE id=?').get(id)
  if(!room)return
  if(member.is_online){
    const state=roomStates.get(id)
    if(state?.status==='playing' && state.history.has(userId))
      checkpoint(state,userId,snapshot(state,'leave').currentTime,true)
    state?.history.delete(userId)
    live.release(member.socket_id)
    db.prepare('UPDATE room_members SET is_online=0,socket_id=NULL WHERE id=?').run(member.id)
    io.sockets.sockets.get(member.socket_id)?.leave('room:'+id)
    const user=db.prepare('SELECT username FROM users WHERE id=?').get(userId)
    io.to('room:'+id).emit('room:member_leave',{userId,username:user.username})
  }else if(!explicit || !hostTimers.has(id) || room.owner_id!==userId)return

  if(room.owner_id===userId){
    cancelTimer(hostTimers,id)
    if(explicit)transferHost(id,userId)
    else hostTimers.set(id,setTimeout(()=>{
      hostTimers.delete(id)
      transferHost(id,userId)
    },30000))
  }
  buffering.check(id)
  if(!db.prepare('SELECT 1 FROM room_members WHERE room_id=? AND is_online=1').get(id)){
    live.note(id,roomStates.get(id),'leave')
    live.releaseRoom(id)
    scheduleEmpty(id,5000)
  }
}
app.locals.leaveRoom=(id,userId)=>depart(id,userId,true)

io.on('connection', async (socket) => {
  const user = await getUserFromSocket(socket);
  if (!user) {
    socket.emit('error', { code: 'AUTH_REQUIRED', message: '需要登录才能连接' });
    socket.disconnect();
    return;
  }

  if (user.banned) {
    socket.emit('error', { code: 'USER_BANNED', message: user.reason ? `账号已被封禁：${user.reason}` : '账号已被封禁' });
    socket.disconnect();
    return;
  }

  console.log(`[Socket] ${user.username} connected: ${socket.id}`);

  // 加入房间
  socket.on('room:join', ({ roomId, password }) => {
    if(!Number.isSafeInteger(roomId))return
    const db = getDb();
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);

    if (!room) {
      return socket.emit('error', { code: 'ROOM_NOT_FOUND', message: '房间不存在' });
    }

    if(room.partner_id && room.partner_id!==user.userId && room.owner_id!==user.userId)
      return socket.emit('error',{code:'FORBIDDEN',message:'仅限指定的两人加入'})
    // 私密房间校验密码
    if (room.is_private && room.owner_id !== user.userId && room.partner_id !== user.userId && (!room.password || room.password !== password)) {
      return socket.emit('error', { code: 'WRONG_PASSWORD', message: '房间密码错误' });
    }

    // 更新或插入成员记录
    const existing = db.prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?')
      .get(roomId, user.userId);

    if(existing?.socket_id && existing.socket_id!==socket.id){
      live.release(existing.socket_id)
      const previous=io.sockets.sockets.get(existing.socket_id)
      previous?.leave('room:'+roomId)
      previous?.emit('room:replaced',{roomId})
    }
    if (existing) {
      db.prepare('UPDATE room_members SET socket_id = ?, is_online = 1 WHERE id = ?')
        .run(socket.id, existing.id);
    } else {
      db.prepare(`
        INSERT INTO room_members (room_id, user_id, role, socket_id)
        VALUES (?, ?, CASE WHEN ? = ? THEN 'host' ELSE 'viewer' END, ?)
      `).run(roomId, user.userId, room.owner_id, user.userId, socket.id);
    }

    const wasEmpty=emptyTimers.has(roomId)
    cancelTimer(emptyTimers,roomId)
    if(room.owner_id===user.userId)cancelTimer(hostTimers,roomId)
    socket.join(`room:${roomId}`);

    // 初始化房间状态
    if (!roomStates.has(roomId)) {
      roomStates.set(roomId, {
        autoWait:room.auto_wait!==0, videoId:room.video_id, history:new Map(), revision:0, status: room.status,
        currentTime: room.current_time,
        lastSyncTime: Date.now(),
        ownerId: room.owner_id
      });
    }

    const state = roomStates.get(roomId);

    buffering.joined(roomId,socket.id)
    // 获取成员列表
    const members = db.prepare(`
      SELECT rm.user_id, rm.role, rm.is_online, u.username, u.avatar
      FROM room_members rm
      JOIN users u ON rm.user_id = u.id
      WHERE rm.room_id = ? AND rm.is_online = 1
      ORDER BY rm.joined_at
    `).all(roomId);

    // 发送房间状态给新成员
    socket.emit('room:state', {
      roomId,
      ...snapshot(state, 'join'),
      videoUrl: config.base + '/streams/' + room.video_id + '/master.m3u8',
      videoTitle: require('./movieInfo').name(db,room.video_id),
      isHost: room.owner_id === user.userId,
      allowSeek: Boolean(room.allow_seek),
      members
    });

    // 通知其他人
    socket.to(`room:${roomId}`).emit('room:member_join', {
      userId: user.userId,
      username: user.username,
      role: room.owner_id === user.userId ? 'host' : 'viewer',
      isOnline: true
    });

    if(wasEmpty && !hostTimers.has(roomId) && room.owner_id!==user.userId)
      transferHost(roomId,room.owner_id)
    console.log(`[Socket] ${user.username} joined room ${roomId}`);
  });

  // 离开房间
  socket.on('room:leave', ({ roomId }) => {
    if(Number.isSafeInteger(roomId) && socket.rooms.has('room:'+roomId)){
      depart(roomId,user.userId,true,socket.id)
      socket.leave('room:'+roomId)
    }
  });

  // 播放控制
  socket.on('player:clock', reply => {
    if (typeof reply === 'function') reply();
  });

  // Refresh after a backgrounded tab wakes up, without rejoining the room.
  socket.on('player:snapshot',({roomId}={})=>{
    if(!Number.isSafeInteger(roomId) || !socket.rooms.has('room:'+roomId))return
    const state=roomStates.get(roomId)
    if(state)socket.emit('player:sync',snapshot(state,'refresh'))
  })

  socket.on('room:seek-permission', ({roomId,allowed}={})=>{
    if(!Number.isSafeInteger(roomId)||typeof allowed!=='boolean'||!socket.rooms.has('room:'+roomId))return
    const result=getDb().prepare('UPDATE rooms SET allow_seek=? WHERE id=? AND owner_id=?')
      .run(Number(allowed),roomId,user.userId)
    if(!result.changes)return socket.emit('error',{code:'NOT_HOST',message:'只有房主可以修改进度权限'})
    io.to('room:'+roomId).emit('room:seek-permission',{allowed})
  })

  socket.on('player:action', ({ roomId, action, currentTime }) => {
    if (!socket.rooms.has(`room:${roomId}`) || !Number.isSafeInteger(roomId) ||
        !['play', 'pause', 'seek'].includes(action) || !Number.isFinite(currentTime) || currentTime < 0) return;
    const db = getDb();
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);

    if (!room) return;

    const guest = room.owner_id !== user.userId
    if (guest && action === 'seek' && !room.allow_seek) {
      const state=roomStates.get(roomId)
      if(state)socket.emit('player:sync',snapshot(state,'join'))
      return socket.emit('error', { code: 'NOT_HOST', message: '仅房主可调整进度' });
    }

    const state = roomStates.get(roomId);
    if (!state) return;

    // Only an authorized seek can move the timeline on behalf of a guest.
    if (guest && action !== 'seek') currentTime = snapshot(state, action).currentTime;
    const hold=state.hold
    if(hold && action!=='seek')currentTime=state.currentTime
    state.ignoreUntil=hold && action==='play' ? Date.now()+5000 : 0
    if(hold && action==='seek')buffering.begin(roomId,state,hold.userId)
    else buffering.cancel(state)
    if(hold && action!=='seek')live.note(roomId,state,action)
    if(action!=='play')live.releaseRoom(roomId,true)
    const now = Date.now();

    switch (action) {
      case 'play':
        state.status = 'playing';
        state.currentTime = currentTime;
        state.lastSyncTime = now;
        break;
      case 'pause':
        state.status = 'paused';
        state.currentTime = currentTime;
        break;
      case 'seek':
        state.currentTime = currentTime;
        if (state.status === 'playing') {
          state.lastSyncTime = now;
        }
        break;
    }

    // 持久化到数据库
    db.prepare('UPDATE rooms SET status = ?, current_time = ? WHERE id = ?')
      .run(state.status, state.currentTime, roomId);

    if(action!=='play'){
      for(const m of db.prepare('SELECT user_id FROM room_members WHERE room_id=? AND is_online=1').all(roomId))
        checkpoint(state,m.user_id,state.currentTime,true)
    }

    // 广播给房间内所有人
    io.to(`room:${roomId}`).emit('player:sync', {
      ...snapshot(state, action),
      triggeredBy: user.userId
    });

    console.log(`[Socket] Room ${roomId} ${action} at ${currentTime}s by ${user.username}`);
  });

  socket.on('player:heartbeat',p=>{
    const state=roomStates.get(p?.roomId)
    if(!state || state.revision!==p.revision || !socket.rooms.has('room:'+p.roomId))return
    if(state.status==='playing' || state.hold)
      live.heartbeat(socket.id,p.roomId,p,snapshot(state,'progress').currentTime,!!state.hold)
    buffering.report(socket,user,p)
    if(state.status!=='playing' || state.revision!==p.revision || p.isBuffering || p.loading ||
       !Number.isFinite(p.currentTime))return
    const position=snapshot(state,'progress').currentTime
    if(position>=2 && Math.abs(position-p.currentTime)<3)checkpoint(state,user.userId,position)
  })
  socket.on('room:auto-wait',p=>buffering.toggle(socket,user,p))

  // 聊天消息
  socket.on('chat:message', ({ roomId, content }) => {
    if (!content || !content.trim()) return;
    if (!isRoomMember(roomId, user.userId)) {
      return socket.emit('error', { code: 'NOT_IN_ROOM', message: '不在该房间中' });
    }

    const db = getDb();
    db.prepare('INSERT INTO chat_messages (room_id, user_id, content) VALUES (?, ?, ?)')
      .run(roomId, user.userId, content.trim());

    io.to(`room:${roomId}`).emit('chat:message', {
      userId: user.userId,
      username: user.username,
      content: content.trim(),
      time: Date.now()
    });
  });

  // 断开连接
  socket.on('disconnect', (reason) => {
    console.log(`[Socket] ${user.username} disconnected: ${reason}`);

    const memberships=getDb().prepare('SELECT room_id FROM room_members WHERE socket_id=? AND is_online=1').all(socket.id)
    for(const {room_id} of memberships)depart(room_id,user.userId,false,socket.id)
  })
});

app.use(express.static(path.join(__dirname,'../dist')));
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';

server.listen(PORT, HOST, () => {
  videoRoutes.startLibrary();
  console.log(`=================================`);
  console.log(` SoulStream Server Running`);
  console.log(` API:    http://${HOST}:${PORT}/api`);
  console.log(` WS:     ws://${HOST}:${PORT}/socket.io/`);
  console.log(`=================================`);
});
