const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db');
const { authMiddleware, requireAdmin } = require('../middleware/auth');

const router = express.Router();

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');
const STREAM_DIR = process.env.STREAM_DIR || path.join(__dirname, '..', '..', 'streams');
const IMPORT_DIR = process.env.IMPORT_DIR || '';
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_SIZE_MB || '51200'); // 默认 50GB

// 确保目录存在
[UPLOAD_DIR, STREAM_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// 分片上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const videoId = req.params.id;
    const dir = path.join(UPLOAD_DIR, videoId);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    if (typeof req.body.chunkIndex !== 'string' || !/^\d{1,8}$/.test(req.body.chunkIndex)) return cb(Error('Invalid chunk index'));
    cb(null, `chunk_${req.body.chunkIndex}`);
  }
});
const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024,
    fieldSize: 1024 * 1024
  }
});

// 支持的扩展名白名单
const ALLOWED_EXTENSIONS = new Set([
  '.mp4', '.m4v', '.mkv', '.mov', '.qt', '.avi', '.webm',
  '.flv', '.f4v', '.wmv', '.mpg', '.mpeg', '.mp2', '.mpe', '.mpv',
  '.3gp', '.3g2', '.rm', '.rmvb', '.ts', '.m2ts', '.mts', '.vob', '.ogv'
]);

function isAllowedVideoFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

// ============ 文件夹管理 ============

// 获取文件夹列表
router.get('/folders', authMiddleware, (req, res) => {
  const db = getDb();
  const folders = db.prepare(`
    SELECT f.*, COUNT(v.id) as video_count
    FROM folders f
    LEFT JOIN videos v ON v.folder_id = f.id AND v.status = 'ready' AND v.deleted_at IS NULL
    WHERE f.deleted_at IS NULL
    GROUP BY f.id
    ORDER BY f.created_at ASC
  `).all();
  const trash=db.prepare(`SELECT f.id,f.name,f.deleted_at,COUNT(v.id) AS video_count
    FROM folders f LEFT JOIN videos v ON v.folder_id=f.id AND v.deleted_at IS NULL
    WHERE f.deleted_at IS NOT NULL AND (f.owner_id=? OR ?='admin')
    GROUP BY f.id ORDER BY f.deleted_at DESC`).all(req.userId,req.userRole)
  const deletedVideos=db.prepare(`SELECT v.id,v.title AS name,v.deleted_at,'video' AS kind,
      COALESCE(f.name,'默认') AS destination
    FROM videos v LEFT JOIN folders f ON f.id=v.folder_id AND f.deleted_at IS NULL
    WHERE v.deleted_at IS NOT NULL AND (v.owner_id=? OR ?='admin')`).all(req.userId,req.userRole)
  trash.push(...deletedVideos)
  trash.sort((a,b)=>b.deleted_at.localeCompare(a.deleted_at))
  res.json({ folders, trash });
});

// 创建文件夹
router.post('/folders', authMiddleware, (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ code: 'MISSING_NAME', message: '文件夹名称不能为空' });
  }
  const trimmed = name.trim();
  if (trimmed.length > 50) {
    return res.status(400).json({ code: 'NAME_TOO_LONG', message: '文件夹名称不能超过50字符' });
  }

  const db = getDb();
  try {
    const result = db.prepare('INSERT INTO folders (name, owner_id) VALUES (?, ?)').run(trimmed, req.userId);
    res.json({ id: result.lastInsertRowid, name: trimmed });
  } catch (e) {
    if (e.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ code: 'FOLDER_EXISTS', message: '文件夹已存在' });
    }
    throw e;
  }
});

// 重命名文件夹
router.put('/folders/:id', authMiddleware, (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ code: 'MISSING_NAME', message: '文件夹名称不能为空' });
  }
  const trimmed = name.trim();
  if (trimmed.length > 50) {
    return res.status(400).json({ code: 'NAME_TOO_LONG', message: '文件夹名称不能超过50字符' });
  }

  const db = getDb();
  const folder = db.prepare('SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!folder) {
    return res.status(404).json({ code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' });
  }

  if(folder.owner_id!==req.userId && req.userRole!=='admin')return res.status(403).json({message:'无权限'})
  db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(trimmed, req.params.id);
  res.json({ success: true });
});

