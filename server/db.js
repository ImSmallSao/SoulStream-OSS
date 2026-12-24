const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'database.sqlite');

let db = null;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
  }
  return db;
}

function init() {
  const database = getDb();

  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      avatar TEXT,
      role TEXT DEFAULT 'user',
      must_change_password INTEGER DEFAULT 0,
      is_banned INTEGER DEFAULT 0,
      banned_reason TEXT,
      banned_until DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      owner_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      filename TEXT,
      file_path TEXT,
      file_size INTEGER,
      duration REAL,
      resolution TEXT,
      poster_url TEXT,
      transcode_progress INTEGER DEFAULT 0,
      status TEXT DEFAULT 'pending',
      visibility TEXT DEFAULT 'public',
      hls_path TEXT,
      owner_id INTEGER,
      folder_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id),
      FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      video_id INTEGER,
      owner_id INTEGER,
      status TEXT DEFAULT 'waiting',
      current_time REAL DEFAULT 0,
      is_private INTEGER DEFAULT 0,
      password TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (video_id) REFERENCES videos(id),
      FOREIGN KEY (owner_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS room_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER,
      user_id INTEGER,
      role TEXT DEFAULT 'viewer',
      socket_id TEXT,
      is_online INTEGER DEFAULT 1,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id),
      UNIQUE(room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS watch_history (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      position REAL NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, video_id)
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER,
      user_id INTEGER,
      type TEXT DEFAULT 'text',
      content TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS invite_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      role TEXT DEFAULT 'user',
      max_uses INTEGER DEFAULT 1,
      used_count INTEGER DEFAULT 0,
      created_by INTEGER,
      expires_at DATETIME,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id INTEGER,
      details TEXT,
      ip TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (admin_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS user_restrictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      scope TEXT DEFAULT 'global',
      scope_id INTEGER,
      reason TEXT,
      expires_at DATETIME,
      created_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 兼容老库：检测并添加新列
  ensureColumn(database, 'users', 'role', "TEXT DEFAULT 'user'");
  ensureColumn(database, 'users', 'must_change_password', 'INTEGER DEFAULT 0');
  ensureColumn(database, 'users', 'is_banned', 'INTEGER DEFAULT 0');
  ensureColumn(database, 'users', 'banned_reason', 'TEXT');
  ensureColumn(database, 'users', 'banned_until', 'DATETIME');
  ensureColumn(database, 'videos', 'visibility', "TEXT DEFAULT 'public'");
  ensureColumn(database, 'videos', 'poster_url', 'TEXT');
  ensureColumn(database, 'videos', 'transcode_progress', 'INTEGER DEFAULT 0');
  ensureColumn(database, 'videos', 'folder_id', 'INTEGER');

  ensureColumn(database, 'rooms', 'partner_id', 'INTEGER');
  ensureColumn(database, 'rooms', 'auto_wait', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(database, 'videos', 'display_title', 'TEXT');
  ensureColumn(database, 'videos', 'nfo_title', 'TEXT');
  ensureColumn(database, 'rooms', 'allow_seek', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(database, 'folders', 'deleted_at', 'DATETIME');
  ensureColumn(database, 'videos', 'deleted_at', 'DATETIME');
  database.transaction(()=>database.exec(`DROP VIEW IF EXISTS library_videos;
    CREATE VIEW library_videos AS
    SELECT v.* FROM videos v LEFT JOIN folders f ON f.id=v.folder_id WHERE f.deleted_at IS NULL AND v.deleted_at IS NULL`))()

  // 初始化默认文件夹（兼容老数据）
  database.prepare("INSERT OR IGNORE INTO folders (id, name) VALUES (1, '默认')").run();

  // 老数据的 folder_id 默认为 1
  database.prepare("UPDATE videos SET folder_id = 1 WHERE folder_id IS NULL").run();

  // 初始化默认系统设置
  const maxUploadMb = parseInt(process.env.MAX_UPLOAD_SIZE_MB || '51200');
  const settings = [
    ['video_review_required', '0'],
    ['max_upload_size_mb', String(maxUploadMb)],
    ['allow_registration', '0'],
    ['site_name', 'SoulStream'],
    ['site_announcement', '']
  ];
  const insertSetting = database.prepare('INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)');
  settings.forEach(([k, v]) => insertSetting.run(k, v));

  console.log('Database initialized at', DB_PATH);
}

function ensureColumn(database, table, column, definition) {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.find(c => c.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function close() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = { getDb, init, close };
