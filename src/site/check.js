/** Corvy — Mira la web terminada: mide lo que se sale o no carga, y la recorre bajando para fotografiar las animaciones en marcha. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const { withBrowser } = require('../lib/headless');

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2', mp4: 'video/mp4' };

const PROBE = `(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));
const W=innerWidth,name=e=>(e.closest('section')?.id||e.closest('nav,footer')?.className||'')+' «'+(e.textContent||e.alt||e.tagName).trim().replace(/\\s+/g,' ').slice(0,40)+'»';
const seen=e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&getComputedStyle(e).visibility!=='hidden'};
return{wide:document.documentElement.scrollWidth-W,out:[...document.querySelectorAll('h1,h2,h3,p,a,li,dd,button')].filter(e=>seen(e)&&!e.closest('.skip,.rail,.lane,.strip,.track,.days,[role=tablist],dialog,[aria-hidden]')&&(e.getBoundingClientRect().right>W+2||(e.scrollWidth>e.clientWidth+4&&e.clientWidth&&getComputedStyle(e).display!=='inline'))).slice(0,4).map(name),
broken:[...document.images].filter(i=>i.getAttribute('src')&&!i.naturalWidth).map(i=>i.getAttribute('src')),anchors:[...document.querySelectorAll('a[href^="#"]')].filter(a=>a.hash&&!document.getElementById(decodeURIComponent(a.hash.slice(1)))).map(a=>a.hash),
small:[...document.querySelectorAll('a.btn,button')].filter(e=>seen(e)&&e.getBoundingClientRect().height<40).length,fonts:[...document.fonts].filter(x=>x.status==='error').map(x=>x.family)}})()`;
/** Puntos donde detenerse: la portada en cada momento y cada sección ya entrada; las largas, dos veces. */
const STOPS = `(()=>{const v=innerHeight,s=[];document.querySelectorAll('main>section,.foot').forEach(e=>{const t=e.getBoundingClientRect().top+scrollY,h=e.offsetHeight;if(e.classList.contains('s-hero')){const n=e.querySelectorAll('.moments li').length;for(let i=0;i<=n;i++)s.push(t+(h-v)*(n?Math.min(.97,(i+(i?.35:0))/(n+1)):0));if(!n&&h>v*1.2)s.push((h-v)*.8)}else if(e.classList.contains('s-strip'))return;else if(h>v*1.9)s.push(t+v*.12,t+h-v*1.15);else s.push(t+Math.max(0,(h-v)/2))});const m=document.documentElement.scrollHeight-v;return[...new Set(s.map(y=>Math.round(Math.max(0,Math.min(m,y)))))].filter((y,i,a)=>!i||Math.abs(y-a[i-1])>v*.2)})()`;

