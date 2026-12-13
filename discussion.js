const $ = selector => document.querySelector(selector)
const login = $('#login'), form = $('#comment'), notice = $('#notice')
const list = $('#entries'), more = $('#more')
let tagMode = false
const direct = $('#direct')
let password = '', published = false, video, generation = 0, cursor

async function request(data, before, tagKey) {
  const url = new URL(login ? '/api/moderation' : '/api/comments',location.origin)
  if (tagMode || tagKey) url.searchParams.set('type','tags')
  if (tagKey) url.searchParams.set('key',tagKey)
  if (login) url.searchParams.set('published',published ? '1' : '0')
  else url.searchParams.set('key',video)
  if (before) url.searchParams.set('before',before)
  const headers = {'X-MHV':'1','Content-Type':'application/json'}
  if (login) headers['X-Admin-Password'] = password
  const res = await fetch(url,{headers,method:data?'POST':'GET',body:JSON.stringify(data),redirect:'error'})
  const result = await res.json().catch(() => {throw Error('Ошибка сервера')})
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
  if (tagMode) add('p','#'+row.label)
  else add('div',row.author + ' · ' + new Date(row.created).toLocaleString('ru'))
  if (!tagMode) add('p',row.body)
  function action(label,kind,style) {
    const button = add('button',label)
    button.className = style
    button.onclick = async () => {
      if (kind === 'delete' && !confirm('Удалить комментарий без возможности восстановления?')) return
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

export function discussion(key,tags=[],filter) {
  $('#tags').replaceChildren()
  $('#tagStatus').textContent = ''
  $('#suggest').reset()
  for (const tag of tags) {
    const chip = document.createElement('button')
    chip.textContent = '#'+tag
    chip.onclick = () => filter(tag)
    $('#tags').append(chip)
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
        for (const item of await response.json()) select.add(new Option(item.key,item.key))
      } catch (error) { notice.textContent = error.message }
    }
  }
  direct.onsubmit = async event => {
    event.preventDefault()
    const field = direct.querySelector('input')
    try {
      await request({action:'add',label:field.value},null,direct.querySelector('select').value)
      field.value = ''
      if (tagMode && password) $('#published').click()
    } catch (error) { notice.textContent = error.message }
  }
  login.onsubmit = event => {
    event.preventDefault()
    password = login.querySelector('input').value
    login.reset()
    refresh()
  }
  $('#logout').onclick = () => {
    tagMode = false
    direct.hidden = true
    direct.reset()
    $('#kind').textContent = 'К тегам →'
    password = ''
    generation++
    list.replaceChildren()
    notice.textContent = ''
    login.hidden = false
    $('nav').hidden = more.hidden = true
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
      const message = await request({label:input.value},null,key)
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
