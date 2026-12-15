function clock(seconds) {
  const value = Math.max(0,Math.floor(seconds))
  const pad = n => String(n).padStart(2,'0')
  return (value>=3600 ? Math.floor(value/3600)+':' : '')+pad(Math.floor(value/60)%60)+':'+pad(value%60)
}

export function timeline(player) {
  const bar = document.querySelector('#timeline')
  const slider = bar.querySelector('input')
  const tip = bar.querySelector('#thumb')
  const preview = tip.querySelector('video')
  const label = tip.querySelector('span')
  const elapsed = bar.querySelector('#elapsed')
  const duration = bar.querySelector('#length')
  let timer, release, dragging = false, target = 0

  function clear() {
    clearTimeout(release)
    preview.removeAttribute('src')
    preview.load()
    preview.style.opacity = '0'
  }
  function hide() {
    tip.hidden = true
    clearTimeout(timer)
    timer = null
    clearTimeout(release)
    release = setTimeout(clear,3000)
  }
  function reset() {
    dragging = false
    bar.hidden = true
    hide()
    clear()
  }
  function paint(time) {
    elapsed.textContent = clock(time)
    slider.value = time
    slider.setAttribute('aria-valuetext',clock(time))
    slider.style.setProperty('--pos',(time/player.duration*100)+'%')
  }
  function sync() {
    if (!Number.isFinite(player.duration) || player.duration<=0) return
    bar.hidden = false
    duration.textContent = clock(player.duration)
    slider.max = player.duration
    slider.step = '0.1'
    if (!dragging) paint(player.currentTime)
  }
  function sample() {
    if (tip.hidden) return
    if (!preview.hasAttribute('src')) {
      preview.src = player.getAttribute('src')
      return
    }
    if (preview.readyState>=1 && !preview.seeking)
      preview.currentTime = Math.max(0,Math.min(target,preview.duration-0.05))
  }
  function show(fraction) {
    if (bar.hidden) return
    clearTimeout(release)
    target = player.duration*fraction
    label.textContent = clock(target)
    tip.hidden = false
    const width = slider.clientWidth
    tip.style.left = Math.max(0,Math.min(width-tip.offsetWidth,width*fraction-tip.offsetWidth/2))+'px'
    if (!timer) timer = setTimeout(() => {
      timer = null
      sample()
    },120)
  }
  preview.onloadedmetadata = sample
  preview.onseeked = () => {
    preview.style.opacity = '1'
    if (Math.abs(preview.currentTime-target)>0.25 && target<preview.duration) sample()
  }
  preview.onerror = () => { preview.style.opacity = '0' }
  slider.onpointermove = event => {
    if (dragging) return
    const rect = slider.getBoundingClientRect()
    show(Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)))
  }
  slider.onpointerdown = event => {
    dragging = true
    slider.setPointerCapture(event.pointerId)
  }
  slider.oninput = () => {
    const time = slider.valueAsNumber
    paint(time)
    show(time/player.duration)
  }
  slider.onchange = () => { player.currentTime = slider.valueAsNumber; hide() }
  slider.onpointerup = () => { dragging = false; hide() }
  slider.onpointercancel = () => { dragging = false; hide(); sync() }
  slider.onpointerleave = () => { if (!dragging) hide() }
  slider.onblur = hide
  for (const event of ['timeupdate','durationchange','loadedmetadata']) player.addEventListener(event,sync)
  player.addEventListener('emptied',reset)
  return reset
}
