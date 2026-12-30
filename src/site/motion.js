/* Corvy — Movimiento de la página: todo depende del desplazamiento de quien mira. Sin librerías. */
(() => {
  const $ = (q, el = document) => [...el.querySelectorAll(q)];
  const move = document.documentElement.classList.contains('move');
  const wide = matchMedia('(min-width: 800px)');
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

  // Palabra gigante de la portada y firma del pie: ocupan justo el ancho, con cualquier nombre.
  const fit = () => $('.word,.sign').forEach((el) => {
    const room = el.classList.contains('word') ? innerWidth * 1.02 : el.parentElement.clientWidth;
    el.style.fontSize = '100px';
    const r = document.createRange();
    r.selectNodeContents(el);
    const tall = el.classList.contains('word') ? innerHeight * (wide.matches ? 0.46 : 0.3) : 340;
    el.style.fontSize = `${Math.min(tall, (100 * room) / r.getBoundingClientRect().width)}px`;
  });
  const loose = $('.word i');
  loose.forEach((i) => { i.style.animation = 'none'; });
  fit();
  document.fonts.ready.then(() => { fit(); loose.forEach((i) => { i.style.animation = ''; }); });
  addEventListener('resize', fit);

  // Abierto ahora, con la hora de Chile y no la del visitante.
  const hours = document.body.dataset.hours && JSON.parse(document.body.dataset.hours);
  if (hours) {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
    const [d, m] = [now.getDay(), now.getHours() * 60 + now.getMinutes()];
    const h = (x) => `${Math.floor(x / 60) % 24}:${String(x % 60).padStart(2, '0')}`;
    const on = hours.find(([k, a, b]) => k === d && m >= a && m < b);
    const next = [...Array(8).keys()].map((n) => hours.filter(([k, a]) => k === (d + n) % 7 && (n || a > m)).sort((x, y) => x[1] - y[1])[0]).map((x, n) => x && [n, x[1]]).find(Boolean);
    const day = next && (next[0] === 0 ? 'hoy' : next[0] === 1 ? 'mañana' : `el ${['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][(d + next[0]) % 7]}`);
    $('[data-open]').forEach((el) => { el.textContent = on ? `Abierto ahora, hasta las ${h(on[2])}` : next ? `Cerrado, abrimos ${day} a las ${h(next[1])}` : ''; el.classList.toggle('yes', !!on); el.hidden = !el.textContent; });
  }

  // Filtros: los productos se reacomodan en vez de saltar.
  $('.filters').forEach((f) => f.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const apply = () => { $('button', f).forEach((x) => x.setAttribute('aria-pressed', x === b)); $(':scope>li', f.nextElementSibling).forEach((l) => { l.hidden = !!b.dataset.cat && l.dataset.cat !== b.dataset.cat; }); };
    if (move && document.startViewTransition) document.startViewTransition(apply); else apply();
  }));
  $('.compare').forEach((c) => { const i = c.querySelector('input'); i.addEventListener('input', () => c.style.setProperty('--x', `${i.value}%`)); });
  if (!move) { $('video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); }); return; }

  // Títulos: cada palabra sube desde su línea.
  $('[data-lines]').forEach((el) => {
    let n = 0;
    const cut = (node) => [...node.childNodes].forEach((c) => {
      if (c.nodeType === 1) return cut(c);
      if (c.nodeType !== 3) return;
      const parts = c.textContent.split(/(\s+)/).map((w) => { if (!w.trim()) return document.createTextNode(w); const o = document.createElement('span'); o.className = 'w'; const i = document.createElement('span'); i.textContent = w; i.style.setProperty('--k', n++); o.append(i); return o; });
      c.replaceWith(...parts);
    });
    cut(el);
  });
  $('[data-ink]').forEach((el) => { const cut = (node) => [...node.childNodes].forEach((c) => { if (c.nodeType === 1) return cut(c); if (c.nodeType === 3) c.replaceWith(...c.textContent.split(/(\s+)/).map((w) => { if (!w.trim()) return document.createTextNode(w); const s = document.createElement('span'); s.className = 'ink'; s.textContent = w; return s; })); }); cut(el); });
  const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target); } }), { rootMargin: '0px 0px -10% 0px' });
  $('[data-lines],[data-r]').forEach((el) => seen.observe(el));

  // Portada: el avance mueve el objeto, la palabra, los momentos y el color.
  const hero = document.querySelector('.s-hero');
  const seq = hero?.querySelector('.seq');
  const photo = hero?.matches('.h-image,.h-video');
  const frames = [];
  if (seq) {
    const N = Number(seq.dataset.n);
    const src = (i) => `${seq.dataset.seq}/${String(i + 1).padStart(2, '0')}.webp`;
    const load = (i) => { const im = new Image(); im.src = src(i); im.decode().then(() => { frames[i] = im; }).catch(() => {}); };
    // Primero uno de cada cuatro: el giro ya funciona mientras llega el resto.
    for (let i = 0; i < N; i += 4) load(i);
    const rest = () => { for (let i = 0; i < N; i++) if (i % 4) load(i); };
    if (document.readyState === 'complete') rest(); else addEventListener('load', rest);
  }
  const scenes = hero ? hero.querySelectorAll('.moments li') : [];
  const palettes = hero ? [...hero.classList].find((c) => c.startsWith('t-')) : '';
  const colors = [palettes, ...{ poster: ['t-pop', 't-deep', 't-tint'], craft: ['t-brand', 't-tint', 't-deep'], showcase: ['t-brand', 't-deep', 't-pop'] }[document.body.className.replace(/.*look-(\w+).*/, '$1')] || []];
  let shown = hero?.matches('.h-slides') ? 0 : -1;
  let last = -1;
  const rails = $('.m-rail');
  const lanes = $('.lane');
  const inks = $('[data-ink]').map((el) => [el, $('.ink', el)]);
  const steps = $('.steps ol').map((ol) => [ol, $(':scope>li', ol)]);
  const grows = $('.grow');
  const cards = $('.stack>li');
  const sizes = () => rails.forEach((s) => { const r = s.querySelector('.rail'); s.style.height = wide.matches ? `${innerHeight + r.scrollWidth - r.clientWidth}px` : ''; if (!wide.matches) r.style.transform = ''; });
  sizes();
  addEventListener('resize', sizes);
  addEventListener('load', sizes);

  const draw = () => {
    const vh = innerHeight;
    if (hero) {
      const r = hero.getBoundingClientRect();
      if (photo && r.bottom <= 60) document.querySelector('.bar').classList.remove('over');
      if (r.bottom > 0) {
        const p = clamp(-r.top / Math.max(1, r.height - vh));
        hero.style.setProperty('--p', p.toFixed(4));
        if (photo) document.querySelector('.bar').classList.toggle('over', p > 0.36 && r.bottom > 60);
        if (seq) {
          let i = Math.round(p * (seq.dataset.n - 1));
          for (let d = 0; d < 4 && !frames[i]; d++) i = frames[i - 1] ? i - 1 : i + 1;
          if (frames[i] && i !== last) { seq.src = frames[i].src; last = i; }
        }
        // 0 es la portada; después, un momento a la vez.
        const k = scenes.length ? Math.min(scenes.length, Math.floor(p * (scenes.length + 1) + 0.12)) : 0;
        if (k !== shown) {
          shown = k;
          hero.dataset.scene = k;
          scenes.forEach((li, i) => li.classList.toggle('now', i === k - 1));
          if (colors.length > 1) { hero.classList.remove(...colors); hero.classList.add(colors[k % colors.length]); }
        }
      }
    }
    if (wide.matches) rails.forEach((s) => { const r = s.getBoundingClientRect(); const el = s.querySelector('.rail'); el.style.transform = `translate3d(${-clamp(-r.top / Math.max(1, r.height - vh)) * (el.scrollWidth - el.clientWidth)}px,0,0)`; });
    lanes.forEach((l) => { const r = l.getBoundingClientRect(); if (r.bottom < -200 || r.top > vh + 200) return; const p = (vh - r.top) / (vh + r.height); const room = Math.max(0, l.scrollWidth - innerWidth); l.style.transform = `translate3d(${l.dataset.dir > 0 ? -p * room : (p - 1) * room}px,0,0)`; });
    inks.forEach(([el, w]) => { const r = el.getBoundingClientRect(); const p = clamp((vh * 0.88 - r.top) / (r.height + vh * 0.38)) * w.length; w.forEach((s, i) => { s.style.opacity = clamp(p - i + 0.4, 0.16, 1); }); });
    steps.forEach(([ol, li]) => { const r = ol.getBoundingClientRect(); ol.style.setProperty('--p', clamp((vh * 0.6 - r.top) / r.height)); li.forEach((x) => x.classList.toggle('now', x.getBoundingClientRect().top < vh * 0.62)); });
    grows.forEach((g) => { const r = g.getBoundingClientRect(); g.style.setProperty('--g', clamp((vh - r.top) / (vh * 0.8))); });
    cards.forEach((c, i) => { const n = cards[i + 1]; if (n && n.parentElement === c.parentElement) c.style.setProperty('--under', clamp(1 - (n.getBoundingClientRect().top - c.getBoundingClientRect().top) / c.offsetHeight)); });
  };
  // El menú toma el color de lo que tiene debajo.
  const bar = document.querySelector('.bar');
  const areas = $('main>section,.foot');
  const tone = (el) => [...el.classList].find((c) => /^t-/.test(c));
  let here;
  let due = false;
  const ask = () => { if (!due) { due = true; requestAnimationFrame(() => { due = false; draw(); paint(); }); } };
  const paint = () => { const a = areas.find((x) => { const r = x.getBoundingClientRect(); return r.top <= 40 && r.bottom > 40; }); if (a && !bar.classList.contains(tone(a))) { bar.classList.remove(tone(bar)); bar.classList.add(tone(a)); } if (a !== here) { here = a; $('.bar .links a').forEach((l) => l.toggleAttribute('data-here', !!a && l.hash === `#${a.id}`)); } };
  addEventListener('scroll', ask, { passive: true });
  addEventListener('resize', ask);
  draw();

  // La luz y el objeto acompañan al mouse.
  if (matchMedia('(hover: hover)').matches) {
    hero?.addEventListener('pointermove', (e) => { hero.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3)); hero.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3)); });
    $('.rows>li').forEach((li) => { const p = li.querySelector('.peek'); if (p) li.addEventListener('pointermove', (e) => { const r = li.getBoundingClientRect(); p.style.setProperty('--px', `${e.clientX - r.left}px`); p.style.setProperty('--py', `${e.clientY - r.top}px`); }); });
  }
})();
