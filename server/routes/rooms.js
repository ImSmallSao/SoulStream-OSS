const express = require('express');
const { getDb } = require('../db');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

// 公开房间列表
router.get('/', authMiddleware, (req, res) => {
  const db = getDb();
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const offset = (page - 1) * limit;

  const rooms = db.prepare(`
    SELECT r.*, COALESCE(v.display_title,NULLIF(v.nfo_title,''),v.title) as video_title, v.poster_url, v.duration as video_duration,
           u.username as owner_name,
           (SELECT COUNT(*) FROM room_members WHERE room_id = r.id AND is_online = 1) as member_count
    FROM rooms r
    JOIN videos v ON r.video_id = v.id
    JOIN users u ON r.owner_id = u.id
    WHERE r.is_private = 0
    ORDER BY r.created_at DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);

  const { count } = db.prepare(`SELECT COUNT(*) as count FROM rooms WHERE is_private = 0`).get();

  for (const room of rooms) delete room.password;
  res.json({ rooms, total: count, page, limit });
});

// Only show live invitations visible to this account. Password rooms stay link-only.
router.get('/home', authMiddleware, (req,res) => {
  const db=getDb()
  const invite=db.prepare(`SELECT r.id AS roomId, u.username AS host, r.video_id
    FROM rooms r JOIN users u ON u.id=r.owner_id JOIN library_videos v ON v.id=r.video_id
    WHERE (r.is_private=0 OR r.partner_id=?) AND r.owner_id<>?
    AND EXISTS (SELECT 1 FROM room_members m WHERE m.room_id=r.id AND m.user_id=r.owner_id AND m.is_online=1)
    ORDER BY r.is_private DESC,r.id DESC LIMIT 1`).get(req.userId,req.userId)
  const featured=db.prepare(`SELECT v.id,v.title,v.display_title,v.nfo_title,v.filename,v.duration,v.resolution,v.poster_url,v.owner_id,v.folder_id,h.position
    FROM library_videos v LEFT JOIN watch_history h ON h.user_id=? AND h.video_id=v.id
    WHERE v.status='ready' AND (? IS NULL OR v.id=?)
    ORDER BY h.updated_at DESC,v.created_at DESC,v.id DESC LIMIT 1`).get(req.userId,invite?.video_id??null,invite?.video_id??null)
  if(featured)require('../movieInfo').decorate(db,featured)
  if(featured?.poster_url && !req.headers.cookie?.includes('soulMedia='))
    require('../middleware/auth').issueMediaCookie(res,req.userId)
  res.set('Cache-Control','private, no-store')
  res.json({invite,featured})
})

// 创建房间
router.post('/', authMiddleware, (req, res) => {
  const { name, videoId, isPrivate, password, partner, resume, autoWait } = req.body || {};
  if (isPrivate && (typeof password !== 'string' || !password.trim())) {
    return res.status(400).json({ message: '请设置房间密码' });
  }

  if (typeof name !== 'string' || !name.trim() || !['string','number'].includes(typeof videoId) || !/^\d+$/.test(videoId)) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '房间名称和视频不能为空' });
  }

  const db = getDb();

  // 检查视频是否存在且可用
  const video = db.prepare("SELECT id FROM library_videos WHERE id=? AND status='ready'").get(videoId);
  if (!video) {
    return res.status(400).json({ code: 'VIDEO_NOT_READY', message: '视频不存在或正在读取影片信息' });
  }

  let partnerId=null
  if(partner!=null){
    if(isPrivate || typeof partner!=='string')return res.status(400).json({message:'请只选择一种房间权限'})
    partnerId=db.prepare('SELECT id FROM users WHERE username=? AND id<>? AND is_banned=0').get(partner.trim(),req.userId)?.id
    if(!partnerId)return res.status(400).json({message:'请填写对方的有效用户名'})
  }
  const privateRoom=!!(isPrivate || partnerId)
  const start=resume===true ? db.prepare('SELECT position FROM watch_history WHERE user_id=? AND video_id=?').get(req.userId,videoId)?.position||0 : 0
  const stmt = db.prepare(`
    INSERT INTO rooms (name, video_id, owner_id, is_private, password, partner_id, current_time, auto_wait)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(name, videoId, req.userId, privateRoom ? 1 : 0, isPrivate ? password : null, partnerId, start, autoWait===false ? 0 : 1);

  req.app.locals.roomCreated?.(Number(result.lastInsertRowid))
  res.json({
    id: result.lastInsertRowid,
    name,
    videoId,
    ownerId: req.userId,
    isPrivate: privateRoom,
    status: 'waiting',
    currentTime: start
  });
});

// 房间详情
router.get('/:id', authMiddleware, (req, res) => {
  const db = getDb();
  const room = db.prepare(`
    SELECT r.*, COALESCE(v.display_title,NULLIF(v.nfo_title,''),v.title) as video_title, v.poster_url, v.duration as video_duration,
           u.username as owner_name
    FROM rooms r
    JOIN videos v ON r.video_id = v.id
    JOIN users u ON r.owner_id = u.id
    WHERE r.id = ?
  `).get(req.params.id);

  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }

  if(room.partner_id && room.partner_id!==req.userId && room.owner_id!==req.userId)
    return res.status(403).json({message:'仅限指定的两人加入'})
  // 获取在线成员
  const members = db.prepare(`
    SELECT rm.id, rm.room_id, rm.user_id, rm.role, rm.is_online, rm.joined_at, u.username, u.avatar
    FROM room_members rm
    JOIN users u ON rm.user_id = u.id
    WHERE rm.room_id = ? AND rm.is_online = 1
    ORDER BY rm.joined_at
  `).all(req.params.id);

  delete room.password;
  res.json({ room, members });
});

// 加入房间
router.post('/:id/join', authMiddleware, (req, res) => {
  const roomId = req.params.id;
  const { password } = req.body || {};
  const db = getDb();

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }

  if (room.partner_id && room.partner_id !== req.userId && room.owner_id !== req.userId) {
    return res.status(403).json({message:'仅限指定的两人加入'});
  }
  if (room.is_private && room.owner_id !== req.userId && room.partner_id !== req.userId && (!room.password || room.password !== password)) {
    return res.status(403).json({ code: 'WRONG_PASSWORD', message: '房间密码错误' });
  }

  // Only a live socket establishes presence.
  res.json({ success: true, roomId });
});

// 离开房间
router.post('/:id/leave', authMiddleware, (req, res) => {
  const id=Number(req.params.id)
  if(!Number.isSafeInteger(id))return res.sendStatus(400)
  req.app.locals.leaveRoom(id,req.userId)
  res.json({ success: true });
});

// 删除房间（仅限房主）
router.delete('/:id', authMiddleware, (req, res) => {
  const db = getDb();
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);

  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }

  if (room.owner_id !== req.userId) {
    return res.status(403).json({ code: 'NOT_OWNER', message: '只有房主可以关闭房间' });
  }

  db.prepare('DELETE FROM rooms WHERE id = ?').run(req.params.id);
  req.app.locals.roomClosed?.(Number(req.params.id))
  res.json({ success: true });
});

module.exports = router;
