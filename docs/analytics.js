(() => {
  const endpoint = document.querySelector('meta[name="rasp-analytics"]')?.content
  if (!endpoint || typeof crypto.randomUUID !== 'function') return

  // Keep the same ID across visits. If browser storage is disabled, skip collection.
  let visitor
  try {
    visitor = localStorage.getItem('rasp.visitor')
    if (!visitor) {
      visitor = crypto.randomUUID()
      localStorage.setItem('rasp.visitor', visitor)
    }
  } catch {
    return
  }

  window.raspMetric = name => {
    if (!navigator.onLine) return
    fetch(endpoint, { method:'POST', credentials:'omit', referrerPolicy:'no-referrer',
      body:('f:' + name).padEnd(38), keepalive:true }).catch(() => {})
  }
  let opened = false
  let pending = false
  let lastSent = -Infinity
  async function send() {
    if (document.hidden || !navigator.onLine || pending || performance.now() - lastSent < 110000) return
    pending = true
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        body: `${opened ? 'p' : 'o'}:${visitor}`,
        signal: AbortSignal.timeout(10000),
      })
      if (response.ok) {
        if (!opened) window.raspMetric(matchMedia('(pointer:coarse)').matches ? 'mobile' : 'desktop')
        opened = true
        lastSent = performance.now()
      }
    } catch {
      // Analytics is independent of the timetable, including offline mode.
    } finally {
      pending = false
    }
  }

  document.addEventListener('visibilitychange', send)
  window.addEventListener('online', send)
  window.addEventListener('pageshow', send)
  setInterval(send, 30000)
  send()
})()
