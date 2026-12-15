const $ = selector => document.querySelector(selector)
const login = $('#login'), form = $('#comment'), notice = $('#notice')
const list = $('#entries'), more = $('#more')
let tagMode = false
const direct = $('#direct')
const kindField = $('select[name="kind"]')
const labelField = login ? $('#direct input') : $('#suggest input')
function syncKind() {
  labelField.maxLength = kindField.value === 'tag' ? 40 : 80
  labelField.placeholder = kindField.value === 'actor' ? 'Имя актёра' :
    kindField.value === 'category' ? 'Название категории' : 'Название тега'
}
kindField.onchange = syncKind
let published = false, video, generation = 0, cursor

let authenticated = false
let authVersion = 0
let changingAuth = false
let authChannel, expiryTimer
function setAuth(value,remainingMs) {
  clearTimeout(expiryTimer)
  if (value && remainingMs != null) expiryTimer = setTimeout(() => setAuth(false),remainingMs)
  authenticated = value
  $('#logout').hidden = !value
  if (login) {
    login.hidden = value
    if (typeof window !== 'undefined' && $('#desk')) {
      $('#desk').hidden = !value
      import('./dashboard.js').then(m=>m.toggle(authenticated))
    }
    $('nav').hidden = !value
    if (!value) {
      tagMode = false
      direct.hidden = true
      direct.reset()
      syncKind()
      $('#kind').textContent = 'К тегам →'
      list.replaceChildren()
      more.hidden = true
    }
  } else {
    const editor = $('#owner')
    editor.hidden = !value
    if (!value) {
      editor.open = false
      $('#undoEdit').onclick?.()
    }
  }
}

async function auth(method='GET', secret) {
  if (changingAuth) {
    if (method === 'GET') return
    throw Error('Дождитесь завершения входа или выхода')
  }
  changingAuth = method !== 'GET'
  const version = ++authVersion
  const headers = {'X-MHV':'1'}
  if (method === 'POST') headers['X-Admin-Password'] = secret
  let response, result
  try {
    response = await fetch('/api/admin/session',{method,headers,redirect:'error',cache:'no-store'})
    result = await response.json()
  } finally {
    if (method !== 'GET') changingAuth = false
  }
  if (version !== authVersion) return
  if (!response.ok) throw Error(result)
  const changed = authenticated !== result.authenticated
  if (login && changed && !result.authenticated) generation++
  setAuth(result.authenticated === true,result.remainingMs)
  if (method !== 'GET') authChannel?.postMessage('changed')
  if (login && changed && authenticated) refresh()
}
if (typeof window !== 'undefined') {
  const sync = () => auth().catch(() => setAuth(false))
  if ('BroadcastChannel' in window) {
    authChannel = new BroadcastChannel('mhv-admin')
    authChannel.onmessage = sync
  }
  window.addEventListener('pageshow',sync)
  window.addEventListener('focus',sync)
  $('#logout').onclick = async () => {
    try {
      await auth('DELETE')
      if (login) {
        generation++
        notice.textContent = 'Вы вышли из аккаунта администратора'
      }
    } catch { alert('Не удалось выйти. Проверьте подключение и повторите попытку.') }
  }
}

async function request(data, before, tagKey, editing=false) {
  const url = new URL(login || editing ? '/api/moderation' : '/api/comments',location.origin)
  if (tagMode || tagKey) url.searchParams.set('type','tags')
  if (tagKey) url.searchParams.set('key',tagKey)
  if (login) url.searchParams.set('published',published ? '1' : '0')
  else url.searchParams.set('key',video)
  if (before) url.searchParams.set('before',before)
  const headers = {'X-MHV':'1','Content-Type':'application/json'}
  const res = await fetch(url,{headers,method:data?'POST':'GET',body:JSON.stringify(data),redirect:'error'})
  const result = await res.json().catch(() => {throw Error('Ошибка сервера')})
  if (res.status === 403 && (login || editing)) setAuth(false)
  if (!res.ok) throw Error(result)
  return result
}

