const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
if (process.env.NODE_ENV !== 'test') require('dotenv').config({path:[path.join(__dirname,'.env'),path.join(__dirname,'../.env')],quiet:true})
const env = process.env
const data = path.resolve(__dirname,env.DATA_DIR || '../data')
const base = (env.BASE_PATH || '').replace(/\/+$/,'')
if (!/^(\/[\w-]+)*$/.test(base)) throw Error('Invalid BASE_PATH')
env.BASE_PATH = base
for (const [key, name] of Object.entries({
  DB_PATH:'database.sqlite', UPLOAD_DIR:'uploads', STREAM_DIR:'streams', MEDIA_DIR:'media'
})) {
  env[key] = path.resolve(__dirname,env[key] || path.join(data,name))
}
if (env.IMPORT_DIR) env.IMPORT_DIR = path.resolve(__dirname,env.IMPORT_DIR)
for (const dir of [data,path.dirname(env.DB_PATH),env.UPLOAD_DIR,env.STREAM_DIR,env.MEDIA_DIR]) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
}
if (!env.JWT_SECRET) {
  const file = path.join(data,'jwt.key')
  if (!fs.existsSync(file)) fs.writeFileSync(file,crypto.randomBytes(48).toString('hex'),{mode:0o600,flag:'wx'})
  env.JWT_SECRET = fs.readFileSync(file,'utf8').trim()
}
function bootstrap(db) {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return
  const password = crypto.randomBytes(18).toString('base64url')
  const hash = require('bcryptjs').hashSync(password,10)
  fs.writeFileSync(path.join(data,'initial-admin.txt'),password+'\n',{mode:0o600})
  db.prepare("INSERT INTO users(username,password,role,must_change_password) VALUES ('admin',?,'admin',1)").run(hash)
}
module.exports = {base, data, bootstrap, mount:env.PROXY_STRIPS_PREFIX==='true'?'':base}