function changeTrash(restore) {
  return (req,res)=>{
    const id=Number(req.params.id)
    if(!Number.isSafeInteger(id)||id<=1)return res.status(400).json({message:'请选择非默认文件夹'})
    const db=getDb()
    const folder=db.prepare('SELECT * FROM folders WHERE id=?').get(id)
    if(!folder || Boolean(folder.deleted_at)!==restore)return res.status(404).json({message:'文件夹不存在或状态已变化'})
    if(folder.owner_id!==req.userId && req.userRole!=='admin')return res.status(403).json({message:'仅创建者或管理员可操作'})
    db.prepare('UPDATE folders SET deleted_at=CASE WHEN ? THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id=?').run(Number(restore),id)
    res.json({success:true})
  }
}
router.delete('/folders/:id',authMiddleware,changeTrash(false))
router.post('/folders/:id/restore',authMiddleware,changeTrash(true))

// Only permanently remove the exact trash entries confirmed by the caller.
router.post('/folders/purge',authMiddleware,async(req,res)=>{
  const folders=req.body?.folders
  const singles=req.body?.videos??[]
  const valid=(entries,min)=>Array.isArray(entries) &&
    entries.every(f=>Number.isSafeInteger(f?.id)&&f.id>=min) &&
    new Set(entries.map(f=>f.id)).size===entries.length
  if(!valid(folders,2)||!valid(singles,1)||!(folders.length+singles.length))
    return res.status(400).json({message:'请选择回收站中的项目'})
  const db=getDb()
  const staged=[]
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status})}
  try{
    db.transaction(()=>{
      const find=db.prepare('SELECT * FROM folders WHERE id=? AND deleted_at IS NOT NULL')
      const contents=db.prepare('SELECT id,owner_id,status FROM videos WHERE folder_id=? AND deleted_at IS NULL')
      const room=db.prepare('SELECT 1 FROM rooms WHERE video_id=? LIMIT 1')
      const videos=[]
      for(const entry of folders){
        const folder=find.get(entry.id)
        if(!folder || folder.deleted_at!==entry.deleted_at)fail(409,'回收站内容已变化，请重新确认')
        const items=contents.all(entry.id)
        if(req.userRole!=='admin' && (folder.owner_id!==req.userId || items.some(v=>v.owner_id!==req.userId)))
          fail(403,'只能彻底删除自己的内容，包含他人影片时请联系管理员')
        if(items.length!==entry.video_count)fail(409,'影片数量已变化，请重新确认')
        videos.push(...items)
      }
      const findVideo=db.prepare('SELECT id,owner_id,status,deleted_at FROM videos WHERE id=? AND deleted_at IS NOT NULL')
      for(const entry of singles){
        const video=findVideo.get(entry.id)
        if(!video || entry.deleted_at!==video.deleted_at)fail(409,'回收站内容已变化，请重新确认')
        if(req.userRole!=='admin' && video.owner_id!==req.userId)fail(403,'只能彻底删除自己的影片')
        videos.push(video)
      }
      for(const video of videos){
        if(room.get(video.id))fail(409,'有影片正在被房间使用，请先关闭相关房间')
        if(['queued','processing'].includes(video.status)||[...writing].some(w=>w.id===video.id))
          fail(409,'影片正在上传或导入，请稍后重试')
      }
      // Stage only managed directories. Never follow a recorded source path.
      for(const {id} of videos){
        for(const root of [UPLOAD_DIR,STREAM_DIR]){
          const src=path.join(root,String(id))
          const dst=path.join(root,'.purge-'+require('node:crypto').randomUUID())
          try{fs.renameSync(src,dst);staged.push({src,dst})}
          catch(e){if(e.code!=='ENOENT')throw e}
        }
        db.prepare('DELETE FROM videos WHERE id=?').run(id)
      }
      for(const f of folders)db.prepare('DELETE FROM folders WHERE id=?').run(f.id)
    }).immediate()
  }catch(e){
    for(const {src,dst} of staged.reverse()){
      try{fs.renameSync(dst,src)}catch(err){console.error('[Purge rollback]',err)}
    }
    if(!e.status)console.error('[Purge]',e)
    return res.status(e.status||500).json({message:e.status?e.message:'删除失败，请检查服务器日志'})
  }
  const results=await Promise.allSettled(staged.map(({dst})=>fs.promises.rm(dst,{recursive:true,force:true,maxRetries:2})))
  const failed=results.filter(r=>r.status==='rejected')
  if(failed.length){
    console.error('[Purge cleanup]',failed)
    return res.status(500).json({message:'记录已删除，部分文件清理失败，请检查服务器日志'})
  }
  res.json({success:true})
})

