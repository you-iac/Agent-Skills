// node tests/sync.mjs <answer-me-with-html 仓库> <安装 skills 和 yaml 的 tools 目录>
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync,
  symlinkSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [source, tools] = process.argv.slice(2).map(p => resolve(p))
const cli = join(tools, 'node_modules/skills/bin/cli.mjs')
const repo = dirname(import.meta.dirname)
const skill = join(repo, 'skills/agent-skills-manager')
const sync = join(skill, 'scripts/sync.mjs')
const github = join(skill, 'scripts/github.mjs')
const name = 'answer-me-with-html'
const v65 = '81dafe60ba5636c87534bb0d310a3423828af58e'
const v66 = '0cb929d89232ab64a70c96620410f026a43b087a'
const tmp = mkdtempSync(join(tmpdir(), 'asm-'))
const mirror = join(tmp, 'html.git')
const read = p => readFileSync(p, 'utf8')
const put = (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text) }
const lock = dir => join(dir, 'skills-lock.json')
const pin = (dir, key = name) => JSON.parse(read(lock(dir))).skills[key]
const draft = join(tmp, 'draft')
const baseline = 'schema_version: 1\nskills: {}\n'
const yaml = lines => 'schema_version: 1\nskills:\n  ' + name + ':\n    ' + lines.join('\n    ') + '\n'
put(join(tmp, 'offline.cjs'), 'globalThis.fetch = async () => { throw Error("offline") }\n')

// 只在测试进程内模拟 gh 的账号与 HTTP 状态，将 Git 传输导向同一临时目录的裸库。
put(join(tmp, 'github.cjs'), `
const child = require('node:child_process'), {join} = require('node:path')
const spawn = child.spawnSync, exec = child.execFileSync
const login = process.env.TEST_LOGIN, remote = join(__dirname, login + '.git')
const notice = join(__dirname, login + '.created'), fs = require('node:fs')
child.spawnSync = (cmd, args, opts) => {
  if (cmd !== 'gh') return spawn(cmd, args, opts)
  const ok = value => ({status:0, stdout:JSON.stringify(value)})
  const fail = status => ({status:1, stderr:'HTTP ' + status})
  if (args.includes('/user')) return ok({login, id:1})
  if (args.includes('/user/repos')) {
    if (login === 'blocked') return fail(403)
    if (!args.includes('private=true') || !args.includes('auto_init=false')) throw Error('unsafe create')
    fs.writeFileSync(notice, 'created', {flag:'wx'})
    exec('git', ['init','--bare','-b','main',remote])
    return ok({})
  }
  if (!fs.existsSync(notice)) return fail(404)
  return ok({owner:{id:1}, full_name:login+'/Agent-Skills-Config', private:login!=='public',
    permissions:{push:true}, default_branch:'main'})
}
child.execFileSync = (cmd, args, opts) => {
  if (cmd === 'git' && args.includes('push') && login === 'retry' && !fs.existsSync(join(__dirname, 'retry.ready'))) {
    throw Error('HTTP 403')
  }
  if (cmd === 'git' && args.some(a => ['ls-remote', 'fetch', 'push'].includes(a))) {
    opts = {...opts,env:{...process.env,GIT_CONFIG_COUNT:'1',
      GIT_CONFIG_KEY_0:'url.'+require('node:url').pathToFileURL(remote).href+'.insteadOf',
      GIT_CONFIG_VALUE_0:'https://github.com/'+login+'/Agent-Skills-Config.git'}}
  }
  return exec(cmd,args,opts)
}
require('node:module').syncBuiltinESMExports()
`)

