// Git 负责历史和冲突，skills 负责项目锁。这里仅接受可移植、可审查的字段。
import { execFileSync } from 'node:child_process'
import { readFileSync, lstatSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'

export const root = resolve(process.env.AGENT_SKILLS_HOME || join(homedir(), '.agent-skills'))
export const config = join(root, 'config')
export const html = 'answer-me-with-html'
export const agents = ['codex', 'claude-code']
const require = createRequire(join(root, 'tools/package.json'))
const { parseDocument } = require('yaml')
export const cli = require.resolve('skills/bin/cli.mjs')
const lockFile = 'skills-lock.json', settingsFile = 'settings.yaml'
export const files = ['.gitignore', 'README.md', settingsFile, lockFile]
export const git = (...args) => execFileSync('git', args, { cwd: config, encoding: 'utf8' }).trim()
export const stat = path => lstatSync(path, { throwIfNoEntry: false })
export function check(ok, why) {
  if (!ok) throw new Error(why)
}
export function read(path, fallback) {
  const info = stat(path)
  if (!info && fallback !== undefined) return fallback
  check(info?.isFile(), '需要普通文件 ' + path)
  return readFileSync(path, 'utf8')
}

const map = x => x && Object.getPrototypeOf(x) === Object.prototype
function only(x, keys) {
  check(map(x) && Object.keys(x).every(k => keys.includes(k)), '含未知字段或结构不正确')
}
export function nameOK(s) {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(s) &&
    !/^(agent-skills-manager|constructor|prototype|con|prn|aux|nul|com\d|lpt\d)$/.test(s)
}
function parse(text) {
  // 不接受隐含在注释、锚点或重复键中的额外数据。
  check(!/[#&*!]|-----BEGIN|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[\w-]{16,}/i.test(text),
    '共享数据含注释、特殊标记或疑似凭据')
  const doc = parseDocument(text, { logLevel: 'silent' })
  check(!doc.errors.length && !doc.warnings.length, 'YAML 格式或重复键错误')
  return doc.toJS({ maxAliasCount: 0 })
}
export function locks(text) {
  const lock = parse(text)
  check(equal(lock, JSON.parse(text)), '锁必须为 JSON')
  only(lock, ['skills', 'version'])
  check(lock.version === 2 && map(lock.skills), '需要 skills 项目锁 v2')
  for (const [name, e] of Object.entries(lock.skills)) {
    only(e, ['source', 'sourceType', 'skillPath', 'commit', 'ref', 'computedHash', 'computedHashScope'])
    check(nameOK(name) && Object.values(e).every(v => typeof v === 'string') && e.sourceType === 'github' &&
      /^[\w-]+\/[a-zA-Z0-9_-][\w.-]*$/.test(e.source) &&
      /^(?:[\w.-]+\/)*SKILL\.md$/.test(e.skillPath) &&
      !e.skillPath.split('/').some(p => ['.', '..', '.git'].includes(p.toLowerCase())) &&
      /^[a-f0-9]{40}$/.test(e.commit) && /^[a-f0-9]{64}$/.test(e.computedHash) &&
      (e.ref === undefined || /^[\w-][\w.-]*$/.test(e.ref)) &&
      [undefined, 'skill-file'].includes(e.computedHashScope), '不支持的来源、路径或未锁定版本')
    if (name === html) check(e.source.toLowerCase() === 'qingyuna/' + html, 'HTML 技能来源不符')
  }
  return lock.skills
}

function settings(text, pins) {
  const doc = parse(text)
  only(doc, ['skills', 'schema_version'])
  check(doc.schema_version === 1 && map(doc.skills), '需要 schema_version 1 和 skills 映射')
  for (const [name, values] of Object.entries(doc.skills)) {
    check(nameOK(name) && (!pins || Object.hasOwn(pins, name)), '共享设置引用未锁定的技能')
    only(values, name === html ? ['agents', 'always_on', 'open', 'mode', 'update_check'] : ['agents'])
    for (const [k, v] of Object.entries(values)) {
      const valid = k === 'agents' ? Array.isArray(v) && v.every(a => agents.includes(a))
        : k === 'mode' ? ['auto', 'light', 'dark'].includes(v) : typeof v === 'boolean'
      check(valid, '不支持的设置值 ' + k)
    }
  }
  return doc.skills
}

const approval = (name, e) =>
  `Reviewed-skill: ${name} ${e.source} ${e.skillPath} ${e.commit} ${e.computedHash}`

export function owner() {
  check(stat(join(config, '.git'))?.isDirectory(), '需要独立的个人配置仓库，请先初始化')
  const url = git('remote', 'get-url', '--all', 'origin')
  const login = /^https:\/\/github\.com\/([a-z\d-]+)\/Agent-Skills-Config\.git$/i.exec(url)?.[1]
  check(login && git('remote', 'get-url', '--push', '--all', 'origin') === url &&
    git('config', '--get-all', 'remote.origin.url') === url, '拒绝非个人配置仓库或不同的推送地址')
  check(git('branch', '--show-current') === 'main', '仅可操作个人仓库的 main 分支')
  return login
}

export function load(action, args) {
  check(require('skills/package.json').version === '1.13.1', '请按 README 安装 skills@1.13.1')
  const login = owner()
  check(equal(git('ls-files').split('\n'), files) && !git('diff', '--cached', '--name-only'),
    '配置仓库文件异常、存在冲突或已有暂存内容')
  const pins = locks(read(join(config, lockFile)))
  const shared = settings(read(join(config, settingsFile)), pins)
  const status = git('status', '--porcelain')
  if (action === 'record') {
    const [name, sha, hash] = args
    const old = locks(git('show', 'HEAD:' + lockFile))
    const before = settings(git('show', 'HEAD:' + settingsFile), old)
    const changed = (a, b) => Object.keys({ ...a, ...b }).filter(k => !equal(a[k], b[k]))
    const delta = changed(old, pins)
    const changes = changed(before, shared)
    const paths = [...(delta.length ? [lockFile] : []), ...(changes.length ? [settingsFile] : [])]
    check(status && nameOK(name) && paths.length && [...delta, ...changes].every(k => k === name) &&
      git('diff', '--name-only').split('\n').every(p => paths.includes(p)), '每次只提交一个技能的一项变更')
    const entry = delta.length && pins[name]
    check(!entry || (!changes.length && entry.commit === sha && entry.computedHash === hash),
      '新增或更新须先审查并提供完整提交和内容哈希，共享设置单独提交')
    const verb = !delta.length ? '配置' : !entry ? '移除' : old[name] ? '更新' : '添加'
    git('-c', 'core.whitespace=cr-at-eol', 'diff', '--check')
    console.log(git('-c', 'user.name=' + login, '-c', 'user.email=' + login + '@users.noreply.github.com', 'commit', '--only', '-m', verb + ' ' + name,
      ...(entry ? ['-m', approval(name, entry)] : []), '--', ...paths))
    return
  }
  check(!status, 'config 有未提交变更或冲突')
  const history = new Set(git('log', '--format=%B', '--', lockFile).split('\n'))
  const local = settings(read(join(config, 'settings.local.yaml'), 'schema_version: 1\nskills: {}'))
  const options = {}
  for (const [name, e] of Object.entries(pins)) {
    check(history.has(approval(name, e)), '缺少审查提交或历史不全 ' + name)
    options[name] = { agents, ...shared[name], ...local[name] }
  }
  return { pins, options }
}
