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
    SELECT r.*, v.title as video_title, v.poster_url, v.duration as video_duration,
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

// 创建房间
router.post('/', authMiddleware, (req, res) => {
  const { name, videoId, isPrivate, password } = req.body;
  if (isPrivate && (typeof password !== 'string' || !password.trim())) {
    return res.status(400).json({ message: '请设置房间密码' });
  }

  if (!name || !videoId) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '房间名称和视频不能为空' });
  }

  const db = getDb();

  // 检查视频是否存在且可用
  const video = db.prepare("SELECT id FROM library_videos WHERE id=? AND status='ready'").get(videoId);
  if (!video) {
    return res.status(400).json({ code: 'VIDEO_NOT_READY', message: '视频不存在或正在读取影片信息' });
  }

  const stmt = db.prepare(`
    INSERT INTO rooms (name, video_id, owner_id, is_private, password)
    VALUES (?, ?, ?, ?, ?)
  `);
  const result = stmt.run(name, videoId, req.userId, isPrivate ? 1 : 0, password || null);

  res.json({
    id: result.lastInsertRowid,
    name,
    videoId,
    ownerId: req.userId,
    isPrivate: !!isPrivate,
    status: 'waiting',
    currentTime: 0
  });
});

// 房间详情
router.get('/:id', authMiddleware, (req, res) => {
  const db = getDb();
  const room = db.prepare(`
    SELECT r.*, v.title as video_title, v.poster_url, v.hls_path, v.duration as video_duration,
           u.username as owner_name
    FROM rooms r
    JOIN videos v ON r.video_id = v.id
    JOIN users u ON r.owner_id = u.id
    WHERE r.id = ?
  `).get(req.params.id);

  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }

  // 获取在线成员
  const members = db.prepare(`
    SELECT rm.*, u.username, u.avatar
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
  const { password } = req.body;
  const db = getDb();

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }

  if (room.is_private && room.owner_id !== req.userId && (!room.password || room.password !== password)) {
    return res.status(403).json({ code: 'WRONG_PASSWORD', message: '房间密码错误' });
  }

  // 检查是否已在房间
  const existing = db.prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, req.userId);
  if (!existing) {
    db.prepare(`
      INSERT INTO room_members (room_id, user_id, role)
      VALUES (?, ?, CASE WHEN ? = ? THEN 'host' ELSE 'viewer' END)
    `).run(roomId, req.userId, room.owner_id, req.userId);
  } else {
    db.prepare('UPDATE room_members SET is_online = 1 WHERE room_id = ? AND user_id = ?')
      .run(roomId, req.userId);
  }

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
  res.json({ success: true });
});

module.exports = router;
