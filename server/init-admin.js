require('./config')
// 初始管理员脚本
// 用法: node init-admin.js
const bcrypt = require('bcryptjs');
const { getDb, init } = require('./db');
const readline = require('readline');

async function main() {
  init();
  const db = getDb();

  const args = process.argv.slice(2);
  const resetMode = args.includes('--reset');
  const setMode = args.includes('--set');

  // 检测现有管理员
  const existing = db.prepare("SELECT id, username, role FROM users WHERE role = 'admin'").all();

  if (existing.length > 0 && !resetMode && !setMode) {
    console.log('已存在管理员账号:');
    existing.forEach(u => console.log(`  - id=${u.id}, username=${u.username}`));
    console.log('\n如需重置密码: node init-admin.js --reset <username>');
    console.log('如需创建新管理员: node init-admin.js --set <username> <password>');
    process.exit(0);
  }

  let username, password;

  if (setMode) {
    // 命令行直接设置
    const idx = args.indexOf('--set');
    username = args[idx + 1];
    password = args[idx + 2];
    if (!username || !password) {
      console.error('用法: node init-admin.js --set <username> <password>');
      process.exit(1);
    }
  } else {
    // 交互式输入
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ask = (q) => new Promise(res => rl.question(q, ans => res(ans.trim())));

    console.log('=== SoulStream 初始管理员设置 ===\n');

    if (resetMode) {
      const target = existing[0]?.username;
      username = await ask(`重置管理员 "${target}" 的密码 (回车使用此账号): `) || target;
      password = await ask('新密码: ');
      if (!password) {
        console.error('密码不能为空');
        process.exit(1);
      }
    } else {
      username = await ask('管理员用户名 (回车默认 root): ') || 'root';
      password = await ask('管理员密码: ');
      if (!password) {
        console.error('密码不能为空');
        process.exit(1);
      }
    }
    rl.close();
  }

  const hash = await bcrypt.hash(password, 10);

  if (resetMode) {
    const result = db.prepare("UPDATE users SET password = ?, must_change_password = 0 WHERE username = ?")
      .run(hash, username);
    if (result.changes === 0) {
      console.error(`用户 ${username} 不存在`);
      process.exit(1);
    }
    console.log(`✅ 已重置用户 ${username} 的密码`);
  } else {
    try {
      const result = db.prepare("INSERT INTO users (username, password, role, must_change_password) VALUES (?, ?, 'admin', 0)")
        .run(username, hash);
      console.log(`✅ 管理员创建成功`);
      console.log(`   用户名: ${username}`);
      console.log(`   ID: ${result.lastInsertRowid}`);
    } catch (e) {
      if (e.message.includes('UNIQUE constraint failed')) {
        console.error(`用户 ${username} 已存在`);
        // 如果是普通用户，升级为 admin
        const update = db.prepare("UPDATE users SET role = 'admin', password = ? WHERE username = ?")
          .run(hash, username);
        if (update.changes > 0) {
          console.log(`✅ 已将 ${username} 升级为管理员`);
        }
      } else {
        throw e;
      }
    }
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
