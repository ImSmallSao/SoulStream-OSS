const jwt = require('jsonwebtoken');
const { getDb } = require('../db');

const JWT_SECRET = process.env.JWT_SECRET;

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ code: 'UNAUTHORIZED', message: '未提供认证令牌' });
  }

  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = getDb();
    const user = db.prepare("SELECT id, username, role, must_change_password, is_banned, banned_until FROM users WHERE id = ?").get(decoded.userId);
    if (!user) {
      return res.status(401).json({ code: 'USER_NOT_FOUND', message: '用户不存在' });
    }

    // 检查封禁
    if (user.is_banned) {
      if (!user.banned_until || new Date(user.banned_until) > new Date()) {
        return res.status(403).json({ code: 'USER_BANNED', message: '账号已被封禁' });
      }
      // 封禁到期自动解除
      db.prepare("UPDATE users SET is_banned = 0, banned_until = NULL WHERE id = ?").run(user.id);
    }

    if (user.must_change_password && !['/me','/change-password'].includes(req.path))
      return res.status(403).json({code:'CHANGE_PASSWORD',message:'请先修改密码'});
    if (req.originalUrl.includes('/streams/') || req.baseUrl.endsWith('/api/videos'))
      issueMediaCookie(res,user.id);
    req.userId = user.id;
    req.username = user.username;
    req.userRole = user.role;
    req.mustChangePassword = !!user.must_change_password;
    next();
  } catch (err) {
    return res.status(401).json({ code: 'TOKEN_INVALID', message: '登录已过期，请重新登录' });
  }
}

// 角色中间件：要求至少具备某个角色
const ROLE_LEVEL = { user: 1, reviewer: 2, admin: 3 };

function requireRole(minRole) {
  return (req, res, next) => {
    if (!req.userRole) {
      return res.status(401).json({ code: 'UNAUTHORIZED', message: '未登录' });
    }
    const userLevel = ROLE_LEVEL[req.userRole] || 0;
    const requiredLevel = ROLE_LEVEL[minRole] || 0;
    if (userLevel < requiredLevel) {
      return res.status(403).json({ code: 'INSUFFICIENT_PRIVILEGE', message: '权限不足' });
    }
    next();
  };
}

const requireAdmin = requireRole('admin');
const requireReviewer = requireRole('reviewer');

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim()
    || req.headers['x-real-ip']
    || req.socket.remoteAddress
    || 'unknown';
}

function issueMediaCookie(res,id) {
  const media = jwt.sign({sub:String(id)}, JWT_SECRET, {audience:'media', expiresIn:'12h'});
  res.cookie('soulMedia',media,{httpOnly:true,sameSite:'strict',path:(process.env.BASE_PATH||'')+'/streams/',maxAge:43200000});
}

module.exports = {
  issueMediaCookie,
  authMiddleware,
  requireRole,
  requireAdmin,
  requireReviewer,
  getClientIp,
  JWT_SECRET,
  ROLE_LEVEL
};
