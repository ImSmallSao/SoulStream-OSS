const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { getDb } = require('../db');
const { authMiddleware, requireAdmin, requireReviewer, getClientIp, ROLE_LEVEL } = require('../middleware/auth');

const router = express.Router();

function auditLog(adminId, action, targetType, targetId, details, ip) {
  const db = getDb();
  db.prepare(`INSERT INTO audit_logs (admin_id, action, target_type, target_id, details, ip)
              VALUES (?, ?, ?, ?, ?, ?)`)
    .run(adminId, action, targetType, targetId, details ? JSON.stringify(details) : null, ip);
}

function genInviteCode() {
  return crypto.randomBytes(8).toString('hex').toUpperCase();
}

// ============ 用户管理 ============

// 用户列表（仅管理员）
router.get('/users', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const offset = (page - 1) * limit;
  const keyword = req.query.keyword || '';
  const role = req.query.role || '';

  let where = '1=1';
  const params = [];
  if (keyword) {
    where += ' AND username LIKE ?';
    params.push(`%${keyword}%`);
  }
  if (role) {
    where += ' AND role = ?';
    params.push(role);
  }

  const users = db.prepare(`
    SELECT id, username, role, is_banned, banned_reason, banned_until,
           must_change_password, created_at
    FROM users WHERE ${where}
    ORDER BY id ASC LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const { count } = db.prepare(`SELECT COUNT(*) as count FROM users WHERE ${where}`).get(...params);

  res.json({ users, total: count, page, limit });
});

// 管理员创建用户
router.post('/users', authMiddleware, requireAdmin, async (req, res) => {
  const { username, password, role = 'user' } = req.body;
  if (!username || !password) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '用户名和密码必填' });
  }
  if (username.length < 3 || username.length > 20) {
    return res.status(400).json({ code: 'INVALID_USERNAME', message: '用户名长度需3-20字符' });
  }
  if (password.length < 8) {
    return res.status(400).json({ code: 'INVALID_PASSWORD', message: '密码至少8位' });
  }
  if (!['user', 'reviewer', 'admin'].includes(role)) {
    return res.status(400).json({ code: 'INVALID_ROLE', message: '角色无效' });
  }

  // admin 只能创建比自身权限低的角色
  if (ROLE_LEVEL[role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '不能创建同级或更高级别的账号' });
  }

  const db = getDb();
  const hash = await bcrypt.hash(password, 10);
  try {
    const result = db.prepare(`
      INSERT INTO users (username, password, role, must_change_password)
      VALUES (?, ?, ?, 1)
    `).run(username, hash, role);
    auditLog(req.userId, 'create_user', 'user', result.lastInsertRowid, { username, role }, getClientIp(req));
    res.json({ id: result.lastInsertRowid, username, role, mustChangePassword: true });
  } catch (e) {
    if (e.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ code: 'USERNAME_EXISTS', message: '用户名已存在' });
    }
    throw e;
  }
});

// 修改用户角色
router.put('/users/:id/role', authMiddleware, requireAdmin, (req, res) => {
  const { role } = req.body;
  if (!['user', 'reviewer', 'admin'].includes(role)) {
    return res.status(400).json({ code: 'INVALID_ROLE', message: '角色无效' });
  }
  const db = getDb();
  const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
  }
  // 不能修改同级或更高级别
  if (ROLE_LEVEL[target.role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法修改同级或更高级别用户' });
  }
  if (ROLE_LEVEL[role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '不能赋予同级或更高级别角色' });
  }
  // 不能修改自己
  if (target.id === req.userId) {
    return res.status(400).json({ code: 'CANNOT_MODIFY_SELF', message: '不能修改自己的角色' });
  }
  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, target.id);
  auditLog(req.userId, 'change_role', 'user', target.id, { from: target.role, to: role }, getClientIp(req));
  res.json({ success: true });
});

// 重置用户密码
router.post('/users/:id/reset-password', authMiddleware, requireAdmin, async (req, res) => {
  const { newPassword } = req.body;
  const db = getDb();
  const target = db.prepare("SELECT id, role, username FROM users WHERE id = ?").get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
  }
  if (ROLE_LEVEL[target.role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法操作此用户' });
  }
  if (target.id === req.userId) {
    return res.status(400).json({ code: 'CANNOT_RESET_SELF', message: '不能重置自己的密码，请使用修改密码功能' });
  }
  const pwd = newPassword || crypto.randomBytes(4).toString('hex'); // 8位
  const hash = await bcrypt.hash(pwd, 10);
  db.prepare("UPDATE users SET password = ?, must_change_password = 1 WHERE id = ?").run(hash, target.id);
  auditLog(req.userId, 'reset_password', 'user', target.id, { username: target.username }, getClientIp(req));
  res.json({ newPassword: pwd });
});

// 封禁/解封用户
router.post('/users/:id/ban', authMiddleware, requireAdmin, (req, res) => {
  const { banned, reason, bannedUntil } = req.body;
  const db = getDb();
  const target = db.prepare("SELECT id, role, username, is_banned FROM users WHERE id = ?").get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
  }
  if (ROLE_LEVEL[target.role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法操作此用户' });
  }
  if (target.id === req.userId) {
    return res.status(400).json({ code: 'CANNOT_BAN_SELF', message: '不能封禁自己' });
  }

  if (banned) {
    db.prepare("UPDATE users SET is_banned = 1, banned_reason = ?, banned_until = ? WHERE id = ?")
      .run(reason || null, bannedUntil || null, target.id);
    auditLog(req.userId, 'ban_user', 'user', target.id, { reason, bannedUntil }, getClientIp(req));
  } else {
    db.prepare("UPDATE users SET is_banned = 0, banned_reason = NULL, banned_until = NULL WHERE id = ?")
      .run(target.id);
    auditLog(req.userId, 'unban_user', 'user', target.id, null, getClientIp(req));
  }
  res.json({ success: true });
});

// 删除用户
router.delete('/users/:id', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const target = db.prepare("SELECT id, role, username FROM users WHERE id = ?").get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
  }
  if (ROLE_LEVEL[target.role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法删除此用户' });
  }
  if (target.id === req.userId) {
    return res.status(400).json({ code: 'CANNOT_DELETE_SELF', message: '不能删除自己' });
  }

  // 检查是否是最后一个管理员
  if (target.role === 'admin') {
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
    if (adminCount <= 1) {
      return res.status(400).json({ code: 'LAST_ADMIN', message: '系统至少保留一名管理员' });
    }
  }

  // 删除用户关联数据
  const fs = require('fs');
  const path = require('path');
  const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');
  const STREAM_DIR = process.env.STREAM_DIR || path.join(__dirname, '..', '..', 'streams');

  // 先收集需要删除的视频文件路径
  const userVideos = db.prepare('SELECT id FROM videos WHERE owner_id = ?').all(target.id);
  const userRooms = db.prepare('SELECT id FROM rooms WHERE owner_id = ?').all(target.id);

  const tx = db.transaction(() => {
    // 删除用户上传的视频记录
    userVideos.forEach(v => {
      db.prepare('DELETE FROM videos WHERE id = ?').run(v.id);
    });

    // 删除用户创建的房间及关联数据
    userRooms.forEach(r => {
      db.prepare('DELETE FROM chat_messages WHERE room_id = ?').run(r.id);
      db.prepare('DELETE FROM room_members WHERE room_id = ?').run(r.id);
      db.prepare('DELETE FROM rooms WHERE id = ?').run(r.id);
    });

    db.prepare("DELETE FROM chat_messages WHERE user_id = ?").run(target.id);
    db.prepare("DELETE FROM room_members WHERE user_id = ?").run(target.id);
    db.prepare("UPDATE user_restrictions SET created_by = NULL WHERE created_by = ?").run(target.id);
    db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
  });
  tx();

  // 事务提交后再删除文件，避免事务中混用文件 IO
  userVideos.forEach(v => {
    [path.join(UPLOAD_DIR, String(v.id)), path.join(STREAM_DIR, String(v.id))].forEach(dir => {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  auditLog(req.userId, 'delete_user', 'user', target.id, { username: target.username }, getClientIp(req));
  res.json({ success: true });
});

// ============ 邀请码管理 ============

router.get('/invites', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const invites = db.prepare(`
    SELECT ic.*, u.username as creator_name
    FROM invite_codes ic
    LEFT JOIN users u ON ic.created_by = u.id
    ORDER BY ic.created_at DESC LIMIT 100
  `).all();
  res.json({ invites });
});

router.post('/invites', authMiddleware, requireAdmin, (req, res) => {
  const { role = 'user', maxUses = 1, expiresIn, note } = req.body;
  if (!['user', 'reviewer'].includes(role)) {
    return res.status(400).json({ code: 'INVALID_ROLE', message: '角色无效' });
  }
  if (ROLE_LEVEL[role] >= ROLE_LEVEL[req.userRole]) {
    return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '不能创建同级或更高级别邀请码' });
  }

  const db = getDb();
  const code = genInviteCode();
  let expiresAt = null;
  if (expiresIn) {
    const days = parseInt(expiresIn);
    if (days > 0) {
      expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }
  }

  const result = db.prepare(`
    INSERT INTO invite_codes (code, role, max_uses, created_by, expires_at, note)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(code, role, maxUses, req.userId, expiresAt, note || null);

  auditLog(req.userId, 'create_invite', 'invite', result.lastInsertRowid, { code, role, maxUses }, getClientIp(req));
  res.json({
    id: result.lastInsertRowid,
    code,
    role,
    maxUses,
    expiresAt,
    note
  });
});

