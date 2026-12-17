/**
 * scripts/smoke.mjs
 * 用途：对已启动的服务做端到端功能与安全检查。
 * 运行：npm run smoke（默认 http://127.0.0.1:3000，可用 BASE_URL 覆盖）
 * 退出码：0 全部通过；1 存在失败。
 */
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000'

const results = []
function check(name, pass, detail = '') {
  results.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

function cookieFrom(response) {
  const list = response.headers.getSetCookie?.() ?? []
  if (list.length === 0) {
    const single = response.headers.get('set-cookie')
    if (single) list.push(single)
  }
  return list.map((item) => item.split(';')[0]).join('; ')
}

async function api(method, path, { body, cookie } = {}) {
  const headers = {}
  if (cookie) headers.Cookie = cookie
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const response = await fetch(`${BASE}/api${path}`, { method, headers, body: payload })
  const raw = await response.text()
  let data = null
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    data = raw
  }
  return { status: response.status, data, response }
}

/**
 * mock 免登：FEISHU_MOCK=1 时 POST /feishu/auth/silent。
 * code='mock' 为默认身份（管理员由 FEISHU_ADMIN_OPEN_IDS 指定），'mock:student' 为学生身份。
 */
async function login(code = 'mock') {
  const result = await api('POST', '/feishu/auth/silent', { body: { code } })
  return { ...result, cookie: cookieFrom(result.response) }
}

const created = { item: '', news: '', post: '', uploadPath: '' }

