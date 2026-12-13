import {previewOnHover,stopPreview} from './preview.js'
import {discussion} from './discussion.js'
import {recommend,matchesVideo} from './catalog.js'

const $ = selector => document.querySelector(selector)
const grid = $('#grid'), search = $('#search'), album = $('#album'), category = $('#category')
const modal = $('dialog'), player = $('video')
const tabs = [...document.querySelectorAll('nav button')]
let items = [], mode = 0, recent = [], selected
const remote = $('#remote')
remote.checked = false
let remoteOrder, controller
async function updateRecommendations() {
  controller?.abort()
  remoteOrder = null
  $('#remoteState').textContent = ''
  if (items.length) render()
  if (!remote.checked || !recent.length || !items.length) return
  const request = new AbortController()
  controller = request
  try {
    const response = await fetch('/api/recommendations?limit=100',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({history:recent}),signal:request.signal,redirect:'error'
    })
    if (!response.ok) throw Error()
    const result = await response.json()
    if (request.signal.aborted) return
    remoteOrder = new Map(result.items.map((item,i) => [item.key,i]))
    render()
  } catch {
    if (!request.signal.aborted) $('#remoteState').textContent = 'Сервер недоступен. Подбор выполняется в браузере.'
  }
}
remote.onchange = updateRecommendations
let profileKey = null
const profileState = $('#profileState')
let consentVersion = 0
async function enable() {
  const version = ++consentVersion
  try {
    if (!crypto.subtle) throw Error()
    const salt = localStorage.getItem('mhv-salt') || crypto.randomUUID()
    const traits = [salt,navigator.language,Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen.width,screen.height,navigator.hardwareConcurrency]
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(traits)))
    if (version !== consentVersion) return
    const key = 'mhv-profile-'+Array.from(new Uint8Array(digest)).join('-')
    const saved = JSON.parse(localStorage.getItem(key) || localStorage.getItem('mhv-history') || '[]')
    if (Array.isArray(saved)) recent = [...new Set([...recent,...saved])].slice(0,100)
    localStorage.setItem('mhv-salt',salt)
    localStorage.setItem(key,JSON.stringify(recent))
    localStorage.removeItem('mhv-history')
    profileKey = key
    profileState.textContent = 'Включено'
    $('#consent').hidden = true
    updateRecommendations()
  } catch { profileState.textContent = 'Требуются HTTPS или localhost и доступ к хранилищу браузера.' }
}
$('#consent').onclick = enable
$('#forget').onclick = () => {
  consentVersion++
  recent = []
  remote.checked = false
  profileKey = null
  $('#consent').hidden = false
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('mhv-profile-') || ['mhv-salt','mhv-history'].includes(key)) localStorage.removeItem(key)
    profileState.textContent = 'Отключено'
  } catch { profileState.textContent = 'Не удалось очистить хранилище' }
  updateRecommendations()
}
try { if (localStorage.getItem('mhv-salt')) enable() } catch {}

const media = item => '/media?key=' + encodeURIComponent(item.key)
document.addEventListener('visibilitychange',stopPreview)
window.addEventListener('blur',stopPreview)
window.addEventListener('pagehide',stopPreview)
function openVideo(item) {
  stopPreview()
  selected = item
  $('#name').textContent = item.title
  $('#error').textContent = ''
  player.src = media(item)
  modal.showModal()
  modal.scrollTop = 0
  discussion(item.key,item,(kind,tag) => {
    category.value = kind === 'category' ? tag.toLowerCase() : ''
    search.value = kind === 'category' ? '' : (kind === 'actor' ? '@' : '#')+tag
    album.value = ''
    tabs[0].click()
    modal.close()
  },() => {
    updateCategories()
    updateRecommendations()
  })
  player.play().catch(() => {})
}
player.onplaying = () => {
  if (!selected) return
  recent = [selected.key,...recent.filter(key => key !== selected.key)].slice(0,100)
  try { if (profileKey) localStorage.setItem(profileKey,JSON.stringify(recent)) } catch {}
}
player.onerror = () => {
  $('#error').textContent = 'Не удалось воспроизвести видео. Проверьте формат файла и доступ к S3.'
}
$('#close').onclick = () => modal.close()
modal.onclose = () => {
  discussion(null)
  selected = null
  player.removeAttribute('src')
  player.load()
  updateRecommendations()
}