function entry(row) {
  const article = document.createElement('article')
  function add(tag,text) {
    const node = document.createElement(tag)
    node.textContent = text
    article.append(node)
    return node
  }
  if (login) add('small',row.video)
  if (tagMode) add('p',({actor:'Актёр · ',category:'Категория · ',tag:'#'}[row.kind] || '#')+row.label)
  else add('div',row.author + ' · ' + new Date(row.created).toLocaleString('ru'))
  if (!tagMode) add('p',row.body)
  function action(label,kind,style) {
    const button = add('button',label)
    button.className = style
    button.onclick = async () => {
      if (kind === 'delete' && !confirm('Удалить запись без возможности восстановления?')) return
      if (kind === 'approve' && row.kind === 'category' && !confirm('Заменить текущую категорию видео на «'+row.label+'»?')) return
      const version = generation
      button.disabled = true
      try {
        await request({id:row.id,action:kind})
        if (version === generation) refresh()
      } catch (error) {
        if (version === generation) notice.textContent = error.message
        button.disabled = false
      }
    }
  }
  if (login) {
    if (!published) action('Одобрить','approve','active')
    action('Удалить','delete','delete')
  }
  return article
}

async function refresh(append=false) {
  const version = ++generation
  if (!append) list.replaceChildren()
  more.hidden = true
  notice.textContent = 'Загрузка…'
  try {
    const rows = await request(undefined,append ? cursor : undefined)
    if (version !== generation) return
    if (login) {
      login.hidden = true
      $('nav').hidden = false
    }
    list.append(...rows.map(entry))
    notice.textContent = list.childElementCount ? '' : (tagMode ? 'Тегов пока нет' : 'Комментариев пока нет')
    cursor = rows.at(-1)?.id
    more.hidden = rows.length < 50
  } catch (error) {
    if (version === generation) {
      notice.textContent = error.message
      more.hidden = !append
    }
  }
}
more.onclick = () => refresh(true)

function showTags(item,filter) {
  $('#tags').replaceChildren()
  function group(title,kind,values) {
    if (!values?.length) return
    const row = document.createElement('div')
    const heading = document.createElement('strong')
    heading.textContent = title
    row.append(heading)
    for (const value of values) {
      const chip = document.createElement('button')
      chip.textContent = kind === 'tag' ? '#'+value : value
      chip.onclick = () => filter(kind,value)
      row.append(chip)
    }
    $('#tags').append(row)
  }
  group('Актёры','actor',item.actors)
  group('Категория','category',item.category ? [item.category] : [])
  group('Теги','tag',item.tags)
}

