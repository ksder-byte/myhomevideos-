import {previewOnHover,stopPreview} from './preview.js'
import {discussion} from './discussion.js'
import {recommend,matchesVideo,categoryGroups} from './catalog.js'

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
  syncTile()
  const matches = list.filter(item => (!album.value || item.album === album.value) &&
    (!category.value || (item.category?.toLowerCase() || '*') === category.value) && matchesVideo(item,query))
  grid.replaceChildren(...matches.map(card))
  status(matches.length ? '' : !items.length ? 'В выбранной папке S3 пока нет видео.' :
    !list.length ? 'Здесь появятся просмотренные видео.' : 'Ничего не найдено. Измените запрос или альбом.')
}

const tiles = $('#tiles')
const prev = $('#prevCategory'), next = $('#nextCategory')
function scrollControls() {
  const overflow = tiles.scrollWidth - tiles.clientWidth
  prev.hidden = next.hidden = overflow < 2
  prev.disabled = tiles.scrollLeft < 2
  next.disabled = tiles.scrollLeft >= overflow - 2
}
tiles.onscroll = scrollControls
new ResizeObserver(scrollControls).observe(tiles)
for (const arrow of [prev,next]) {
  arrow.onclick = () => tiles.scrollBy({left:(arrow === prev ? -1 : 1)*tiles.clientWidth*0.8,
    behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'})
}
function syncTile() {
  const old = tiles.querySelector('[aria-pressed="true"]')
  if (old?.value === category.value) return
  const chosen = tiles.children[category.selectedIndex]
  old?.setAttribute('aria-pressed','false')
  if (!chosen) return
  chosen.setAttribute('aria-pressed','true')
  const x = chosen.offsetLeft
  if (x < tiles.scrollLeft || x + chosen.offsetWidth > tiles.scrollLeft + tiles.clientWidth)
    tiles.scrollLeft = x - (tiles.clientWidth - chosen.offsetWidth)/2
}
function categoryTile(group) {
  const tile = document.createElement('button')
  tile.value = group.key
  tile.setAttribute('aria-pressed','false')
  tile.title = group.name+' · '+group.count+' видео'
  const icon = document.createElement('span')
  icon.className = 'tileIcon'
  icon.setAttribute('aria-hidden','true')
  if (group.key) {
    icon.textContent = group.name.slice(0,1).toUpperCase()
    const hue = [...group.key].reduce((n,c) => (n*31+c.codePointAt(0))%360,0)
    tile.style.setProperty('--tone',hue)
  }
  tile.append(icon)
  if (group.cover) {
    const img = new Image()
    img.alt = ''
    img.loading = 'lazy'
    img.onerror = () => img.remove()
    img.src = media(group.cover)+'&cover=1'
    tile.append(img)
  }
  const name = document.createElement('strong')
  name.textContent = group.name
  const count = document.createElement('small')
  count.textContent = group.count+' видео'
  tile.append(name,count)
  tile.onclick = () => {
    category.value = group.key
    render()
  }
  return tile
}

function updateCategories() {
  const previous = category.value
  const groups = categoryGroups(items)
  category.length = 1
  for (const group of groups.slice(1)) category.add(new Option(group.name,group.key))
  category.value = groups.some(group => group.key === previous) ? previous : ''
  $('#categoryRail').hidden = !items.length
  tiles.replaceChildren(...groups.map(categoryTile))
  syncTile()
  scrollControls()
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