// ============ 视频 API ============

const movieInfo=require('../movieInfo')
router.get('/:id/art',authMiddleware,(req,res)=>{
  const db=getDb()
  const video=db.prepare("SELECT id FROM library_videos WHERE id=? AND status='ready'").get(req.params.id)
  const art=video && movieInfo.sidecars(db,video.id,true).art
  if(!art)return res.sendStatus(404)
  res.set('Cache-Control','private, max-age=60')
  res.set('X-Content-Type-Options','nosniff')
  const fd=movieInfo.openLocal(art,12*1024*1024)
  if(fd===null)return res.sendStatus(404)
  res.type(path.extname(art))
  require('node:stream').pipeline(fs.createReadStream(null,{fd}),res,()=>{})

})

router.patch('/:id/title',authMiddleware,(req,res)=>{
  const db=getDb()
  const v=db.prepare('SELECT owner_id FROM library_videos WHERE id=?').get(req.params.id)
  if(!v)return res.sendStatus(404)
  if(v.owner_id!==req.userId && req.userRole!=='admin')return res.sendStatus(403)
  const title=req.body?.title
  if(typeof title!=='string' || title.length>150)return res.sendStatus(400)
  db.prepare('UPDATE videos SET display_title=? WHERE id=?').run(title.trim()||null,req.params.id)
  res.json({success:true})
})

