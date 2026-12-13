import {recommend} from './catalog.js'

const $ = selector => document.querySelector(selector)
const grid = $('#grid'), search = $('#search'), album = $('select')
const modal = $('dialog'), player = $('video')
const tabs = [...document.querySelectorAll('nav button')]
let items = [], mode = 0, recent = [], selected
try {
  const saved = JSON.parse(localStorage.getItem('mhv-history'))
  if (Array.isArray(saved)) recent = saved.slice(0,100)
} catch {}

const media = item => '/media?key=' + encodeURIComponent(item.key)
function openVideo(item) {
  selected = item
  $('#name').textContent = item.title
  $('#error').textContent = ''
  player.src = media(item)
  modal.showModal()
  player.play().catch(() => {})
}
player.onplaying = () => {
  if (!selected) return
  recent = [selected.key,...recent.filter(key => key !== selected.key)].slice(0,100)
  try { localStorage.setItem('mhv-history',JSON.stringify(recent)) } catch {}
}
player.onerror = () => {
  $('#error').textContent = 'Не удалось воспроизвести видео. Проверьте формат файла и доступ к S3.'
}
$('#close').onclick = () => modal.close()
modal.onclose = () => {
  selected = null
  player.removeAttribute('src')
  player.load()
  render()
}

function card(item) {
  const button = document.createElement('button')
  button.className = 'card'
  button.innerHTML = '<span class="art"><span class="play">▶</span></span><b></b><small></small>'
  const art = button.firstChild
  art.style.setProperty('--h',[...item.key].reduce((n,c) => (n*31+c.codePointAt(0))%360,0))
  function image(src) {
    const img = new Image()
    img.loading = 'lazy'
    img.alt = ''
    img.onerror = () => img.remove()
    img.src = src
    art.prepend(img)
  }
  if (item.cover) image(media(item)+'&cover=1')
  button.querySelector('b').textContent = item.title
  button.querySelector('small').textContent = item.album + ' · ' +
    new Date(item.date).toLocaleDateString('ru',{day:'numeric',month:'short',year:'numeric'})
  button.onclick = () => openVideo(item)
  return button
}

function status(message) {
  $('#state').hidden = !message
  $('#state p').textContent = message
  $('#retry').hidden = !message
}
function render() {
  $('h1').textContent = ['Рекомендации','Новые видео','История просмотров'][mode]
  const byKey = new Map(items.map(item => [item.key,item]))
  const list = mode === 0 ? recommend(items,recent) : mode === 1 ? items :
    recent.map(key => byKey.get(key)).filter(Boolean)
  const query = search.value.trim().toLowerCase()
  const matches = list.filter(item => (!album.value || item.album === album.value) &&
    (item.title+' '+item.album).toLowerCase().includes(query))
  grid.replaceChildren(...matches.map(card))
  status(matches.length ? '' : !items.length ? 'В выбранной папке S3 пока нет видео.' :
    !list.length ? 'Здесь появятся просмотренные видео.' : 'Ничего не найдено. Измените запрос или альбом.')
}

async function load() {
  $('#retry').hidden = true
  $('#state p').textContent = 'Загружаем видео…'
  try {
    const response = await fetch('/api/feed')
    if (!response.ok) return status(await response.text())
    items = await response.json()
    album.length = 1
    for (const name of new Set(items.map(item => item.album))) album.add(new Option(name,name))
    tabs.forEach((tab,i) => tab.onclick = () => {
      mode = i
      tabs.forEach(t => t.classList.toggle('active',t === tab))
      render()
    })
    search.oninput = album.onchange = render
    render()
  } catch { status('Не удалось получить видео. Проверьте соединение.') }
}
$('#retry').onclick = load
load()