router.delete('/invites/:id', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const result = db.prepare("DELETE FROM invite_codes WHERE id = ?").run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ code: 'INVITE_NOT_FOUND', message: '邀请码不存在' });
  }
  auditLog(req.userId, 'delete_invite', 'invite', req.params.id, null, getClientIp(req));
  res.json({ success: true });
});

// ============ 审计日志 ============

router.get('/audit-logs', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 50;
  const offset = (page - 1) * limit;

  const logs = db.prepare(`
    SELECT al.*, u.username as admin_name
    FROM audit_logs al
    LEFT JOIN users u ON al.admin_id = u.id
    ORDER BY al.created_at DESC LIMIT ? OFFSET ?
  `).all(limit, offset);
  const { count } = db.prepare("SELECT COUNT(*) as count FROM audit_logs").get();
  res.json({ logs, total: count, page, limit });
});

// ============ 系统设置 ============

router.get('/settings', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const rows = db.prepare("SELECT key, value, updated_at FROM system_settings").all();
  const settings = {};
  rows.forEach(r => settings[r.key] = { value: r.value, updatedAt: r.updated_at });
  res.json({ settings });
});

router.put('/settings', authMiddleware, requireAdmin, (req, res) => {
  const { settings } = req.body;
  if (!settings || typeof settings !== 'object') {
    return res.status(400).json({ code: 'INVALID_FORMAT', message: '参数格式错误' });
  }
  const db = getDb();
  const stmt = db.prepare("UPDATE system_settings SET value = ?, updated_at = datetime('now') WHERE key = ?");
  for (const [key, value] of Object.entries(settings)) {
    stmt.run(String(value), key);
    auditLog(req.userId, 'update_setting', 'setting', null, { key, value }, getClientIp(req));
  }
  res.json({ success: true });
});

