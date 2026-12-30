// 仅在同步时运行。每个受管技能使用独立的上游项目，原生 Agent 只看到已确认版本。
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readlinkSync, renameSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, toNamespacedPath } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { agents, check, cli, html, load, locks, nameOK, read, root, stat } from './config.mjs'

const [action = 'plan', ...args] = process.argv.slice(2)
const home = homedir()
const live = join(root, 'live')
const codex = process.env.CODEX_HOME || join(home, '.codex')
const claude = process.env.CLAUDE_CONFIG_DIR || join(home, '.claude')
const dirs = { codex: join(home, '.agents/skills'), 'claude-code': join(claude, 'skills') }
const json = value => JSON.stringify(value, null, 2) + '\n'
const save = (path, value) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}
const run = (cwd, ...argv) => execFileSync(process.execPath, [cli, ...argv], { cwd, encoding: 'utf8' })
const pending = []
function change(message, fn) {
  console.log(message)
  pending.push(fn)
}

const tracked = (dir, name) => JSON.parse(run(dir, 'list', '-p', '--json'))
  .some(s => s.name === name && s.status === 'tracked')

// 只让 CLI 在临时项目下载。即使网络请求被中断，在用的项目和锁仍然匹配。
function restore(name, pin, target, file) {
  const stage = mkdtempSync(join(root, 'restore-'))
  const backup = join(stage, 'previous')
  const fresh = join(stage, 'skills-lock.json')
  try {
    save(fresh, json({ version: 2, skills: { [name]: pin } }))
    run(stage, 'install', '--frozen-lockfile', '-a', 'codex')
    check(tracked(stage, name), '恢复后校验失败 ' + name)
    mkdirSync(dirname(target), { recursive: true })
    const installed = join(stage, '.agents/skills', name)
    if (stat(target)) renameSync(target, backup)
    try {
      renameSync(installed, target)
      renameSync(fresh, file)
    } catch (error) {
      if (!stat(installed)) renameSync(target, installed)
      if (stat(backup)) renameSync(backup, target)
      throw error
    }
  } finally {
    if (stat(fresh) && stat(backup)) console.error('保留原目录供恢复 ' + backup)
    else rmSync(stage, { recursive: true, force: true })
  }
}

// 管理边界是指向本项目的链接。独立副本、其他链接及手改的缓存都不可替换。
function project(name, pin, enabled) {
  check(nameOK(name), 'live 下存在未知项目')
  const dir = join(live, name)
  const target = join(dir, '.agents/skills', name)
  const file = join(dir, 'skills-lock.json')
  for (const p of [dir, join(dir, '.agents'), dirname(target), target]) {
    check(!stat(p) || stat(p).isDirectory(), '项目路径异常 ' + p)
  }
  const old = locks(read(file, '{"version":2,"skills":{}}'))
  check(Object.keys(old).every(k => k === name) && (!stat(target) || old[name]), '项目归属不明 ' + name)
  if (!pin && !old[name]) return
  if (stat(target)) check(tracked(dir, name), '受管内容已在本机修改 ' + name)
  if (pin && (!equal(old[name], pin) || !stat(target))) {
    change('冻结恢复 ' + name + ' ' + pin.commit, () => restore(name, pin, target, file))
  }
  for (const agent of agents) {
    const path = join(dirs[agent], name)
    const current = stat(path)
    const owned = current?.isSymbolicLink() && old[name] &&
      toNamespacedPath(resolve(dirname(path), readlinkSync(path))) === toNamespacedPath(target)
    if (enabled.includes(agent)) {
      check(!current || owned, '已有独立安装 ' + path)
      if (agent === 'codex') check(!stat(join(codex, 'skills', name)), 'Codex 旧目录存在同名技能 ' + name)
      if (!current) change('启用 ' + path, () => {
        mkdirSync(dirname(path), { recursive: true })
        symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
      })
    } else if (owned) change('解除链接 ' + path, () => {
      check(stat(path)?.ino === current.ino && stat(path).isSymbolicLink(), '链接已变化 ' + path)
      unlinkSync(path)
    })
  }
  if (!pin) change('移除 ' + name, () => run(dir, 'remove', '-p', name, '-y', '--json'))
}

const start = '<!-- agent-skills-manager:answer-me-with-html -->'
const end = '<!-- /agent-skills-manager:answer-me-with-html -->'
const rule = '[answer-me-with-html always-on] 面向用户给出结论、总结、方案、比较、评审或解释时，用 answer-me-with-html 在回复前以 --no-open 生成页面，并按技能说明在末尾附链接。闲聊、无结论的简答、纯命令输出、纯文本要求、内部报告和只读计划模式除外。'

// 下载期间用户仍可编辑原生文件，写入前重新检查。
function edit(path, before, after) {
  check(read(path, '') === before, '文件已变化，请重新预览 ' + path)
  save(path, after)
}

function rules(path, on) {
  const text = read(path, '')
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const block = [start, rule, end, ''].join(nl)
  const rest = text.replace(block, '')
  check(!rest.includes(start) && !rest.includes(end), '规则块有本机修改 ' + path)
  if (on && !text.includes(block)) {
    check(!text.includes('[answer-me-with-html always-on]'), '已有本机规则 ' + path)
    change('写入规则 ' + path, () => edit(path, text, text + (text && !text.endsWith('\n') ? nl : '') + block))
  }
  if (!on && text !== rest) change('撤销规则 ' + path, () => edit(path, text, rest))
}

// 只同步已知原生键。保留用户原有值，手动改变的值也退出托管。
function native(options) {
  const active = agent => options?.agents.includes(agent) && options.always_on
  const override = join(codex, 'AGENTS.override.md')
  const useOverride = !!read(override, '').trim()
  rules(override, useOverride && active('codex'))
  rules(join(codex, 'AGENTS.md'), !useOverride && active('codex'))
  rules(join(claude, 'CLAUDE.md'), active('claude-code'))

  const path = join(process.env.AM_HOME || join(home, '.answer-me-with-html'), 'config.json')
  const state = join(live, html, 'managed.json')
  const last = JSON.parse(read(state, '{}'))
  const before = read(path, '')
  const current = JSON.parse(before || '{}')
  check(current && Object.getPrototypeOf(current) === Object.prototype, '原生配置格式异常')
  const next = { ...current }, managed = {}
  for (const key of ['open', 'mode', 'update_check']) {
    if (Object.hasOwn(current, key) && current[key] !== last[key]) continue
    if (options?.agents.length && Object.hasOwn(options, key)) next[key] = managed[key] = options[key]
    else delete next[key]
  }
  if (!equal(current, next)) {
    const delta = [...new Set([...Object.keys(last), ...Object.keys(managed)])]
      .filter(k => next[k] !== current[k]).map(k => k + '=' + (next[k] ?? '原生默认'))
    change('调整原生配置 ' + path + ' ' + delta.join(' '), () => edit(path, before, json(next)))
  }
  if (!equal(last, managed)) change('记录托管字段', () => save(state, json(managed)))
}

try {
  check(['plan', 'apply', 'record'].includes(action), '用法 plan | apply | record NAME [COMMIT HASH]')
  const data = load(action, args)
  if (data) {
    const { pins, options } = data
    check(!stat(live) || stat(live).isDirectory(), 'live 必须为普通目录')
    const installed = stat(live) ? readdirSync(live) : []
    for (const name of new Set([...Object.keys(pins), ...installed])) {
      project(name, pins[name], options[name]?.agents ?? [])
    }
    if (pins[html] || installed.includes(html)) native(options[html])
    if (!pending.length) console.log('无需变更')
    if (action === 'apply') for (const fn of pending) fn()
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
