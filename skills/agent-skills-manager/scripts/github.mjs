// GitHub 身份由已经授权的 gh 或宿主 Agent 提供。这里不登录、不读取凭据。
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, config, files, git, load, owner, root, stat } from './config.mjs'

const name = 'Agent-Skills-Config'
const denied = '当前 Agent 没有权限访问或创建当前用户的私有配置仓库，已停止。'
const [action, mode] = process.argv.slice(2)
Object.assign(process.env, { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' })

function api(path, create = false) {
  const args = ['api', '--hostname', 'github.com', path]
  if (create) args.push('-X', 'POST', '-f', 'name=' + name, '-F', 'private=true', '-F', 'auto_init=false')
  const r = spawnSync('gh', args, { encoding: 'utf8', timeout: 30000 })
  if (r.status === 0) return JSON.parse(r.stdout)
  if (!create && path.startsWith('/repos/') && /HTTP 404\b/.test(r.stderr)) return null
  if (/timeout|connection|network|dial tcp/i.test(r.stderr || '')) throw Error('GitHub 网络不可用，保留本机内容')
  throw Error(denied)
}

function identity() {
  // 无 gh 的 Agent 先通过自己的授权 API 完成同样的核验，仅传入结果。
  if (mode === '--agent') return JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))
  const user = api('/user')
  check(user?.login && user.id, denied)
  if (stat(join(config, '.git'))) check(owner() === user.login, '当前 GitHub 账号与本机配置不符')
  const path = '/repos/' + user.login + '/' + name
  let repo = api(path)
  if (!repo && action === 'init' && !stat(join(config, '.git'))) {
    api('/user/repos', true)
    repo = api(path)
  }
  return { user, repo }
}

function sync({ user, repo }) {
  check(user && /^[a-z\d-]+$/i.test(user.login) && Number.isSafeInteger(user.id) && repo, denied)
  const slug = user.login + '/' + name
  check(repo.owner?.id === user.id && repo.full_name === slug && repo.private === true &&
    !repo.fork && !repo.archived, '拒绝使用其他账号、公开、派生或归档的配置仓库')
  check(repo.permissions?.push === true, denied)
  const url = 'https://github.com/' + slug + '.git'
  console.log('个人私库 ' + slug)
  const fresh = !stat(config) || !readdirSync(config).length
  if (fresh) {
    check(action === 'init', '请先初始化设备')
    mkdirSync(config, { recursive: true })
    git('init', '-b', 'main')
    git('remote', 'add', 'origin', url)
  }
  check(owner() === user.login, '当前 GitHub 账号与本机配置不符')
  check(!git('status', '--porcelain'), '本地配置有未提交修改或冲突')
  const empty = !git('for-each-ref', '--format=%(refname)', 'refs/heads')
  const refs = git('ls-remote', '--refs', 'origin')
  if (!refs) {
    check(action === 'init', '远程为空，请先初始化')
    const seed = {
      '.gitignore': '/*\n' + files.map(f => '!/' + f).join('\n') + '\n',
      'README.md': '# 个人技能配置\n\n由 agent-skills-manager 管理。请保持私有，保留完整历史。\n\nskills-lock.json 保存已审查版本，settings.yaml 保存共享设置，settings.local.yaml 仅限本机。禁止提交凭据、密钥或本机路径。\n',
      'settings.yaml': 'schema_version: 1\nskills: {}\n',
      'skills-lock.json': '{\n  "skills": {},\n  "version": 2\n}\n'
    }
    if (!empty) {
      // 首次提交已成功，但上传中断。只允许原封不动的空清单重试。
      check(git('rev-list', '--count', 'HEAD') === '1' && files.every(file =>
        git('show', 'HEAD:' + file) === seed[file].trim()), '远程为空，拒绝上传本机已有历史')
    } else {
      for (const file of files) writeFileSync(join(config, file), seed[file], { flag: 'wx' })
      git('add', '--', ...files)
      git('-c', 'user.name=' + user.login, '-c', `user.email=${user.id}+${user.login}@users.noreply.github.com`,
        'commit', '-m', '初始化个人技能清单和共享设置')
    }
  } else {
    check(repo.default_branch === 'main' && /\trefs\/heads\/main$/m.test(refs), '同名仓库缺少默认 main 分支')
    git('fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main')
    const tree = git('ls-tree', '-r', 'origin/main').split('\n')
    check(tree.length === files.length && tree.every((line, i) =>
      line.startsWith('100644 blob ') && line.endsWith('\t' + files[i])), '配置仓库包含非预期文件')
    if (!empty) {
      load('plan', [])
      const [ahead, behind] = git('rev-list', '--left-right', '--count', 'HEAD...origin/main').split(/\s+/).map(Number)
      check(!ahead || !behind, '本机与远端已分叉，请人工处理')
      if (ahead) console.log('本机待推送提交数 ' + ahead)
    }
    git('merge', '--ff-only', 'origin/main')
    if (empty) git('branch', '--set-upstream-to=origin/main', 'main')
  }
  load('plan', [])
  if (!refs || action === 'push') {
    git('-c', 'push.followTags=false', 'push', '-u', 'origin', 'HEAD:refs/heads/main')
    check(git('ls-remote', 'origin', 'refs/heads/main').startsWith(git('rev-parse', 'HEAD') + '\t'), '推送后校验失败')
  }
  console.log('本机配置 ' + git('rev-parse', '--short', 'HEAD'))
}

try {
  check(['init', 'pull', 'push'].includes(action) && (!mode || mode === '--agent'), '用法 init | pull | push [--agent]')
  if (!stat(join(config, '.git'))) {
    const live = join(root, 'live')
    check(!stat(live) || !readdirSync(live).length, '检测到其他安装遗留的 live，请使用独立 AGENT_SKILLS_HOME')
    check(!stat(config) || !readdirSync(config).length, '配置目录非空且没有独立仓库，已停止')
  }
  sync(identity())
} catch (err) {
  console.error(/Authentication failed|403|denied to|Permission denied|Repository not found|could not read Username/i.test(err.message)
    ? denied : err.message)
  process.exitCode = 1
}
