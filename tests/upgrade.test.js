const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

test('v0.1.0 片库、导入引用、回收站和房间在升级及再次启动后保留', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-upgrade-'))
  process.env.DB_PATH = path.join(dir, 'database.sqlite')
  const db = require('../server/db')
  t.after(() => {
    db.close()
    fs.rmSync(dir, {recursive: true, force: true})
  })

  // Use the previous schema for the tables affected by the migration. No Git
  // checkout, existing media library or running service is needed for this test.
  const legacy = db.getDb()
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL, avatar TEXT, role TEXT DEFAULT 'user',
      must_change_password INTEGER DEFAULT 0, is_banned INTEGER DEFAULT 0,
      banned_reason TEXT, banned_until DATETIME, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, owner_id INTEGER REFERENCES users(id),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME
    );
    CREATE TABLE videos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, filename TEXT,
      file_path TEXT, file_size INTEGER, duration REAL, resolution TEXT, poster_url TEXT,
      transcode_progress INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', visibility TEXT DEFAULT 'public',
      hls_path TEXT, owner_id INTEGER REFERENCES users(id), folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME
    );
    CREATE VIEW library_videos AS SELECT v.* FROM videos v LEFT JOIN folders f ON f.id=v.folder_id
      WHERE f.deleted_at IS NULL AND v.deleted_at IS NULL;
    CREATE TABLE rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, video_id INTEGER REFERENCES videos(id),
      owner_id INTEGER REFERENCES users(id), status TEXT DEFAULT 'waiting', current_time REAL DEFAULT 0,
      is_private INTEGER DEFAULT 0, password TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, allow_seek INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE disk_sources (
      video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
      source TEXT UNIQUE NOT NULL, signature TEXT NOT NULL, subs TEXT NOT NULL DEFAULT '[]',
      job TEXT NOT NULL DEFAULT 'queued', note TEXT DEFAULT ''
    );
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO system_settings(key, value) VALUES ('site_name','Cinema');
    INSERT INTO users(username,password,role) VALUES ('demo','hash','admin'),('guest','hash','user');
    INSERT INTO folders(name,owner_id) VALUES ('收藏',1),('旧片',1);
    UPDATE folders SET deleted_at=CURRENT_TIMESTAMP WHERE id=2;
    INSERT INTO videos(title,owner_id,folder_id,status) VALUES ('电影',1,1,'ready'),('旧片',1,2,'ready'),('移除',1,1,'ready');
    UPDATE videos SET deleted_at=CURRENT_TIMESTAMP WHERE id=3;
    INSERT INTO disk_sources(video_id,source,signature,subs,job) VALUES (1,'films/example.mkv','ref','["films/example.srt"]','done');
    INSERT INTO rooms(name,video_id,owner_id,status,current_time,is_private,password,allow_seek)
      VALUES ('room',1,1,'paused',122.5,1,'test',1);
  `)
  const preserved = ['users', 'folders', 'disk_sources', 'videos', 'rooms'].map(table => {
    const columns = legacy.pragma('table_info(' + table + ')').map(c => c.name)
    const sql = 'SELECT ' + columns.map(c => '"' + c + '"').join(',') + ' FROM ' + table + ' ORDER BY 1'
    return {sql, rows: legacy.prepare(sql).all()}
  })
  db.close()
  db.init()
  const upgraded = db.getDb()
  for (const {sql, rows} of preserved) assert.deepEqual(upgraded.prepare(sql).all(), rows)
  assert.equal(upgraded.prepare("SELECT value FROM system_settings WHERE key='site_name'").get().value, 'Cinema')
  assert.deepEqual(upgraded.prepare('SELECT partner_id, auto_wait FROM rooms').get(), {partner_id: null, auto_wait: 1})
  assert.deepEqual(upgraded.prepare('SELECT id, display_title, nfo_title FROM library_videos').all(),
    [{id: 1, display_title: null, nfo_title: null}])
  assert.equal(upgraded.prepare('SELECT COUNT(*) FROM watch_history').pluck().get(), 0)
  const movieInfo = require('../server/movieInfo')
  const media = path.join(dir, 'media')
  fs.mkdirSync(path.join(media, 'films'), {recursive: true})
  fs.writeFileSync(path.join(media, 'films', 'example.nfo'), '<movie><title>本地片名</title></movie>')
  movieInfo.initialize(upgraded, media)
  await movieInfo.indexTitles(upgraded)
  assert.equal(upgraded.prepare('SELECT nfo_title FROM videos WHERE id=1').get().nfo_title, '本地片名')
  upgraded.exec(`
    UPDATE videos SET display_title='别名' WHERE id=1;
    INSERT INTO rooms(name,video_id,owner_id,is_private,partner_id,auto_wait) VALUES ('pair',1,1,1,2,0);
    INSERT INTO watch_history VALUES (1,1,10.5,100),(2,1,20,101),(1,3,12,102);
  `)
  db.close()
  db.init()
  const reopened = db.getDb()
  assert.deepEqual(reopened.prepare('SELECT partner_id, auto_wait FROM rooms WHERE id=2').get(),
    {partner_id: 2, auto_wait: 0})
  assert.deepEqual(reopened.prepare('SELECT display_title, nfo_title FROM library_videos').get(),
    {display_title: '别名', nfo_title: '本地片名'})
  reopened.exec("UPDATE disk_sources SET source='films/moved.mkv' WHERE video_id=1")
  assert.equal(reopened.prepare('SELECT nfo_title FROM videos WHERE id=1').get().nfo_title, null)
  for (let id = 4; id <= 22; id++) {
    reopened.prepare("INSERT INTO videos(id,title,owner_id,folder_id,status) VALUES(?,?,1,1,'ready')").run(id, 'Movie ' + id)
    reopened.prepare("INSERT INTO disk_sources(video_id,source,signature,job) VALUES(?,?,?,'done')").run(id, 'films/' + id + '.mkv', 'ref' + id)
  }
  fs.writeFileSync(path.join(media, 'films', '22.nfo'), '<movie><title>最后一批</title></movie>')
  movieInfo.initialize(reopened, media)
  await Promise.all([movieInfo.indexTitles(reopened), movieInfo.indexTitles(reopened)])
  assert.equal(reopened.prepare('SELECT nfo_title FROM videos WHERE id=1').get().nfo_title, '')
  assert.equal(reopened.prepare('SELECT nfo_title FROM videos WHERE id=22').get().nfo_title, '最后一批')
  const probe = t.mock.method(fs, 'realpathSync')
  await movieInfo.indexTitles(reopened)
  assert.equal(probe.mock.callCount(), 0)
  probe.mock.restore()
  reopened.exec('DELETE FROM videos WHERE id=3')
  assert.deepEqual(reopened.prepare('SELECT user_id,position FROM watch_history ORDER BY user_id').all(),
    [{user_id: 1, position: 10.5}, {user_id: 2, position: 20}])
  assert.deepEqual(reopened.pragma('foreign_key_check'), [])
  assert.equal(reopened.pragma('quick_check', {simple: true}), 'ok')
})