function device(id, login = 'alice') {
  const home = join(tmp, id), root = join(home, 'd'), config = join(root, 'config')
  const codex = join(home, '.codex'), claude = join(home, '.claude')
  const env = {
    TEST_LOGIN: login, PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    GIT_CONFIG_GLOBAL: join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
    GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'git no-ssh', GH_CONFIG_DIR: join(home, 'gh'),
    CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude, AGENT_SKILLS_HOME: root,
    AM_HOME: join(home, 'am'), DISABLE_TELEMETRY: '1', CI: '1', NO_COLOR: '1',
    NODE_OPTIONS: `--require="${join(tmp, 'offline.cjs').replaceAll('\\', '/')}"`
  }
  for (const k of ['SystemRoot', 'ComSpec', 'PATHEXT']) if (process.env[k]) env[k] = process.env[k]
  mkdirSync(config, { recursive: true })
  symlinkSync(tools, join(root, 'tools'), process.platform === 'win32' ? 'junction' : 'dir')
  const run = (cwd, command, ...args) => execFileSync(command, args,
    { cwd, env, encoding: 'utf8', stdio: 'pipe', timeout: 60000 }).trim()
  const git = (cwd, ...args) => run(cwd, 'git', ...args)
  const g = (...args) => git(config, ...args)
  const m = (...args) => run(home, process.execPath, sync, ...args)
  const hub = action => run(home, process.execPath, '--require', join(tmp, 'github.cjs'), github, action)
  const upstream = (cwd, ...args) => run(cwd, process.execPath, cli, ...args)
  const shared = join(config, 'settings.yaml')
  function accept(key) {
    put(lock(config), read(lock(draft)))
    const entry = pin(draft, key)
    m('record', key, ...(entry ? [entry.commit, entry.computedHash] : []))
  }
  const link = join(home, '.agents/skills', name)
  return { home, root, config, git, g, m, hub, upstream, shared, accept, link, run,
    other: join(claude, 'skills', name), local: join(config, 'settings.local.yaml'),
    agents: join(codex, 'AGENTS.md'), rules: join(claude, 'CLAUDE.md'),
    native: join(env.AM_HOME, 'config.json'), file: join(link, 'SKILL.md') }
}

