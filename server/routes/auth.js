const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { getDb } = require('../db');
const { JWT_SECRET, authMiddleware, getClientIp } = require('../middleware/auth');

const router = express.Router();

function genToken(user) {
  return jwt.sign(
    { userId: user.id, username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function auditLog(adminId, action, targetType, targetId, details, ip) {
  const db = getDb();
  db.prepare(`INSERT INTO audit_logs (admin_id, action, target_type, target_id, details, ip)
              VALUES (?, ?, ?, ?, ?, ?)`)
    .run(adminId, action, targetType, targetId, details ? JSON.stringify(details) : null, ip);
}

function checkRestriction(userId, type, scope = 'global', scopeId = null) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM user_restrictions
    WHERE user_id = ? AND type = ? AND scope = ?
      AND (scope_id = ? OR (scope_id IS NULL AND ? IS NULL))
      AND (expires_at IS NULL OR expires_at > datetime('now'))
  `).all(userId, type, scope, scopeId, scopeId);
  return rows.length > 0;
}

// 验证邀请码
router.get('/invite/:code', (req, res) => {
  const db = getDb();
  const row = db.prepare(`
    SELECT ic.*, u.username as creator_name
    FROM invite_codes ic
    LEFT JOIN users u ON ic.created_by = u.id
    WHERE ic.code = ?
  `).get(req.params.code);

  if (!row) {
    return res.status(404).json({ code: 'INVITE_NOT_FOUND', message: '邀请码不存在' });
  }
  if (row.expires_at && new Date(row.expires_at) < new Date()) {
    return res.status(410).json({ code: 'INVITE_EXPIRED', message: '邀请码已过期' });
  }
  if (row.used_count >= row.max_uses) {
    return res.status(410).json({ code: 'INVITE_USED_UP', message: '邀请码已被使用完' });
  }

  res.json({
    code: row.code,
    role: row.role,
    creatorName: row.creator_name,
    expiresAt: row.expires_at,
    note: row.note
  });
});

// 邀请码注册（公开注册开启时允许不传 code）
router.post('/register-with-invite', async (req, res) => {
  const { code, username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '用户名和密码必填' });
  }
  if (username.length < 3 || username.length > 20) {
    return res.status(400).json({ code: 'INVALID_USERNAME', message: '用户名长度需为3-20个字符' });
  }
  if (password.length < 6) {
    return res.status(400).json({ code: 'INVALID_PASSWORD', message: '密码长度至少6位' });
  }

  const db = getDb();

  // 检查公开注册是否开启
  const allowReg = db.prepare("SELECT value FROM system_settings WHERE key = 'allow_registration'").get();
  const allowOpenReg = allowReg?.value === '1';

  let inviteRole = 'user';
  let inviteId = null;

  if (code) {
    const invite = db.prepare('SELECT * FROM invite_codes WHERE code = ?').get(code);
    if (!invite) return res.status(404).json({ code: 'INVITE_NOT_FOUND', message: '邀请码不存在' });
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      return res.status(410).json({ code: 'INVITE_EXPIRED', message: '邀请码已过期' });
    }
    if (invite.used_count >= invite.max_uses) {
      return res.status(410).json({ code: 'INVITE_USED_UP', message: '邀请码已被使用完' });
    }
    inviteRole = invite.role;
    inviteId = invite.id;
  } else if (!allowOpenReg) {
    return res.status(403).json({ code: 'REGISTRATION_DISABLED', message: '已关闭公开注册，请使用邀请码' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);

    let userId;
    if (inviteId) {
      // 事务：创建用户 + 消费邀请码
      const tx = db.transaction((inviteRole, hash, username, inviteId) => {
        const result = db.prepare("INSERT INTO users (username, password, role) VALUES (?, ?, ?)")
          .run(username, hash, inviteRole);
        db.prepare("UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ?").run(inviteId);
        return result.lastInsertRowid;
      });
      userId = tx(inviteRole, hash, username, inviteId);
    } else {
      const result = db.prepare("INSERT INTO users (username, password, role) VALUES (?, ?, ?)")
        .run(username, hash, 'user');
      userId = result.lastInsertRowid;
    }

    const user = db.prepare("SELECT id, username, role FROM users WHERE id = ?").get(userId);
    const token = genToken(user);
    res.json({ token, user });
  } catch (e) {
    if (e.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ code: 'USERNAME_EXISTS', message: '用户名已存在' });
    }
    console.error('[Register] error:', e);
    res.status(500).json({ code: 'INTERNAL_ERROR', message: '注册失败' });
  }
});

// 保留原 register，仅在开启公开注册时可用
router.post('/register', async (req, res) => {
  const db = getDb();
  const setting = db.prepare("SELECT value FROM system_settings WHERE key = 'allow_registration'").get();
  if (setting?.value !== '1') {
    return res.status(403).json({ code: 'REGISTRATION_DISABLED', message: '已关闭公开注册，请使用邀请码' });
  }
  // 公开注册模式：复用邀请码注册逻辑
  req.body.code = null;
  return router.handle({ ...req, url: '/register-with-invite', method: 'POST' }, res, () => {});
});

// 登录
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '用户名和密码不能为空' });
  }

  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);

  if (!user || !await bcrypt.compare(password, user.password)) {
    return res.status(401).json({ code: 'INVALID_CREDENTIALS', message: '用户名或密码错误' });
  }

  if (user.is_banned) {
    if (!user.banned_until || new Date(user.banned_until) > new Date()) {
      return res.status(403).json({
        code: 'USER_BANNED',
        message: user.banned_reason ? `账号已被封禁：${user.banned_reason}` : '账号已被封禁'
      });
    }
    db.prepare("UPDATE users SET is_banned = 0, banned_until = NULL WHERE id = ?").run(user.id);
  }

  const token = genToken(user);
  res.json({
    token,
    user: { id: user.id, username: user.username, role: user.role, avatar: user.avatar, mustChangePassword: !!user.must_change_password }
  });
});

// 获取当前用户
router.get('/me', authMiddleware, (req, res) => {
  const db = getDb();
  const user = db.prepare("SELECT id, username, role, avatar, must_change_password, created_at FROM users WHERE id = ?").get(req.userId);
  if (!user) {
    return res.status(404).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
  }
  res.json({
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      avatar: user.avatar,
      mustChangePassword: !!user.must_change_password,
      createdAt: user.created_at
    }
  });
});

// 修改自己的密码
router.post('/change-password', authMiddleware, async (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ code: 'MISSING_FIELDS', message: '请提供旧密码和新密码' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ code: 'INVALID_PASSWORD', message: '新密码长度至少6位' });
  }

  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.userId);
  if (!await bcrypt.compare(oldPassword, user.password)) {
    return res.status(401).json({ code: 'INVALID_OLD_PASSWORD', message: '旧密码错误' });
  }

  const hash = await bcrypt.hash(newPassword, 10);
  db.prepare("UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?").run(hash, req.userId);
  if (req.username === 'admin' && req.mustChangePassword)
    require('node:fs').rmSync(require('node:path').join(require('../config').data,'initial-admin.txt'),{force:true});
  auditLog(req.userId, 'change_password', 'user', req.userId, null, getClientIp(req));

  res.json({ success: true });
});

module.exports = router;