// ============ 视频管理（reviewer+）============

router.get('/videos', authMiddleware, requireReviewer, (req, res) => {
  const db = getDb();
  const status = req.query.status || '';
  const where = status ? 'WHERE v.status = ?' : '';
  const videos = db.prepare(`
    SELECT v.*, u.username as owner_name
    FROM library_videos v
    JOIN users u ON v.owner_id = u.id
    ${where}
    ORDER BY v.created_at DESC LIMIT 100
  `).all(...(status ? [status] : []));
  res.json({ videos });
});

router.delete('/videos/:id', authMiddleware, requireReviewer, (req, res) => {
  const db = getDb();
  const video = db.prepare("SELECT * FROM library_videos WHERE id = ?").get(req.params.id);
  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在' });
  }

  // reviewer 不能删除 admin 的视频
  if (req.userRole === 'reviewer' && video.owner_id) {
    const owner = db.prepare("SELECT role FROM users WHERE id = ?").get(video.owner_id);
    if (owner && owner.role === 'admin') {
      return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法删除管理员的视频' });
    }
  }

  // 删除文件
  const fs = require('fs');
  const path = require('path');
  const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');
  const STREAM_DIR = process.env.STREAM_DIR || path.join(__dirname, '..', '..', 'streams');
  [path.join(UPLOAD_DIR, String(video.id)), path.join(STREAM_DIR, String(video.id))].forEach(dir => {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  });
  db.prepare("DELETE FROM videos WHERE id = ?").run(video.id);
  auditLog(req.userId, 'delete_video', 'video', video.id, { title: video.title }, getClientIp(req));
  res.json({ success: true });
});