async function check(dir, sheet) {
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, 'http://x');
    const file = path.join(dir, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream' });
    // Todo carga de inmediato y el mapa externo se omite.
    r.end(file.endsWith('index.html') ? fs.readFileSync(file, 'utf8').replace(/ loading="lazy"/g, '').replace(/(<iframe [^>]*?)src="https:[^"]*"/g, '$1style="background:#d5dbe3"') : fs.readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'corvy-vista-'));
  try {
    const problems = [];
    const film = async (open, tag, size, max) => {
      const page = await open(url, { ...size, motion: true });
      await page.evaluate('document.documentElement.style.scrollBehavior="auto";new Promise(r=>setTimeout(()=>r(1),1700))');
      let stops = await page.evaluate(STOPS);
      if (stops.length > max) stops = [...stops.slice(0, max - 1), stops[stops.length - 1]];
      const files = [];
      // Lo que aparece al tocar: el segundo producto de la portada, una ficha y el pedido.
      const shoot = async (js, wait = 1100) => { if (await page.evaluate(`(()=>{const b=${js};if(!b)return 0;b.click();return 1})()`)) { await page.evaluate(`new Promise(r=>setTimeout(()=>r(1),${wait}))`); files.push(await page.shot(path.join(work, `${tag}-${String(files.length).padStart(2, '0')}.png`))); return true; } return false; };
      if (await page.evaluate('!!document.querySelector(".h-slides")')) { files.push(await page.shot(path.join(work, `${tag}-00.png`))); await shoot('document.querySelector(".reel [data-go=\'1\']")'); stops.shift(); }
      if (await shoot('document.querySelector("[data-open-id^=ficha]")')) { const add = 'document.querySelector(".sheet[open] [data-add]")'; if (await page.evaluate(`!!${add}`)) { await page.evaluate(`(()=>{${add}.click();return new Promise(r=>setTimeout(()=>r(1),1500))})()`); await shoot('document.querySelector("[data-cart]")'); } await page.evaluate('(()=>{document.querySelectorAll("dialog[open]").forEach(d=>d.close());localStorage.clear();return 1})()'); }
      const done = files.length;
      for (const [k, y] of stops.entries()) {
        const i = k + done;
        // Baja por tramos, como una persona: así se disparan las apariciones.
        await page.evaluate(`(async()=>{const a=scrollY,b=${y};for(let k=1;k<=5;k++){scrollTo(0,a+(b-a)*k/5);await new Promise(r=>setTimeout(r,70))}await new Promise(r=>setTimeout(r,1050));return 1})()`);
        files.push(await page.shot(path.join(work, `${tag}-${String(i).padStart(2, '0')}.png`)));
      }
      const bad = await page.evaluate('(()=>[...document.querySelectorAll("[data-lines]:not(.in),[data-r]:not(.in)")].filter(e=>e.getBoundingClientRect().bottom<0).length)()');
      if (bad) problems.push(`${bad} textos no llegaron a aparecer al bajar.`);
      await page.close();
      return files;
    };
    const [pc, cel, sizes] = await withBrowser(async ({ open }) => {
      const probe = async (width, mobile) => { const p = await open(url, { width, height: 860, mobile }); const r = await p.evaluate(PROBE); await p.close(); return r; };
      return Promise.all([film(open, 'pc', { width: 1366, height: 768 }, 16), film(open, 'cel', { width: 390, height: 844, mobile: true }, 10), Promise.all([probe(340, true), probe(390, true), probe(1366, false)])]);
    }, { timeout: 120000 });
    // Una sola lámina: arriba el recorrido en PC, abajo en celular.
    const tile = (files, w, h, cols, name) => new Promise((ok, no) => execFile(require('../paths').ffmpeg(), ['-loglevel', 'error', '-y', '-i', path.join(work, `${name}-%02d.png`), '-vf', `scale=${w}:${h},tile=${cols}x${Math.ceil(files.length / cols)}:padding=6:color=0x777777,pad=1560:ih:0:0:0x777777`, '-frames:v', '1', path.join(work, `${name}.png`)], { windowsHide: true }, (e) => (e ? no(new Error('No pude armar la vista.')) : ok())));
    await Promise.all([tile(pc, 384, 216, 4, 'pc'), tile(cel, 150, 325, 10, 'cel')]);
    await new Promise((ok, no) => execFile(require('../paths').ffmpeg(), ['-loglevel', 'error', '-y', '-i', path.join(work, 'pc.png'), '-i', path.join(work, 'cel.png'), '-filter_complex', 'vstack', '-frames:v', '1', sheet], { windowsHide: true }, (e) => (e ? no(new Error('No pude armar la vista.')) : ok())));
    const label = ['celular chico', 'celular', 'PC'];
    sizes.forEach((r, i) => {
      if (r.wide > 1) problems.push(`En ${label[i]} la página se sale ${r.wide} px a lo ancho.`);
      for (const t of r.out) problems.push(`En ${label[i]} no cabe: ${t}`);
    });
    const last = sizes[2];
    for (const b of new Set(last.broken)) problems.push(`No carga la imagen ${b}`);
    for (const a of new Set(last.anchors)) problems.push(`El enlace ${a} no lleva a ninguna sección.`);
    for (const f of new Set(last.fonts)) problems.push(`No carga la letra ${f}`);
    if (sizes[1].small) problems.push(`${sizes[1].small} botones son muy bajos para tocarlos en el celular.`);
    return problems;
  } finally { server.close(); server.closeAllConnections?.(); fs.rmSync(work, { recursive: true, force: true }); }
}

module.exports = { check };