let session = 0
export function discussion(key,item={},filter,onSaved) {
  const current = ++session
  showTags(item,filter)
  $('#tagStatus').textContent = ''
  $('#suggest').reset()
  syncKind()
  const owner = $('#ownTags')
  const result = $('#ownerStatus')
  function frameLabel() {
    $('#frameLabel').textContent = Number.isFinite(item.frame) ? 'Кадр обложки · '+item.frame.toFixed(2)+' с' : 'Обложка выбирается автоматически'
  }
  frameLabel()
  async function frame(auto) {
    if (!authenticated || !key) return
    const player = $('#player')
    if (!auto && (player.readyState<2 || player.seeking)) {
      result.textContent = 'Дождитесь загрузки кадра'
      return
    }
    player.pause()
    const seconds = auto ? null : player.currentTime
    try {
      await request({action:'frame',seconds},null,key,true)
      item.frame = seconds
      if (current!==session) return
      frameLabel()
      onSaved?.()
      result.textContent = 'Обложка обновлена'
    } catch (e) { if (current===session) result.textContent=e.message }
  }
  $('#saveFrame').onclick = ()=>frame(false)
  $('#resetFrame').onclick = ()=>frame(true)
  const title = $('#editTitle'), actors = $('#editActors'), category = $('#editCategory'), tags = $('#editTags')
  const fields = owner.querySelector('fieldset')
  const split = field => field.value.split(/[,\n]+/).map(s => s.trim()).filter(Boolean)
  const snapshot = () => ({title:item.title,actors:item.actors || [],category:item.category ?? null,tags:item.tags || []})
  function drawTags() {
    const values = split(tags)
    $('#removeTags').replaceChildren()
    values.forEach((value,i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = value+' ×'
      button.setAttribute('aria-label','Удалить тег '+value)
      button.onclick = () => {
        values.splice(i,1)
        tags.value = values.join(', ')
        result.textContent = ''
        drawTags()
      }
      $('#removeTags').append(button)
    })
  }
  function restore() {
    const data = snapshot()
    title.value = data.title || ''
    actors.value = data.actors.join(', ')
    category.value = data.category || ''
    tags.value = data.tags.join(', ')
    result.textContent = ''
    drawTags()
  }
  $('#owner').open = false
  fields.disabled = false
  restore()
  $('#undoEdit').onclick = restore
  tags.oninput = drawTags
  owner.oninput = () => { result.textContent = '' }
  owner.onsubmit = async event => {
    event.preventDefault()
    if (!authenticated) return
    const changes = {action:'edit',before:snapshot(),title:title.value,actors:split(actors),
      category:category.value.trim() || null,tags:split(tags)}
    fields.disabled = true
    result.textContent = 'Сохранение…'
    try {
      const data = await request(changes,null,key,true)
      Object.assign(item,data)
      onSaved?.()
      if (current !== session) return
      showTags(item,filter)
      restore()
      result.textContent = 'Изменения сохранены'
    } catch (error) {
      if (current === session) result.textContent = error.message
    } finally {
      if (current === session) fields.disabled = false
    }
  }
  generation++
  video = key
  form.reset()
  form.querySelector('button').disabled = false
  list.replaceChildren()
  notice.textContent = ''
  if (key) refresh()
}
if (login) {
  $('#kind').onclick = async () => {
    tagMode = !tagMode
    $('#kind').textContent = tagMode ? 'К комментариям →' : 'К тегам →'
    direct.hidden = !tagMode
    refresh()
    if (tagMode) {
      const select = direct.querySelector('select')
      select.replaceChildren(new Option('Выберите видео',''))
      try {
        const response = await fetch('/api/feed')
        if (!response.ok) throw Error('Каталог недоступен')
        for (const item of await response.json()) select.add(new Option(item.title+' · '+item.key,item.key))
      } catch (error) { notice.textContent = error.message }
    }
  }
  direct.onsubmit = async event => {
    event.preventDefault()
    const field = direct.querySelector('input')
    try {
      if (kindField.value === 'category' && !confirm('Опубликовать категорию? Она заменит предыдущую для этого видео.')) return
      await request({action:'add',kind:kindField.value,label:field.value},null,direct.querySelector('select').value)
      field.value = ''
      if (tagMode && authenticated) $('#published').click()
    } catch (error) { notice.textContent = error.message }
  }
  login.onsubmit = async event => {
    event.preventDefault()
    const signingIn = auth('POST',login.querySelector('input').value)
    login.reset()
    try { await signingIn }
    catch (error) { notice.textContent = error.message }
  }
  for (const id of ['pending','published']) {
    $('#'+id).onclick = () => {
      published = id === 'published'
      $('#pending').classList.toggle('active',!published)
      $('#published').classList.toggle('active',published)
      refresh()
    }
  }
} else {
  $('#suggest').onsubmit = async event => {
    event.preventDefault()
    const key = video
    const input = $('#suggest input')
    try {
      const message = await request({kind:kindField.value,label:input.value},null,key)
      if (key === video) {
        input.value = ''
        $('#tagStatus').textContent = message
      }
    } catch (error) {
      if (key === video) $('#tagStatus').textContent = error.message
    }
  }
  form.onsubmit = async event => {
    event.preventDefault()
    const version = generation
    const button = form.querySelector('button')
    button.disabled = true
    try {
      const message = await request(Object.fromEntries(new FormData(form)))
      if (version === generation) {
        form.elements.body.value = ''
        notice.textContent = message
      }
    } catch (error) {
      if (version === generation) notice.textContent = error.message
    } finally {
      if (video) button.disabled = false
    }
  }
}