// 审核视频
router.post('/videos/:id/review', authMiddleware, requireReviewer, (req, res) => {
  const { approved } = req.body;
  const db = getDb();
  const video = db.prepare("SELECT * FROM library_videos WHERE id = ?").get(req.params.id);
  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在' });
  }
  const newStatus = approved ? 'ready' : 'rejected';
  db.prepare("UPDATE videos SET status = ? WHERE id = ?").run(newStatus, video.id);
  auditLog(req.userId, approved ? 'approve_video' : 'reject_video', 'video', video.id, null, getClientIp(req));
  res.json({ success: true });
});

// ============ 房间管理（reviewer+）============

router.get('/rooms', authMiddleware, requireReviewer, (req, res) => {
  const db = getDb();
  const rooms = db.prepare(`
    SELECT r.*, v.title as video_title, u.username as owner_name,
           (SELECT COUNT(*) FROM room_members WHERE room_id = r.id AND is_online = 1) as member_count
    FROM rooms r
    JOIN videos v ON r.video_id = v.id
    JOIN users u ON r.owner_id = u.id
    ORDER BY r.created_at DESC LIMIT 100
  `).all();
  res.json({ rooms });
});

// 强制关闭房间
router.delete('/rooms/:id', authMiddleware, requireReviewer, (req, res) => {
  const db = getDb();
  const room = db.prepare("SELECT * FROM rooms WHERE id = ?").get(req.params.id);
  if (!room) {
    return res.status(404).json({ code: 'ROOM_NOT_FOUND', message: '房间不存在' });
  }
  if (room.owner_id) {
    const owner = db.prepare("SELECT role FROM users WHERE id = ?").get(room.owner_id);
    if (req.userRole === 'reviewer' && owner && owner.role === 'admin') {
      return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '无法关闭管理员的房间' });
    }
  }
  db.prepare("DELETE FROM rooms WHERE id = ?").run(room.id);
  auditLog(req.userId, 'close_room', 'room', room.id, { name: room.name }, getClientIp(req));
  res.json({ success: true });
});

// ============ 仪表盘统计 ============

router.get('/stats', authMiddleware, requireAdmin, (req, res) => {
  const db = getDb();
  const stats = {
    userCount: db.prepare("SELECT COUNT(*) as c FROM users").get().c,
    adminCount: db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c,
    bannedCount: db.prepare("SELECT COUNT(*) as c FROM users WHERE is_banned = 1").get().c,
    videoCount: db.prepare("SELECT COUNT(*) as c FROM library_videos WHERE status = 'ready'").get().c,
    pendingVideoCount: db.prepare("SELECT COUNT(*) as c FROM library_videos WHERE status = 'pending' OR status = 'processing'").get().c,
    roomCount: db.prepare("SELECT COUNT(*) as c FROM rooms").get().c,
    activeRoomCount: db.prepare("SELECT COUNT(DISTINCT room_id) as c FROM room_members WHERE is_online = 1").get().c,
    inviteCount: db.prepare("SELECT COUNT(*) as c FROM invite_codes WHERE used_count < max_uses AND (expires_at IS NULL OR expires_at > datetime('now'))").get().c,
  };
  res.json({ stats });
});

module.exports = router;