// 视频列表
router.get('/', authMiddleware, async (req, res) => {
  const db = getDb();
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const offset = (page - 1) * limit;
  const keyword = req.query.keyword || '';
  const folderId = req.query.folderId ? parseInt(req.query.folderId) : null;

  let query = `
    SELECT v.*, u.username as owner_name, f.name as folder_name, h.position
    FROM library_videos v
    JOIN users u ON v.owner_id = u.id
    LEFT JOIN folders f ON v.folder_id = f.id
    LEFT JOIN watch_history h ON h.video_id=v.id AND h.user_id=?
    WHERE v.status = 'ready'
  `;
  let countQuery = `SELECT COUNT(*) as count FROM library_videos WHERE status = 'ready'`;
  const params = [];

  if (folderId) {
    query += ` AND v.folder_id = ?`;
    countQuery += ` AND folder_id = ?`;
    params.push(folderId);
  }

  if (keyword) {
    await movieInfo.indexTitles(db)
    query += ` AND (v.title LIKE ? OR v.description LIKE ? OR v.display_title LIKE ? OR v.nfo_title LIKE ?)`;
    countQuery += ` AND (title LIKE ? OR description LIKE ? OR display_title LIKE ? OR nfo_title LIKE ?)`;
    params.push(...Array(4).fill(`%${keyword}%`));
  }

  query += ` ORDER BY v.created_at DESC, v.id DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const videos = db.prepare(query).all(req.userId, ...params);
  for (const video of videos) movieInfo.decorate(db, video);
  const countParams = [...params];
  countParams.pop();
  countParams.pop();
  const { count } = db.prepare(countQuery).get(...countParams);

  for (const item of videos) { delete item.file_path; delete item.hls_path; }
  res.json({ videos, total: count, page, limit });
});

// ============ 服务器文件扫描导入（管理员） ============

async function digest(file) {
  const hash = require('crypto').createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function existingImport(db, ownerId, file) {
  const stat = fs.statSync(file);
  const candidates = db.prepare("SELECT id,file_path FROM videos WHERE owner_id=? AND file_size=? AND status IN ('ready','processing')").all(ownerId, stat.size);
  let checksum;
  for (const candidate of candidates) {
    if (!candidate.file_path || !fs.existsSync(candidate.file_path)) continue;
    const other = fs.statSync(candidate.file_path);
    if (stat.dev === other.dev && stat.ino === other.ino) return candidate.id;
    checksum ??= await digest(file);
    if (checksum === await digest(candidate.file_path)) return candidate.id;
  }
}

// 获取服务器可导入目录结构
// Serialize manual and scheduled imports so both see the same duplicate check.
let importing = Promise.resolve();
function addMovie(file, owner, folder) {
  const task = importing.then(async () => {
    const db = getDb();
    const existing = await existingImport(db, owner, file);
    if (existing) return {videoId:existing,status:'skipped'};
    const name = path.basename(file);
    const videoId = db.prepare("INSERT INTO videos (title,owner_id,folder_id,status,filename) VALUES (?,?,?,'pending',?)")
      .run(path.parse(name).name,owner,folder,name).lastInsertRowid;
    const dir = path.join(UPLOAD_DIR,String(videoId));
    const target = path.join(dir,'original.mp4');
    try {
      await fs.promises.mkdir(dir,{recursive:true});
      // Keep imports independent of subsequent FTP writes, use copy-on-write where possible.
      await fs.promises.copyFile(file,target,fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
      const size = (await fs.promises.stat(target)).size;
      db.prepare("UPDATE videos SET file_path=?,file_size=?,status='processing',transcode_progress=0 WHERE id=?")
        .run(target,size,videoId);
      setImmediate(()=>prepareVideo(videoId,target).then(refreshLibrary).catch(console.error));
      return {videoId,status:'processing',linked:false};
    } catch(e) {
      db.prepare('DELETE FROM videos WHERE id=?').run(videoId);
      throw e;
    }
  });
  importing = task.catch(()=>{});
  return task;
}

let refreshLibrary = () => {};
router.startLibrary = function() {
  if (!IMPORT_DIR) return;
  const scan = require('../library')({db:getDb(),root:IMPORT_DIR,streams:STREAM_DIR,allowed:isAllowedVideoFile,add:addMovie});
  const tick = () => scan().catch(e=>console.warn('[Media]',e.message));
  refreshLibrary = tick;
  tick();
  setInterval(tick,60000).unref();
};
router.addMovie = addMovie;

// 扫描并导入服务器文件夹中的视频
// Mount restricted import endpoints ahead of the generic video id route.
const diskRouter = express.Router();
router.use(diskRouter);
router.initDisk = (root) => {
  const disk = require('../netdisk').create({
    root, db:getDb(), streams:STREAM_DIR, allowed:isAllowedVideoFile,
    prepare:prepareVideo
  });
  disk.register(diskRouter);
  movieInfo.initialize(getDb(),root)
  disk.start();
  // Only resume work that was already accepted before the restart. The disk
  // importer has its own queue for read-only external originals.
  const db=getDb()
  const pending=db.prepare(`SELECT v.id FROM videos v
    WHERE v.status='processing' AND v.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM disk_sources d WHERE d.video_id=v.id)
    ORDER BY v.id`).all()
  if (pending.length) setImmediate(async () => {
    for (const {id} of pending) {
      const file=path.join(UPLOAD_DIR,String(id),'original.mp4')
      try {
        if (await fs.promises.realpath(file)!==file || !(await fs.promises.stat(file)).isFile())
          throw Error('Invalid original')
        await prepareVideo(id,file)
      } catch {
        db.prepare("UPDATE videos SET status='error' WHERE id=? AND status='processing'").run(id)
        console.warn('[Media] 无法恢复影片入库',id)
        continue
      }
      await require('../subtitles').update(file,[],path.join(STREAM_DIR,String(id)))
        .catch(()=>console.warn('[Subtitle] 无法恢复字幕',id))
    }
  })
  return disk;
};

// 视频详情
router.get('/:id', authMiddleware, (req, res) => {
  const db = getDb();
  const video = db.prepare(`
    SELECT v.*, u.username as owner_name, f.name as folder_name
    FROM library_videos v
    JOIN users u ON v.owner_id = u.id
    LEFT JOIN folders f ON v.folder_id = f.id
    WHERE v.id = ?
  `).get(req.params.id);

  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在' });
  }

  delete video.file_path; delete video.hls_path;
  res.json({ video });
});

// 创建视频记录（上传前）
router.post('/', authMiddleware, (req, res) => {
  const { title, description, folderId } = req.body;
  if (!title) {
    return res.status(400).json({ code: 'MISSING_TITLE', message: '视频标题不能为空' });
  }

  const db = getDb();

  // 校验文件夹
  const fid = folderId ? parseInt(folderId) : 1;
  if (fid !== 1) {
    const folder = db.prepare('SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL').get(fid);
    if (!folder) {
      return res.status(404).json({ code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' });
    }
  }

  const stmt = db.prepare('INSERT INTO videos (title, description, owner_id, folder_id, status) VALUES (?, ?, ?, ?, ?)');
  const result = stmt.run(title, description || null, req.userId, fid, 'pending');

  const videoId = result.lastInsertRowid;
  const uploadDir = path.join(UPLOAD_DIR, String(videoId));
  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

  res.json({ id: videoId, title, status: 'pending', maxUploadSizeMb: MAX_UPLOAD_MB });
});

// 移动视频到文件夹
router.put('/:id/folder', authMiddleware, (req, res) => {
  const { folderId } = req.body;
  const db = getDb();
  const video = db.prepare('SELECT * FROM library_videos WHERE id = ? AND owner_id = ?').get(req.params.id, req.userId);
  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在或无权限' });
  }

  const fid = folderId ? parseInt(folderId) : 1;
  if (fid !== 1) {
    const folder = db.prepare('SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL').get(fid);
    if (!folder) {
      return res.status(404).json({ code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' });
    }
  }

  db.prepare('UPDATE videos SET folder_id = ? WHERE id = ?').run(fid, req.params.id);
  res.json({ success: true });
});

// 分片上传
const writing=new Set()
function trackUpload(req,res,next){
  if(!/^\d+$/.test(req.params.id))return res.sendStatus(400)
  const id=Number(req.params.id)
  if(!getDb().prepare("SELECT 1 FROM library_videos WHERE id=? AND owner_id=? AND status='pending' AND file_path IS NULL").get(id,req.userId))
    return res.sendStatus(404)
  if([...writing].some(w=>w.id===id))return res.status(409).json({message:'正在写入分片，请稍后重试'})
  const token={id}
  writing.add(token)
  req.releaseUpload=()=>writing.delete(token)
  res.once('close',()=>{if(!token.merging)req.releaseUpload()})
  req.beginMerge=()=>{token.merging=true}
  next()
}
router.post('/:id/chunk', authMiddleware, trackUpload, upload.single('chunk'), (req, res) => {
  const videoId = req.params.id;
  const db = getDb();
  const video = db.prepare('SELECT * FROM videos WHERE id = ? AND owner_id = ?').get(videoId, req.userId);

  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在或无权限' });
  }

  // 校验原始文件名扩展名
  const originalName = (req.body.originalName || '').toLowerCase();
  if (originalName) {
    const ext = path.extname(originalName);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return res.status(400).json({
        code: 'INVALID_FORMAT',
        message: `不支持的文件格式：${ext}。支持：mp4, mkv, mov, avi, webm, flv, wmv, mpg, 3gp, rmvb, ts 等`
      });
    }
  }

  res.json({ success: true, chunkIndex: req.body.chunkIndex });
});

// 合并分片并转码
router.post('/:id/finalize', authMiddleware, trackUpload, async (req, res) => {
  const videoId = req.params.id;
  const db = getDb();
  const video = db.prepare('SELECT * FROM videos WHERE id = ? AND owner_id = ?').get(videoId, req.userId);

  if (!video) {
    return res.status(404).json({ code: 'VIDEO_NOT_FOUND', message: '视频不存在或无权限' });
  }

  const videoDir = path.join(UPLOAD_DIR, String(videoId));
  const chunks = fs.readdirSync(videoDir)
    .filter(f => f.startsWith('chunk_'))
    .sort((a, b) => {
      const ai = parseInt(a.replace('chunk_', ''));
      const bi = parseInt(b.replace('chunk_', ''));
      return ai - bi;
    });

  if (chunks.length === 0) {
    return res.status(400).json({ code: 'NO_CHUNKS', message: '没有上传任何分片' });
  }

  if (chunks.some((name,i)=>name!=='chunk_'+i))
    return res.status(400).json({message:'上传分片不完整'});
  const total=chunks.reduce((n,name)=>n+fs.statSync(path.join(videoDir,name)).size,0);
  if (total>MAX_UPLOAD_MB*1024*1024)
    return res.status(413).json({message:'文件超出上传限制'});

  if ((req.body?.totalChunks !== undefined && req.body.totalChunks !== chunks.length) ||
      (req.body?.size !== undefined && req.body.size !== total))
    return res.status(400).json({message:'分片数量或总大小不符，请重新上传'})
  if(video.status!=='pending' || video.file_path)
    return res.status(409).json({message:'该影片已提交'})
  const mergedPath=path.join(videoDir,'original.mp4')
  const temporary=mergedPath+'.partial'
  const disk=fs.statfsSync(videoDir)
  if(disk.bavail*disk.bsize<total)
    return res.status(507).json({message:'合并空间不足，分片已保留'})
  const {pipeline}=require('node:stream/promises')
  async function* parts(){
    for(const name of chunks) yield* fs.createReadStream(path.join(videoDir,name))
  }
  req.beginMerge()
  try {
    await pipeline(parts(),fs.createWriteStream(temporary))
    if((await fs.promises.stat(temporary)).size!==total)throw Error('分片长度异常')
    await fs.promises.rename(temporary,mergedPath)
  }catch(e){
    await fs.promises.rm(temporary,{force:true}).catch(()=>{})
    return res.status(500).json({message:'合并失败，分片已保留，请检查磁盘空间'})
  }finally{req.releaseUpload()}

  // 更新文件信息
  const stats = fs.statSync(mergedPath);
  db.prepare('UPDATE videos SET file_path = ?, file_size = ?, filename = ?, status = ?, transcode_progress = ? WHERE id = ?')
    .run(mergedPath, stats.size, 'original.mp4', 'processing', 0, videoId);

  for(const name of chunks) fs.promises.unlink(path.join(videoDir,name)).catch(()=>{})
  setImmediate(() => {
    prepareVideo(videoId,mergedPath).catch(console.error);
    require('../subtitles').update(mergedPath,[],path.join(STREAM_DIR,String(videoId)))
      .catch(e=>console.warn('[Subtitle]',e.message));
  });

  res.json({ id: videoId, status: 'processing' });
});

// Import only probes the source and extracts a single poster frame.
async function prepareVideo(id,input) {
  const run = require('node:util').promisify(require('node:child_process').execFile)
  const {inputFlags,plan}=require('../renditions')
  const db=getDb()
  const dir=path.join(STREAM_DIR,String(id))
  try {
    await fs.promises.mkdir(dir,{recursive:true})
    const {stdout}=await run('ffprobe',['-v','error',...inputFlags(input),'-select_streams','v:0',
      '-show_entries','stream:format=duration','-of','json',input],{timeout:30000})
    const info=JSON.parse(stdout)
    const video=info.streams[0], duration=Number(info.format.duration)
    if(!video?.width || !(duration>0))throw Error('无法识别影片时长或尺寸')
    let poster=null
    try {
      const filter=plan(video)[0].filter.replace(/^scale=[^,]+/,`scale=${Math.min(1280,video.width)}:-2`)
      await run('ffmpeg',['-nostdin','-v','error',...inputFlags(input),'-ss',String(duration*.16),
        '-i',input,'-map','0:v:0','-frames:v','1','-vf',filter,'-q:v','3','-y',path.join(dir,'poster.jpg')],{timeout:20000})
      if(fs.existsSync(path.join(dir,'poster.jpg')))poster='/streams/'+id+'/poster.jpg'
    } catch(e) {console.warn('[Poster]',id,e.message)}
    const nfoTitle=movieInfo.sidecars(db,id,true).title || ''
    db.prepare("UPDATE videos SET status='ready',duration=?,resolution=?,poster_url=?,nfo_title=?,hls_path=NULL,transcode_progress=0 WHERE id=?")
      .run(duration,video.width+'x'+video.height,poster,nfoTitle,id)
  }catch(e){
    db.prepare("UPDATE videos SET status='error' WHERE id=?").run(id)
    throw e
  }
}

// 下载指定清晰度的 MP4
router.get('/:id/download', authMiddleware, (req, res) => {
  const videoId = req.params.id;
  const quality = req.query.quality || (fs.existsSync(path.join(STREAM_DIR, String(videoId), '1080p.m3u8')) ? '1080p' : '480p');
  const db = getDb();
  const video = db.prepare('SELECT * FROM library_videos WHERE id = ?').get(videoId);

  if (!video || video.status !== 'ready') {
    return res.status(404).json({ code: 'VIDEO_NOT_READY', message: '视频不存在或尚未转码完成' });
  }

  const allowed = ['360p', '480p', '720p', '1080p', '2160p'];
  if (!allowed.includes(quality)) {
    return res.status(400).json({ code: 'INVALID_QUALITY', message: '无效的清晰度' });
  }

  const playlistPath = path.join(STREAM_DIR, String(videoId), `${quality}.m3u8`);
  if (!fs.existsSync(playlistPath)) {
    return res.status(404).json({ code: 'QUALITY_NOT_FOUND', message: '该清晰度不存在' });
  }

  const downloadPath = path.join(STREAM_DIR, String(videoId), `download_${quality}.mp4`);
  if (fs.existsSync(downloadPath)) {
    return res.download(downloadPath, `${video.title}_${quality}.mp4`);
  }

  const tmpPath = path.join(STREAM_DIR, String(videoId), `download_${quality}_${Date.now()}.tmp.mp4`);
  const { spawn } = require('child_process');
  const ffmpeg = spawn('ffmpeg', [
    '-hide_banner', '-y',
    '-i', playlistPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    tmpPath
  ]);

  ffmpeg.on('close', (code) => {
    if (code === 0) {
      try {
        fs.renameSync(tmpPath, downloadPath);
      } catch (err) {
        if (fs.existsSync(downloadPath)) {
          fs.unlinkSync(tmpPath);
        } else {
          console.error('[Download] rename failed:', err);
          return res.status(500).json({ code: 'DOWNLOAD_FAILED', message: '封装下载文件失败' });
        }
      }
      res.download(downloadPath, `${video.title}_${quality}.mp4`);
    } else {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      res.status(500).json({ code: 'DOWNLOAD_FAILED', message: '封装下载文件失败' });
    }
  });

  ffmpeg.on('error', (err) => {
    console.error('[Download] error:', err);
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    res.status(500).json({ code: 'DOWNLOAD_FAILED', message: '启动下载失败' });
  });
});

// Individually trashed videos remain separate even if the parent is later trashed.
router.delete('/:id',authMiddleware,(req,res)=>{
  const result=getDb().prepare(`UPDATE videos SET deleted_at=strftime('%Y-%m-%d %H:%M:%f','now')
    WHERE id IN (SELECT id FROM library_videos WHERE id=? AND status='ready')
    AND (owner_id=? OR ?='admin')`).run(req.params.id,req.userId,req.userRole)
  if(!result.changes)return res.status(404).json({message:'影片不存在或无权限'})
  res.json({success:true})
})

router.post('/:id/restore',authMiddleware,(req,res)=>{
  const result=getDb().prepare(`UPDATE videos SET deleted_at=NULL,
    folder_id=COALESCE((SELECT id FROM folders WHERE id=videos.folder_id AND deleted_at IS NULL),1)
    WHERE id=? AND deleted_at IS NOT NULL AND (owner_id=? OR ?='admin')`)
    .run(req.params.id,req.userId,req.userRole)
  if(!result.changes)return res.status(404).json({message:'影片不在回收站或无权限'})
  res.json({success:true})
})

module.exports = router;
