import {DatabaseSync} from 'node:sqlite'
import {createHash,timingSafeEqual,randomBytes} from 'node:crypto'

const hash = value => createHash('sha256').update(value).digest()
const valid = (value,max) => typeof value === 'string' && value.trim() && value.length <= max && !value.includes('\0')

function normalizeLabels(kind,values) {
  const max = kind === 'tag' ? 40 : 80
  const labels = new Map()
  for (const value of values) {
    if (typeof value !== 'string') return null
    const display = value.normalize('NFC').replace(/^\s*#/,'').trim().replace(/\s+/gu,' ')
    if (!valid(display,max)) return null
    if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.'’&()-]*$/u.test(display))
      return null
    const normalized = display.toLowerCase()
    const label = kind === 'tag' ? normalized : kind+':'+normalized
    if (!labels.has(label)) labels.set(label,kind === 'tag' ? normalized : display)
  }
  return labels
}

export function comments(path, password, library, dashboard) {
  if (!password || password.length < 16)
    return (req,url,send) => send(503,JSON.stringify('Комментарии отключены. Настройте ADMIN_PASSWORD.'),'application/json')
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT, video TEXT NOT NULL, label TEXT NOT NULL,
    approved INTEGER NOT NULL DEFAULT 0, UNIQUE(video,label)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS tag_status ON tags(approved,id);
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, video TEXT NOT NULL,
    author TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
    approved INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX IF NOT EXISTS video_comments ON comments(video,approved,id);
  CREATE INDEX IF NOT EXISTS moderation ON comments(approved,id);`)
  // Legacy labels cannot contain ':'. Keep the unique key and existing IDs intact.
  if (!db.prepare('PRAGMA table_info(tags)').all().some(column => column.name === 'kind')) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE tags ADD COLUMN kind TEXT NOT NULL DEFAULT 'tag';
      ALTER TABLE tags ADD COLUMN display TEXT;
      COMMIT;`)
  }
  for (const event of ['INSERT','UPDATE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS category_${event} AFTER ${event} ON tags
      WHEN NEW.kind='category' AND NEW.approved=1
      BEGIN
        DELETE FROM tags WHERE video=NEW.video AND kind='category' AND approved=1 AND id<>NEW.id;
      END;`)
  }
  const insert = db.prepare('INSERT INTO comments(video,author,body,created) VALUES(?,?,?,?)')
  const visible = db.prepare('SELECT id,author,body,created FROM comments WHERE video=? AND approved=1 AND id<? ORDER BY id DESC LIMIT 50')
  const queue = db.prepare('SELECT * FROM comments WHERE approved=? AND id<? ORDER BY id DESC LIMIT 50')
  const approve = db.prepare('UPDATE comments SET approved=1 WHERE id=? AND approved=0')
  const remove = db.prepare('DELETE FROM comments WHERE id=?')
  const tags = db.prepare('SELECT video,kind,coalesce(display,label) AS label FROM tags WHERE approved=1 ORDER BY id')
  const tagQueue = db.prepare('SELECT id,video,kind,coalesce(display,label) AS label,approved FROM tags WHERE approved=? AND id<? ORDER BY id DESC LIMIT 50')
  const suggest = db.prepare('INSERT OR IGNORE INTO tags(video,label,kind,display) VALUES(?,?,?,?)')
  const publish = db.prepare('INSERT INTO tags(video,label,kind,display,approved) VALUES(?,?,?,?,1) ON CONFLICT(video,label) DO UPDATE SET approved=1,display=excluded.display')
  const acceptTag = db.prepare('UPDATE tags SET approved=1 WHERE id=? AND approved=0')
  const removeTag = db.prepare('DELETE FROM tags WHERE id=?')
  const publishedRows = db.prepare('SELECT id,kind,label,display FROM tags WHERE video=? AND approved=1 ORDER BY id')
  db.exec('CREATE TABLE IF NOT EXISTS video_titles (video TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT')
  const readTitle = db.prepare('SELECT title FROM video_titles WHERE video=?')
  const putTitle = db.prepare('INSERT INTO video_titles(video,title) VALUES(?,?) ON CONFLICT(video) DO UPDATE SET title=excluded.title')
  const dropTitle = db.prepare('DELETE FROM video_titles WHERE video=?')
  db.exec('CREATE TABLE IF NOT EXISTS frames(video TEXT PRIMARY KEY, seconds REAL NOT NULL) STRICT')
  const frames = db.prepare('SELECT * FROM frames')
  const setFrame = db.prepare('INSERT INTO frames VALUES(?,?) ON CONFLICT(video) DO UPDATE SET seconds=excluded.seconds')
  const resetFrame = db.prepare('DELETE FROM frames WHERE video=?')
  const dropCategory = db.prepare("DELETE FROM tags WHERE video=? AND approved=1 AND kind='category'")
  async function bulk(data,reply) {
    const {keys,add=[],remove=[],category} = data
    if (!Array.isArray(keys) || !keys.length || keys.length>100 || !Array.isArray(add) || !Array.isArray(remove) ||
        add.length+remove.length>50 || (!add.length && !remove.length && category===undefined))
      return reply(400,'Выберите до 100 видео и укажите изменения (до 50 тегов)')
    const plus = normalizeLabels('tag',add), minus = normalizeLabels('tag',remove)
    const group = normalizeLabels('category',category==null?[]:[category])
    if (!plus || !minus || !group || [...plus.keys()].some(k=>minus.has(k)))
      return reply(400,'Проверьте теги и категорию. Нельзя добавить и удалить один тег одновременно.')
    const {byKey} = await library()
    if (!keys.every(k=>byKey.has(k))) return reply(404,'Список устарел. Обновите страницу.')
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const key of new Set(keys)) {
        for (const row of publishedRows.all(key))
          if (row.kind==='tag' && minus.has(row.label)) removeTag.run(row.id)
        for (const [label,name] of plus) publish.run(key,label,'tag',name)
        if (category===null) dropCategory.run(key)
        for (const [label,name] of group) publish.run(key,label,'category',name)
      }
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    return reply(200,'Видео обновлены')
  }
  const titles = db.prepare('SELECT video,title FROM video_titles')
  function snapshot(rows) {
    const meta = {actors:[],category:null,tags:[]}
    for (const row of rows) {
      if (row.kind === 'actor') meta.actors.push(row.display)
      else if (row.kind === 'category') meta.category = row.display
      else meta.tags.push(row.label)
    }
    return meta
  }
  function edit(key,data,reply,original) {
    const rename = Object.hasOwn(data,'title')
    if (rename && (typeof data.title !== 'string' || (data.title !== original &&
        (data.title.length > 180 || /[\x00-\x1f\x7f]/.test(data.title)))))
      return reply(400,'Введите название до 180 символов без переносов строк')
    const {actors,category,tags,before} = data
    if (!Array.isArray(actors) || !Array.isArray(tags) || !before ||
        (category !== null && typeof category !== 'string'))
      return reply(400,'Передайте актёров, категорию и теги')
    const groups = new Map()
    for (const [kind,values] of [['actor',actors],['tag',tags],['category',category===null?[]:[category]]]) {
      const labels = normalizeLabels(kind,values)
      if (!labels) return reply(400,'Проверьте символы и длину. До 40 символов для тега и до 80 для имени или категории.')
      groups.set(kind,labels)
    }
    db.exec('BEGIN IMMEDIATE')
    let saved
    try {
      const rows = publishedRows.all(key)
      const current = snapshot(rows)
      if (rename) current.title = readTitle.get(key)?.title ?? original
      if (Object.keys(current).some(field => JSON.stringify(current[field]) !== JSON.stringify(before[field]))) {
        db.exec('ROLLBACK')
        return reply(409,'Данные уже изменились. Обновите страницу перед редактированием.')
      }
      for (const row of rows) {
        const wanted = groups.get(row.kind)
        if (!wanted.has(row.label)) removeTag.run(row.id)
        else if (wanted.get(row.label) === (row.display ?? row.label)) wanted.delete(row.label)
      }
      for (const [kind,labels] of groups)
        for (const [label,display] of labels) publish.run(key,label,kind,display)
      saved = snapshot(publishedRows.all(key))
      if (rename) {
        const title = data.title.trim()
        if (!title || title === original) dropTitle.run(key)
        else putTitle.run(key,title)
        saved.title = title || original
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return reply(200,saved)
  }
  const limits = new Map()
  function limited(key, max) {
    const now = Date.now()
    if (limits.size > 5000) {
      for (const [k,v] of limits) if (now >= v.until) limits.delete(k)
      if (limits.size > 5000 && !limits.has(key)) return true
    }
    let entry = limits.get(key)
    if (!entry || now >= entry.until) {
      entry = {count:0,until:now+60000}
      limits.set(key,entry)
    }
    return ++entry.count > max
  }

  const sessions = new Map()
  const lifetime = 86400
  function active(token) {
    const expires = sessions.get(token)
    if (expires > Date.now()) return true
    sessions.delete(token)
    return false
  }
  async function handle(req,url,send,res) {
    const reply = (code,data) => send(code,JSON.stringify(data),'application/json')
    const admin = url.pathname === '/api/moderation'
    const tagMode = url.searchParams.get('type') === 'tags'
    const ip = req.socket.remoteAddress
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
      return reply(403,'Запрос отклонён')
    const token = /(?:^|;\s*)mhv_admin=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
    const supplied = req.headers['x-admin-password']
    const correct = () => timingSafeEqual(hash(password),hash(supplied || ''))
    function denied() {
      if (limited('login'+ip,8)) return reply(429,'Повторите через минуту')
      return reply(403,'Неверный пароль')
    }
    if (url.pathname === '/api/admin/session') {
      if (req.method === 'GET') return reply(200,{authenticated:active(token),
        remainingMs:Math.max(0,(sessions.get(token) || 0)-Date.now())})
      if (!['POST','DELETE'].includes(req.method)) return reply(405,'Метод не поддерживается')
      if (req.headers['x-mhv'] !== '1') return reply(403,'Запрос отклонён')
      const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')
      function cookie(value,age) {
        res.setHeader('Set-Cookie','mhv_admin='+value+'; Path=/api; HttpOnly; SameSite=Strict; Max-Age='+age+
          (local && !req.socket.encrypted ? '' : '; Secure'))
      }
      if (req.method === 'DELETE') {
        sessions.delete(token)
        cookie('',0)
        return reply(200,{authenticated:false})
      }
      if (!correct()) return denied()
      sessions.delete(token)
      for (const [id,expires] of sessions) if (expires <= Date.now()) sessions.delete(id)
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value)
      const id = randomBytes(32).toString('hex')
      sessions.set(id,Date.now()+lifetime*1000)
      cookie(id,lifetime)
      return reply(200,{authenticated:true,remainingMs:lifetime*1000})
    }
    if (admin && !active(token)) {
      if (supplied === undefined) return reply(403,'Войдите как администратор')
      if (!correct()) return denied()
    }
    const key = url.searchParams.get('key')
    if (!admin && !(await library()).byKey.has(key)) return reply(404,'Видео не найдено')
    if (admin && dashboard && req.method==='GET' && url.searchParams.has('dashboard'))
      return dashboard(null,reply)
    if (req.method === 'GET') {
      const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER)
      if (!Number.isSafeInteger(before) || before < 1) return reply(400,'Некорректная страница')
      if (admin && tagMode) return reply(200,tagQueue.all(Number(url.searchParams.get('published') === '1'),before))
      return reply(200,admin ? queue.all(Number(url.searchParams.get('published') === '1'),before)
        : visible.all(key,before))
    }
    if (req.method !== 'POST') return reply(405,'Метод не поддерживается')
    if (req.headers['content-type'] !== 'application/json' || req.headers['x-mhv'] !== '1')
      return reply(415,'Требуется JSON')
    if (!admin && limited('post'+ip,10)) return reply(429,'Повторите через минуту')
    let size = 0, chunks = [], data
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length
      if (size > (admin && tagMode ? 131072 : 16384)) {
        req.resume()
        return reply(413,'Слишком большой запрос')
      }
      chunks.push(chunk)
    }
    try { data = JSON.parse(Buffer.concat(chunks).toString()) } catch {}
    if (!data || typeof data !== 'object') return reply(400,'Некорректные данные')
    if (admin && data.action==='queue' && dashboard) return dashboard(data,reply)
    if (admin && data.action==='bulk') return bulk(data,reply)
    if (admin && data.action==='frame') {
      if (!(await library()).byKey.has(key)) return reply(404,'Видео не найдено')
      if (data.seconds===null) resetFrame.run(key)
      else if (Number.isFinite(data.seconds) && data.seconds>=0 && data.seconds<864000)
        setFrame.run(key,data.seconds)
      else return reply(400,'Некорректное время')
      return reply(200,'Обложка обновлена')
    }
    if (tagMode && data.action === 'edit') {
      if (!admin) return reply(403,'Только для администратора')
      const item = (await library()).byKey.get(key)
      if (!item) return reply(404,'Видео не найдено')
      return edit(key,data,reply,item.title)
    }
    if (tagMode && (!admin || data.action === 'add')) {
      if (admin && !(await library()).byKey.has(key)) return reply(404,'Видео не найдено')
      const kind = data.kind ?? 'tag'
      if (!['actor','category','tag'].includes(kind)) return reply(400,'Неизвестный тип тега')
      const max = kind === 'tag' ? 40 : 80
      const batch = data.labels !== undefined
      if (batch && (!admin || kind !== 'tag')) return reply(400,'Пакетная публикация доступна только для тегов администратора')
      const values = batch ? data.labels : [data.label]
      if (!Array.isArray(values) || !values.length || values.length > 20)
        return reply(400,'Укажите от 1 до 20 тегов')
      const labels = normalizeLabels(kind,values)
      if (!labels) return reply(400,'Проверьте символы и длину названия (до '+max+')')
      if (batch) {
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const [label,display] of labels) publish.run(key,label,kind,display)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        return reply(200,{tags:db.prepare("SELECT label FROM tags WHERE video=? AND approved=1 AND kind='tag' ORDER BY id").all(key).map(row => row.label)})
      }
      const [label,display] = labels.entries().next().value
      const result = (admin ? publish : suggest).run(key,label,kind,display)
      if (!result.changes) return reply(409,'Такой тег уже предложен или опубликован')
      return reply(201,admin ? 'Тег опубликован' : 'Тег отправлен на модерацию')
    }
    if (admin) {
      const {id,action} = data
      if (!Number.isSafeInteger(id) || id < 1 || !['approve','delete'].includes(action))
        return reply(400,'Некорректная операция')
      const statement = tagMode ? (action === 'approve' ? acceptTag : removeTag)
        : (action === 'approve' ? approve : remove)
      const result = statement.run(id)
      return result.changes ? reply(200,'Готово') : reply(404,'Запись уже обработана')
    }
    if (!valid(data.author,60) || !valid(data.body,2000)) return reply(400,'Проверьте имя и текст комментария')
    insert.run(key,data.author.trim(),data.body.trim(),Date.now())
    reply(201,'Комментарий отправлен на модерацию')
  }
  handle.metadata = () => {
    const index = new Map()
    for (const {video,kind,label} of tags.iterate()) {
      if (!index.has(video)) index.set(video,{tags:[],actors:[],category:null})
      const item = index.get(video)
      if (kind === 'actor') item.actors.push(label)
      else if (kind === 'category') item.category = label
      else item.tags.push(label)
    }
    for (const {video,title} of titles.iterate()) {
      if (!index.has(video)) index.set(video,{tags:[],actors:[],category:null})
      index.get(video).title = title
    }
    for (const {video,seconds} of frames.iterate()) {
      if (!index.has(video)) index.set(video,{tags:[],actors:[],category:null})
      index.get(video).frame = seconds
    }
    return index
  }
  return handle
}