function card(item) {
  const button = document.createElement('button')
  button.className = 'card'
  button.innerHTML = '<span class="art"><span class="play">▶</span></span><b></b><small></small>'
  const art = button.firstChild
  art.style.setProperty('--h',[...item.key].reduce((n,c) => (n*31+c.codePointAt(0))%360,0))
  if (recent.includes(item.key)) art.classList.add('watched')
  function image(src) {
    const img = new Image()
    img.loading = 'lazy'
    img.alt = ''
    img.onload = () => art.classList.add('covered')
    img.onerror = () => img.remove()
    img.src = src
    art.prepend(img)
  }
  if (item.cover) image(media(item)+'&cover=1')
  button.querySelector('b').textContent = item.title
  button.querySelector('small').textContent = item.album + ' · ' +
    new Date(item.date).toLocaleDateString('ru',{day:'numeric',month:'short',year:'numeric'})
  if (item.category) {
    const badge = document.createElement('span')
    badge.className = 'category'
    badge.textContent = item.category
    art.append(badge)
  }
  if (item.actors?.length) {
    const cast = document.createElement('small')
    cast.textContent = item.actors.join(', ')
    cast.className = 'cast'
    button.append(cast)
  }
  previewOnHover(button,art,media(item))
  button.onclick = () => openVideo(item)
  return button
}

function status(message) {
  $('#state').hidden = !message
  $('#state p').textContent = message
  $('#retry').hidden = !message
}
function render() {
  stopPreview()
  $('h1').textContent = ['Рекомендации','Новые видео','История просмотров'][mode]
  const byKey = new Map(items.map(item => [item.key,item]))
  let list = items
  if (mode === 2) list = recent.map(key => byKey.get(key)).filter(Boolean)
  if (mode === 0 && remoteOrder) {
    const top = [...remoteOrder.keys()].map(key => byKey.get(key)).filter(Boolean)
    const rest = top.length === items.length ? [] :
      recommend(items,recent).filter(item => !remoteOrder.has(item.key))
    list = top.concat(rest)
  } else if (mode === 0 && recent.length) list = recommend(items,recent)
  const query = search.value.trim().toLowerCase()
  const matches = list.filter(item => (!album.value || item.album === album.value) &&
    (!category.value || item.category?.toLowerCase() === category.value) && matchesVideo(item,query))
  grid.replaceChildren(...matches.map(card))
  status(matches.length ? '' : !items.length ? 'В выбранной папке S3 пока нет видео.' :
    !list.length ? 'Здесь появятся просмотренные видео.' : 'Ничего не найдено. Измените запрос или альбом.')
}

function updateCategories() {
  const previous = category.value
  category.length = 1
  const names = new Map()
  for (const item of items) if (item.category) names.set(item.category.toLowerCase(),item.category)
  for (const key of [...names.keys()].sort((a,b) => a.localeCompare(b,'ru')))
    category.add(new Option(names.get(key),key))
  if (names.has(previous)) category.value = previous
}

async function load() {
  $('#retry').hidden = true
  $('#state p').textContent = 'Загружаем видео…'
  try {
    const first = await fetch('/api/recommendations?limit=100').catch(() => null)
    const page = first?.ok ? await first.json() : null
    if (page && page.nextOffset === null) items = page.items
    else {
      const response = await fetch('/api/feed')
      if (!response.ok) return status(await response.text())
      items = await response.json()
    }
    updateCategories()
    album.length = 1
    for (const name of new Set(items.map(item => item.album))) album.add(new Option(name,name))
    tabs.forEach((tab,i) => tab.onclick = () => {
      mode = i
      tabs.forEach(t => t.classList.toggle('active',t === tab))
      render()
    })
    search.oninput = category.onchange = album.onchange = render
    updateRecommendations()
  } catch { status('Не удалось получить видео. Проверьте соединение.') }
}
$('#find').onsubmit = event => {
  event.preventDefault()
  if (items.length) render()
  search.blur()
}
$('#retry').onclick = load
load()