async function main() {
  // 1. 健康检查
  const health = await api('GET', '/health')
  check('健康检查 /api/health 返回 ok', health.status === 200 && health.data?.db === 'ok')

  // 2. 未登录写操作必须 401（安全基线）
  const anonymousWrite = await api('POST', '/items', {
    body: {
      type: 'lost',
      title: '匿名写入测试',
      category: '其他',
      location: '测试地点',
      time: '2026-01-01T00:00:00.000Z',
      contact: '13800000000'
    }
  })
  check('未登录发布物品返回 401', anonymousWrite.status === 401, `status=${anonymousWrite.status}`)

  // 3. 密码登录已彻底移除 / 免登配置响应
  const passwordLogin = await api('POST', '/auth/login', {
    body: { studentId: 'admin', password: 'legacy-probe' }
  })
  check('密码登录接口已移除（404）', passwordLogin.status === 404, `status=${passwordLogin.status}`)

  const authConfig = await api('GET', '/feishu/auth/config')
  check(
    '免登配置不包含 passwordLoginEnabled',
    authConfig.status === 200 &&
      authConfig.data?.enabled === true &&
      !('passwordLoginEnabled' in (authConfig.data ?? {})),
    JSON.stringify(authConfig.data)
  )

  // 4. 管理员登录（mock 免登 + FEISHU_ADMIN_OPEN_IDS 提权）
  const admin = await login('mock')
  check(
    '管理员免登成功且角色为 admin',
    admin.status === 200 && admin.data?.user?.role === 'admin' && !!admin.cookie
  )
  if (!admin.cookie) throw new Error('管理员免登失败，后续用例无法继续')

  // 5. 用户列表（管理员）/ 学生越权
  const users = await api('GET', '/users?page=1&pageSize=10', { cookie: admin.cookie })
  check('管理员可读取用户列表', users.status === 200 && Array.isArray(users.data?.items))

  const student = await login('mock:student')
  check('学生免登成功且角色为 student', student.status === 200 && student.data?.user?.role === 'student' && !!student.cookie)

  const forbiddenUsers = await api('GET', '/users', { cookie: student.cookie })
  check('学生访问用户管理返回 403', forbiddenUsers.status === 403, `status=${forbiddenUsers.status}`)

  const forbiddenOffline = await api('GET', '/items?includeOffline=1', {
    cookie: student.cookie
  })
  check(
    '学生查看已下架物品返回 403',
    forbiddenOffline.status === 403,
    `status=${forbiddenOffline.status}`
  )

  // 6. 物品：列表 → 发布 → 详情 → 状态流转
  const itemList = await api('GET', '/items?page=1&pageSize=5')
  check(
    '物品列表分页结构正确',
    itemList.status === 200 &&
      Array.isArray(itemList.data?.items) &&
      typeof itemList.data?.total === 'number'
  )

  const itemCreate = await api('POST', '/items', {
    cookie: student.cookie,
    body: {
      type: 'lost',
      title: `冒烟测试物品-${Date.now()}`,
      category: '其他',
      description: '由 smoke.mjs 自动创建',
      location: '测试地点A',
      time: new Date().toISOString(),
      contact: '13800000000'
    }
  })
  check('学生发布物品成功', itemCreate.status === 201 && /^LF/.test(itemCreate.data?.id ?? ''))
  created.item = itemCreate.data?.id ?? ''

  const itemDetail = await api('GET', `/items/${created.item}`, { cookie: student.cookie })
  check(
    '物品详情包含发布者名称',
    itemDetail.status === 200 && typeof itemDetail.data?.publisherName === 'string'
  )

  const itemStatus = await api('PATCH', `/items/${created.item}/status`, {
    cookie: student.cookie,
    body: { status: 'resolved' }
  })
  check('发布者可标记已找回', itemStatus.status === 200 && itemStatus.data?.status === 'resolved')

  // 6. 资讯：发布 → 列表 → 详情（上下篇）
  const newsCreate = await api('POST', '/news', {
    cookie: admin.cookie,
    body: {
      tag: '通知公告',
      title: `冒烟测试资讯-${Date.now()}`,
      summary: '由 smoke.mjs 自动创建',
      content: '这是一条自动化冒烟测试资讯正文。',
      author: '测试机器人',
      pinned: false
    }
  })
  check('管理员发布资讯成功', newsCreate.status === 201 && /^NEWS/.test(newsCreate.data?.id ?? ''))
  created.news = newsCreate.data?.id ?? ''

  const newsList = await api('GET', '/news?page=1&pageSize=5')
  check(
    '资讯列表分页结构正确',
    newsList.status === 200 && typeof newsList.data?.total === 'number'
  )

  const newsDetail = await api('GET', `/news/${created.news}`)
  check(
    '资讯详情返回正文与上下篇字段',
    newsDetail.status === 200 &&
      !!newsDetail.data?.news &&
      newsDetail.data?.prev !== undefined &&
      newsDetail.data?.next !== undefined
  )

  // 7. 论坛：发帖 → 回复 → 点赞
  const postCreate = await api('POST', '/posts', {
    cookie: student.cookie,
    body: {
      board: '综合讨论',
      title: `冒烟测试帖子-${Date.now()}`,
      content: '这是一条自动化冒烟测试帖子正文。'
    }
  })
  check('学生发帖成功', postCreate.status === 201 && /^P/.test(postCreate.data?.id ?? ''))
  created.post = postCreate.data?.id ?? ''

  const postDetail = await api('GET', `/posts/${created.post}`, { cookie: student.cookie })
  check(
    '帖子详情返回帖子与回复数组',
    postDetail.status === 200 &&
      !!postDetail.data?.post &&
      Array.isArray(postDetail.data?.replies)
  )

  const reply = await api('POST', `/posts/${created.post}/replies`, {
    cookie: admin.cookie,
    body: { content: '冒烟测试回复内容', parentId: null }
  })
  check('回复成功', reply.status === 201 && !!reply.data?.id)

  const like = await api('POST', `/posts/${created.post}/like`, { cookie: student.cookie })
  check('点赞成功且返回点赞人列表', like.status === 200 && Array.isArray(like.data?.likedBy))

  // 8. 图片上传
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
  const form = new FormData()
  form.append('file', new Blob([png], { type: 'image/png' }), 'smoke.png')
  const upload = await fetch(`${BASE}/api/uploads`, {
    method: 'POST',
    headers: { Cookie: student.cookie },
    body: form
  })
  const uploadBody = await upload.json().catch(() => ({}))
  created.uploadPath = uploadBody.url ?? ''
  check(
    '图片上传成功并返回 /uploads 路径',
    upload.status === 201 && /^\/uploads\//.test(created.uploadPath),
    `status=${upload.status}`
  )

  // 9. 后台统计与审计日志（服务端自动写入）
  const overview = await api('GET', '/admin/overview', { cookie: admin.cookie })
  check(
    '后台概览返回统计数据',
    overview.status === 200 && typeof overview.data?.itemTotal === 'number'
  )

  const logs = await api('GET', '/admin/logs?page=1&pageSize=10', { cookie: admin.cookie })
  check(
    '审计日志可查询且包含本次操作',
    logs.status === 200 &&
      Array.isArray(logs.data?.items) &&
      logs.data.items.some((log) => String(log.action ?? '').includes('news'))
  )

  // 10. 飞书通知配置（服务端代理，仅管理员可读写）
  const feishu = await api('GET', '/feishu/settings', { cookie: admin.cookie })
  check(
    '管理员可读取飞书通知配置',
    feishu.status === 200 && typeof feishu.data?.enabled === 'boolean'
  )

  const feishuForbidden = await api('GET', '/feishu/settings', { cookie: student.cookie })
  check(
    '学生读取飞书配置返回 403',
    feishuForbidden.status === 403,
    `status=${feishuForbidden.status}`
  )

  // 回写原值，避免污染已有配置
  const feishuSave = await api('PUT', '/feishu/settings', {
    cookie: admin.cookie,
    body: {
      enabled: Boolean(feishu.data?.enabled),
      chatId: String(feishu.data?.chatId ?? ''),
      chatName: String(feishu.data?.chatName ?? '')
    }
  })
  check('管理员可保存飞书通知配置', feishuSave.status === 200 && feishuSave.data?.ok === true)
}

async function cleanup(adminCookie) {
  const targets = [
    ['DELETE', `/news/${created.news}`],
    ['DELETE', `/posts/${created.post}`],
    ['DELETE', `/items/${created.item}`]
  ]
  for (const [method, path] of targets) {
    if (!path.includes('undefined') && path !== '/news/' && path !== '/posts/' && path !== '/items/') {
      await api(method, path, { cookie: adminCookie }).catch(() => {})
    }
  }
}

let adminCookie = ''
try {
  const loginForCleanup = await login('mock')
  adminCookie = loginForCleanup.cookie
  await main()
} catch (error) {
  check('冒烟测试未发生异常中断', false, String(error?.message ?? error))
} finally {
  await cleanup(adminCookie)
  const failed = results.filter((item) => !item.pass)
  console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`)
  if (failed.length > 0) process.exitCode = 1
}
