// Keep only one preview active across all cards, including the hover delay.
let active = null

export function moments(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return []
  if (duration < 4) return [{start:0,end:duration}]
  const length = Math.min(1.7,duration * 0.14)
  return [0.08,0.32,0.56,0.8].map(position => ({
    start:duration*position, end:duration*position+length
  }))
}

export function stopPreview() {
  const previous = active
  active = null
  previous?.dispose()
}

export function previewOnHover(button,art,src) {
  button.onpointerenter = event => {
    if (event.pointerType === 'touch' || document.hidden ||
        matchMedia('(prefers-reduced-motion: reduce)').matches ||
        navigator.connection?.saveData) return
    stopPreview()
    const clip = document.createElement('video')
    const progress = document.createElement('span')
    const current = {dispose}
    active = current
    const delay = setTimeout(start,350)
    let timeout, segments, index = 0
    const events = new AbortController()

    function dispose() {
      clearTimeout(delay)
      clearTimeout(timeout)
      button.onpointerleave = button.onpointercancel = null
      events.abort()
      clip.pause()
      clip.removeAttribute('src')
      clip.load()
      clip.remove()
      progress.remove()
    }
    function finish() {
      if (active === current) stopPreview()
    }
    function start() {
      if (!button.isConnected || document.hidden) return finish()
      clip.className = 'preview'
      clip.setAttribute('aria-hidden','true')
      clip.muted = clip.defaultMuted = clip.playsInline = true
      clip.disablePictureInPicture = true
      clip.preload = 'metadata'
      progress.className = 'previewProgress'
      const listen = (event,fn) => clip.addEventListener(event,fn,{signal:events.signal})
      listen('error',finish)
      listen('ended',finish)
      listen('loadedmetadata',() => {
        segments = moments(clip.duration)
        if (!segments.length) return finish()
        progress.style.setProperty('--count',segments.length)
        playSegment()
      })
      listen('playing',() => {
        clip.classList.add('visible')
        progress.classList.add('visible')
      })
      listen('timeupdate',() => {
        if (!segments || clip.seeking || !segments[index]) return
        const {start,end} = segments[index]
        const fraction = Math.max(0,Math.min(1,(clip.currentTime-start)/(end-start)))
        progress.style.setProperty('--fraction',(index+fraction)/segments.length)
        if (clip.currentTime < end) return
        index++
        if (index === segments.length) return finish()
        playSegment()
      })
      function playSegment() {
        clip.currentTime = segments[index].start
        clip.play().catch(finish)
      }
      art.append(clip,progress)
      timeout = setTimeout(finish,20000)
      clip.src = src
    }
    button.onpointerleave = button.onpointercancel = finish
  }
}