try {
  const a = device('a'), { git, upstream } = a
  const set = (key, val) => git(tmp, 'config', '--file', join(tmp, 'gitconfig'), key, val)
  set('user.name', 'Local Test')
  set('user.email', 'ci@example.invalid')
  set('core.autocrlf', 'false')
  set('protocol.file.allow', 'always')
  set('http.proxy', 'http://127.0.0.1:1')
  const redirect = (dir, slug) => set('url.' + pathToFileURL(dir).href + '.insteadOf', 'https://github.com/' + slug + '.git')
  git(tmp, 'clone', '--bare', '--local', source, mirror)
  const publish = sha => git(mirror, 'update-ref', 'HEAD', sha)
  publish(v65)
  redirect(mirror, 'QingYunA/' + name)
  mkdirSync(draft)
  const leftover = device('leftover', 'leftover')
  put(join(leftover.root,'live','old-skill','SKILL.md'), 'previous user')
  assert.throws(() => leftover.hub('init'), /遗留/)
  assert.ok(!existsSync(join(tmp,'leftover.created')))
  const retry = device('retry', 'retry')
  assert.throws(() => retry.hub('init'), /当前 Agent 没有权限/)
  const initial = retry.g('rev-parse', 'HEAD')
  put(join(tmp, 'retry.ready'), 'ready')
  retry.hub('init')
  assert.equal(retry.g('rev-parse','origin/main'), initial)
  const blocked = device('blocked', 'blocked')
  assert.throws(() => blocked.hub('init'), /当前 Agent 没有权限/)
  assert.ok(!existsSync(join(blocked.config, '.git')))
  put(join(tmp, 'public.created'), 'existing')
  assert.throws(() => device('public', 'public').hub('init'), /公开/)
  a.hub('init')
  a.hub('init')
  const bob = device('bob', 'bob')
  bob.hub('init')
  const wrongUser = device('different','mallory')
  git(tmp, 'clone', bob.config, wrongUser.config)
  wrongUser.g('remote','set-url','origin','https://github.com/bob/Agent-Skills-Config.git')
  assert.throws(() => wrongUser.hub('init'), /账号与本机配置不符/)
  assert.ok(!existsSync(join(tmp, 'mallory.created')))
  assert.equal(bob.g('remote','get-url','origin'), 'https://github.com/bob/Agent-Skills-Config.git')
  bob.g('remote','set-url','--push','origin','https://github.com/you-iac/Agent-Skills.git')
  assert.throws(() => bob.hub('push'), /推送地址/)
  console.log('通过  私有创建、重复初始化、无权限、公开重名、跨账号及错误推送地址')
  assert.match(a.m('plan'), /无需变更/)
  // 通过上游本地源验证管理 Skill 本身的安装布局，所有“全局”目录均在 tmp 内。
  upstream(a.home, 'add', skill, '-g', '-s', 'agent-skills-manager', '-a', 'codex', 'claude-code', '-y')
  for (const folder of ['.agents', '.claude']) {
    assert.ok(existsSync(join(a.home, folder, 'skills/agent-skills-manager/scripts/sync.mjs')))
  }
  const add = (slug, key) => upstream(draft, 'add', slug, '-p', '--skill', key, '-a', 'codex', '-y', '--no-gitignore')
  add('QingYunA/' + name, name)
  assert.equal(pin(draft).commit, v65)
  put(lock(a.config), read(lock(draft)))
  assert.throws(() => a.m('record', name), /审查/)
  assert.throws(() => a.m('apply'), /未提交/)
  a.accept(name)
  put(a.shared, yaml(['always_on: true', 'mode: dark', 'open: false']).replaceAll('\n', '\r\n'))
  a.m('record', name)
  assert.equal(a.g('rev-list', '--count', 'HEAD'), '3')
  console.log('通过  管理 Skill 安装、上游 add、审查门槛、独立提交和 CRLF')

  // 新机器面对已经前进的上游，只能得到 Git 历史里批准过的旧提交。
  publish(v66)
  function clone(id) {
    const d = device(id)
    a.hub('push')
    d.hub('init')
    return d
  }
  const b = clone('b')
  const pull = d => { a.hub('push'); d.hub('pull') }
  put(b.agents, '保留这个规则\r\n')
  put(b.native, '{"mode":"light","scale":1.2}')
  assert.match(b.m('plan'), /冻结恢复/)
  assert.ok(!existsSync(b.file))
  b.m('apply')
  assert.equal(realpathSync(b.link), realpathSync(b.other))
  assert.equal(pin(join(b.root, 'live', name)).commit, v65)
  assert.match(read(b.agents), /^保留这个规则\r\n.*\r\n\[answer-me-with-html always-on\]/)
  assert.match(read(b.rules), /--no-open/)
  assert.deepEqual(JSON.parse(read(b.native)), { mode: 'light', scale: 1.2, open: false })
  assert.match(b.m('apply'), /无需变更/)
  console.log('通过  新设备按锁恢复 0.6.5、双端 always-on、保留原生设置及幂等')

  const time = statSync(b.file).mtimeMs
  put(a.shared, yaml(['always_on: true', 'open: true', 'update_check: false']))
  a.m('record', name)
  pull(b)
  put(b.local, yaml(['always_on: false', 'agents: [codex]', 'open: false']))
  assert.doesNotMatch(b.m('apply'), /冻结恢复/)
  assert.equal(read(b.agents), '保留这个规则\r\n')
  assert.ok(!existsSync(b.other))
  assert.equal(JSON.parse(read(b.native)).open, false)
  assert.equal(b.g('status', '--porcelain'), '')
  unlinkSync(b.local)
  b.m('apply')
  assert.equal(JSON.parse(read(b.native)).open, true)
  assert.match(read(b.rules), /always-on/)
  assert.equal(statSync(b.file).mtimeMs, time)
  console.log('通过  配置快进、本机覆盖、启停与恢复不重装')

  const c = clone('c')
  put(c.file, 'independent')
  assert.throws(() => c.m('apply'), /已有独立安装/)
  assert.equal(read(c.file), 'independent')
  assert.ok(!existsSync(c.other))
  put(c.shared, yaml(['always_on: false']))
  c.g('add', '--', 'settings.yaml')
  assert.throws(() => c.m('record', name), /暂存/)
  c.g('restore', '--staged', '--', 'settings.yaml')
  c.m('record', name)
  const head = c.g('rev-parse', 'HEAD')
  const d = clone('d')
  put(lock(d.config), read(lock(d.config)).replace(v65, v66))
  d.g('commit', '-am', '模拟外部未审查修改')
  assert.throws(() => d.m('apply'), /缺少审查/)
  assert.ok(!existsSync(d.file))
  for (const text of ['schema_version: 2\nskills: {}\n', yaml(['api_key: dummy']),
    yaml(['open: /home/user/private']), yaml(['mode: C:\\private']), yaml(['always_on: true # token'])]) {
    put(d.shared, text)
    assert.throws(() => d.m('record', name))
  }
  const e = clone('e')
  e.g('switch', '-c', 'develop')
  assert.throws(() => e.m('apply'), /仅可操作个人仓库/)
  e.g('switch', 'main')
  const wrong = '0'.repeat(64)
  put(lock(e.config), read(lock(e.config)).replace(pin(e.config).computedHash, wrong))
  e.m('record', name, v65, wrong)
  assert.throws(() => e.m('apply'), /install --frozen-lockfile/)
  assert.ok(!existsSync(e.file) && !existsSync(e.rules))
  console.log('通过  独立安装、分支与暂存保护、审查记录、哈希、配置字段和路径校验')

  const extra = join(tmp, 'other')
  const extraKey = 'fixture-other'
  git(tmp, 'init', '-b', 'main', extra)
  put(join(extra, 'skills', extraKey, 'SKILL.md'), '---\nname: fixture-other\ndescription: Local test only.\n---\nOK\n')
  git(extra, 'add', 'skills')
  git(extra, 'commit', '-m', 'fixture')
  redirect(extra, 'fixture/other')
  add('fixture/other', extraKey)
  a.accept(extraKey)
  pull(b)
  b.m('apply')
  assert.equal(statSync(b.file).mtimeMs, time)
  const second = join(dirname(b.link), extraKey, 'SKILL.md')
  const otherTime = statSync(second).mtimeMs
  const result = JSON.parse(upstream(draft, 'update', '-p', name, '-y', '--json'))
  assert.equal(result[0].status, 'updated')
  assert.equal(pin(draft).commit, v66)
  a.accept(name)
  pull(b)
  assert.throws(() => pull(c), /分叉/)
  assert.equal(c.g('rev-parse', 'HEAD'), head)
  assert.equal(c.g('status', '--porcelain'), '')
  console.log('通过  新增其他技能时已有内容不变、真实分叉拒绝快进')

  const old = read(b.file)
  put(b.file, old + 'local edit\n')
  assert.throws(() => b.m('apply'), /本机修改/)
  put(b.file, old)
  // 断开镜像。失败后仍可使用旧版本，再次联网才换版本。
  const urlKey = 'url.' + pathToFileURL(mirror).href + '.insteadOf'
  set(urlKey, 'https://github.com/fixture/disconnected.git')
  const disconnected = join(tmp, 'no-such-upstream')
  redirect(disconnected, 'QingYunA/' + name)
  assert.throws(() => b.m('apply'), /install --frozen-lockfile/)
  assert.equal(read(b.file), old)
  assert.equal(pin(join(b.root, 'live', name)).commit, v65)
  set('url.' + pathToFileURL(disconnected).href + '.insteadOf', 'https://github.com/fixture/absent.git')
  redirect(mirror, 'QingYunA/' + name)
  b.m('apply')
  assert.notEqual(read(b.file), old)
  assert.equal(pin(join(b.root, 'live', name)).commit, v66)
  assert.equal(statSync(second).mtimeMs, otherTime)
  console.log('通过  保护手改、断网保留旧版、上游 update 到 0.6.6 仅更新目标技能')

  put(b.rules, read(b.rules).replace('--no-open', 'local'))
  assert.throws(() => b.m('apply'), /规则块有本机修改/)
  put(b.rules, read(b.rules).replace('local', '--no-open'))
  upstream(draft, 'remove', '-p', name, '-y', '--json')
  put(a.shared, baseline)
  a.accept(name)
  pull(b)
  b.m('apply')
  assert.ok(!existsSync(b.file) && !existsSync(b.other))
  assert.equal(read(b.agents), '保留这个规则\r\n')
  assert.equal(read(b.rules), '')
  assert.deepEqual(JSON.parse(read(b.native)), { mode: 'light', scale: 1.2 })
  assert.equal(statSync(second).mtimeMs, otherTime)
  assert.match(b.m('apply'), /无需变更/)
  assert.equal(a.g('rev-list', '--count', 'HEAD'), '7')
  assert.equal(b.g('status', '--porcelain'), '')
  console.log('通过  规则冲突、上游 remove、撤回托管设置、无关技能保持原样')
} finally {
  if (dirname(tmp) === resolve(tmpdir())) rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
}
