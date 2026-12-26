/*
  StockBubbles: บับเบิลหุ้นที่ดูล่าสุด แบบ Chat Heads ไม่ต้องลง library เพิ่ม

  const bubbles = StockBubbles.create({ onOpen: (stock) => ไปหน้าหุ้น(stock.symbol) });
  bubbles.view({ symbol, name, logo, pct });  // ตอนเข้าหน้าหุ้น
  bubbles.leave();                            // ตอนออกจากหน้าหุ้น -> บับเบิลโผล่
  bubbles.update('NVDA', { price: 140.81, prevClose: 134.93 });  // ราคาสดเข้ามา คิด % ให้เอง
  bubbles.symbols();                          // หุ้นที่มีบับเบิลอยู่ ใช้ subscribe ราคา (หรือรับผ่าน option onChange)
  bubbles.clear();  bubbles.destroy();
*/
(function (root) {
  const SIZE = 56, EDGE = 14, LABEL = 42, STEP = 108, STACK = 5, MAGNET = 84, TAP = 8;

  // z-index 60: เหนือเมนูล่าง (50) แต่อยู่ใต้หน้าต่าง popup ของแอพ (70 ขึ้นไป)
  const CSS = `
    :host{position:fixed;inset:0;z-index:60;pointer-events:none;font:600 14px/1.2 system-ui,sans-serif}
    *{box-sizing:border-box}
    .shade{position:absolute;inset:0;background:#000a;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);opacity:0;transition:opacity .2s}
    .open .shade{opacity:1;pointer-events:auto}
    .floor{position:absolute;inset:auto 0 0;height:190px;background:linear-gradient(#0000,#000c);opacity:0;transition:opacity .2s}
    .x{position:absolute;left:0;top:0;width:60px;height:60px;margin:-30px;border-radius:50%;display:grid;place-items:center;
      background:#26282d;border:2px solid #fff;color:#fff;opacity:0;scale:.4;transition:opacity .2s,scale .2s,background .15s}
    .drag .floor,.drag .x{opacity:1}.drag .x{scale:1}
    .drag.hot .x{scale:1.3;background:#d92d3ab8;z-index:60}
    .b{--c:#8b9098;position:absolute;left:0;top:0;width:${SIZE}px;height:${SIZE}px;
      pointer-events:auto;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;
      -webkit-tap-highlight-color:transparent;will-change:transform}
    .b.up{--c:#3ddc97}.b.down{--c:#ff5c6c}
    button{font:inherit;color:inherit;border:0;padding:0;background:none;cursor:inherit}
    .face{display:block;width:100%;height:100%;padding:4px;border-radius:50%;background:#101216;
      box-shadow:inset 0 0 0 2px var(--c),0 8px 22px #0009;transition:scale .18s,box-shadow .3s;
      animation:pop .28s cubic-bezier(.2,1.5,.5,1)}
    .logo{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;overflow:hidden;color:#fff;font-size:12.5px;font-weight:700}
    .logo img{width:100%;height:100%;object-fit:cover;pointer-events:none}
    :focus-visible{outline:3px solid #6ea8ff;outline-offset:3px}
    .tag{position:absolute;top:${SIZE + 7}px;left:50%;translate:-50% 0;min-width:66px;padding:4px 8px 5px;border-radius:12px;
      text-align:center;white-space:nowrap;color:#fff;background:#16181dd9;-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);
      box-shadow:inset 0 0 0 1px #ffffff1f,0 4px 14px #0006;transition:opacity .15s}
    .tag b,.tag i{display:block;font-style:normal}
    .tag b{font-size:11.5px;font-weight:600;line-height:14px}
    .tag i{font-size:13px;font-weight:700;line-height:16px;color:var(--c);font-variant-numeric:tabular-nums}
    .back .tag,.drag .tag{opacity:0;pointer-events:none}
    .b:active .face{scale:.95}.hot .held .face,.hot:not(.open) .face{scale:.8}
    .gone,.gone *{pointer-events:none}.gone .face{scale:0}.gone .tag{opacity:0}
    @keyframes pop{from{scale:0}}
    @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;

  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

  function create(options) {
    const opt = Object.assign({ onOpen() {}, onChange() {}, max: 5, top: 60, bottom: 90, viewing: null, storageKey: 'stock-bubbles' }, options);
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style><div class="root"><div class="shade"></div><div class="floor"></div>
      <div class="x" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2.5" stroke-linecap="round"><path d="M5 5l14 14M19 5L5 19"/></svg></div></div>`;
    document.body.append(host);
    const box = shadow.querySelector('.root'), xEl = shadow.querySelector('.x');

    let items = [];          // ใหม่สุดอยู่หน้า
    let current = null;      // หุ้นที่กำลังเปิดดูอยู่ ไม่โชว์เป็นบับเบิล
    let side = 'right', homeY = innerHeight * 0.55;
    let open = false, drag = null, frame = 0, last = 0;

    /* ---------- จำค่าไว้ข้ามการรีเฟรช ---------- */
    const symbols = () => items.map((i) => i.data.symbol);
    const save = () => {
      // เก็บหุ้นที่เปิดดูอยู่ด้วย เว็บที่โหลดหน้าใหม่ทุกครั้งจะได้ไม่หาย (view() จะเอาออกเองถ้าเป็นหุ้นเดิม)
      const list = (current ? [current] : []).concat(items.map((i) => i.data)).slice(0, opt.max);
      try {
        localStorage.setItem(opt.storageKey, JSON.stringify({ side, homeY, list }));
      } catch (e) { /* ใช้ storage ไม่ได้ก็ทำงานต่อได้ */ }
      opt.onChange(symbols());
    };
    const load = () => {
      try {
        const s = JSON.parse(localStorage.getItem(opt.storageKey));
        if (!s) return;
        if (s.side === 'left') side = 'left';
        if (Number.isFinite(s.homeY)) homeY = s.homeY;
        (s.list || []).slice(0, opt.max).reverse().forEach((d) => {
          if (!d || !d.symbol) return;
          // รีเฟรชในหน้าหุ้น: หุ้นของหน้านั้นคือตัวที่เปิดดูอยู่ ไม่ใช่บับเบิล
          if (d.symbol === opt.viewing) current = d; else add(d);
        });
      } catch (e) { /* ข้อมูลเก่าเสีย เริ่มใหม่ */ }
    };

    /* ---------- ตำแหน่ง ---------- */
    const clamp = (v, a, b) => Math.max(a, Math.min(Math.max(a, b), v));
    const edgeX = () => (side === 'left' ? EDGE : innerWidth - SIZE - EDGE);
    const minY = () => opt.top, maxY = () => innerHeight - opt.bottom - SIZE - LABEL;
    const xPos = () => ({ x: innerWidth / 2, y: innerHeight - 84 });

    function layout() {
      box.classList.toggle('open', open);
      box.classList.toggle('left', side === 'left');
      const x = xPos();
      xEl.style.left = x.x + 'px'; xEl.style.top = x.y + 'px';
      const step = Math.min(STEP, (maxY() - minY()) / Math.max(1, items.length - 1));   // จอเตี้ยก็บีบให้พอดี
      const tall = (items.length - 1) * step;
      const y0 = clamp(homeY, minY(), open ? maxY() - tall : maxY());
      items.forEach((it, n) => {
        it.el.style.zIndex = 50 - n;
        const hidden = !open && n > 2;
        it.el.style.visibility = hidden ? 'hidden' : '';
        const back = !open && n > 0;
        it.el.classList.toggle('back', back);
        it.el.querySelectorAll('button').forEach((b) => { b.tabIndex = back ? -1 : 0; });
        if (drag && drag.it === it) return;
        if (drag && !open) return;
        const d = Math.min(n, 2) * STACK;
        it.tx = edgeX() + (open ? 0 : side === 'left' ? d : -d);
        it.ty = y0 + (open ? n * step : 0);
      });
      wake();
    }

    /* ---------- สปริง ---------- */
    function wake() { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } }
    function tick(now) {
      let dt = Math.min(0.032, (now - last) / 1000), moving = false;
      last = now;
      if (drag && !open) items.forEach((it, n) => {   // ตัวหลังไหลตามตัวหน้า
        if (n) { it.tx = items[n - 1].x + (n > 2 ? 0 : side === 'left' ? STACK : -STACK); it.ty = items[n - 1].y; }
      });
      items.forEach((it, n) => {
        const held = drag && drag.it === it;
        if (calm.matches || (held && !drag.hot)) {
          it.x = it.tx; it.y = it.ty; it.vx = it.vy = 0;
        } else {
          const k = held ? 700 : 420 - Math.min(n, 3) * 60, c = held ? 42 : 29;
          for (let s = 0; s < 4; s++) {
            const h = dt / 4;
            it.vx += ((it.tx - it.x) * k - it.vx * c) * h; it.vy += ((it.ty - it.y) * k - it.vy * c) * h;
            it.x += it.vx * h; it.y += it.vy * h;
          }
          if (Math.abs(it.tx - it.x) + Math.abs(it.ty - it.y) < 0.3 && Math.abs(it.vx) + Math.abs(it.vy) < 4) {
            it.x = it.tx; it.y = it.ty; it.vx = it.vy = 0;
          } else moving = true;
        }
        it.el.style.transform = `translate3d(${it.x}px,${it.y}px,0)`;
      });
      frame = moving || drag ? requestAnimationFrame(tick) : 0;
    }

    /* ---------- สร้าง / ลบ ---------- */
    function paint(it) {
      const d = it.data, $ = (q) => it.el.querySelector(q), logo = $('.logo');
      if (Number.isFinite(d.price) && d.prevClose > 0) d.pct = (d.price / d.prevClose - 1) * 100;
      const has = Number.isFinite(d.pct);
      const text = has ? (Math.abs(d.pct) < 0.005 ? '' : d.pct < 0 ? '−' : '+') + Math.abs(d.pct).toFixed(2) + '%' : '–';
      it.el.classList.toggle('up', has && d.pct >= 0);
      it.el.classList.toggle('down', has && d.pct < 0);
      $('.face').setAttribute('aria-label', `เปิด ${d.symbol} ${text} กด Delete เพื่อเอาออก`);
      $('.tag b').textContent = d.symbol;
      const val = $('.tag i');
      if (val.textContent !== text) {
        val.textContent = text;
        if (has && Number.isFinite(it.shown) && !calm.matches) {   // เลขเลื่อนขึ้น/ลงตามทิศที่ขยับ
          const from = d.pct > it.shown ? 8 : -8;
          val.animate([{ transform: `translateY(${from}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
            { duration: 220, easing: 'ease-out' });
        }
        it.shown = d.pct;
      }
      if (it.logo === d.logo && logo.firstChild) return;
      it.logo = d.logo;
      const letters = () => {
        logo.style.background = d.color || `hsl(${hue(d.symbol)} 55% 38%)`;
        logo.textContent = d.symbol.slice(0, 4);
      };
      if (!d.logo) return letters();
      const img = new Image();
      img.alt = ''; img.draggable = false; img.onerror = letters; img.src = d.logo;
      logo.style.background = '#fff';
      logo.replaceChildren(img);
    }
    function add(data) {
      const old = items.find((i) => i.data.symbol === data.symbol);
      if (old) {
        items = [old, ...items.filter((i) => i !== old)];
        Object.assign(old.data, data); paint(old);
        return;
      }
      const el = document.createElement('div');
      el.className = 'b';
      el.innerHTML = `<button type="button" class="face"><span class="logo"></span></button>
        <span class="tag" aria-hidden="true"><b></b><i></i></span>`;
      const y = clamp(homeY, minY(), maxY());
      const it = { el, data: { ...data }, x: edgeX(), y, tx: 0, ty: 0, vx: 0, vy: 0 };
      paint(it); bind(it); box.append(el);
      items.unshift(it);
      items.slice(opt.max).forEach(drop);
      items = items.slice(0, opt.max);
    }
    function drop(it) { it.el.classList.add('gone'); setTimeout(() => it.el.remove(), 200); }
    function remove(list) {
      list.forEach(drop);
      items = items.filter((i) => !list.includes(i));
      if (items.length < 2) open = false;
      save(); layout();
    }

    /* ---------- แตะ / ลาก ---------- */
    function tap(it) {
      if (!open && items.length > 1) { open = true; layout(); return; }
      open = false; layout();
      opt.onOpen({ ...it.data });
    }
    function bind(it) {
      const el = it.el;
      el.addEventListener('pointerdown', (e) => {
        if (drag || e.button) return;
        const lead = open ? it : items[0];
        drag = { it: lead, id: e.pointerId, sx: e.clientX, sy: e.clientY, dx: e.clientX - lead.x, dy: e.clientY - lead.y,
          px: e.clientX, pt: e.timeStamp, v: 0, moved: false, hot: false };
        lead.tx = lead.x; lead.ty = lead.y;
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        if (!drag.moved) {
          if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < TAP) return;
          drag.moved = true; box.classList.add('drag'); drag.it.el.classList.add('held');
        }
        const dt = e.timeStamp - drag.pt;
        if (dt > 0) { drag.v = drag.v * 0.4 + ((e.clientX - drag.px) / dt) * 0.6; drag.px = e.clientX; drag.pt = e.timeStamp; }
        const x = xPos(), hot = Math.hypot(e.clientX - x.x, e.clientY - x.y) < MAGNET;
        if (hot && !drag.hot && navigator.vibrate) navigator.vibrate(12);
        drag.hot = hot; box.classList.toggle('hot', hot);
        drag.it.tx = hot ? x.x - SIZE / 2 : e.clientX - drag.dx;
        drag.it.ty = hot ? x.y - SIZE / 2 : e.clientY - drag.dy;
        wake();
      });
      const end = (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        const d = drag; drag = null;
        box.classList.remove('drag', 'hot'); d.it.el.classList.remove('held');
        if (!d.moved) { layout(); if (e.type === 'pointerup') tap(open ? it : items[0]); return; }
        if (d.hot && e.type === 'pointerup') { remove(open ? [d.it] : items.slice()); return; }
        if (!open) {                                   // ปล่อยแล้วเด้งไปชิดขอบ ตามแรงเหวี่ยง
          side = d.it.x + SIZE / 2 + d.v * 180 < innerWidth / 2 ? 'left' : 'right';
          homeY = clamp(d.it.y, minY(), maxY());
          d.it.vx = d.v * 1000;
          save();
        }
        layout();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.querySelector('.face').addEventListener('click', (e) => { if (e.detail === 0) tap(it); });   // คีย์บอร์ด / screen reader
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(open ? [it] : items.slice()); }
        if (e.key === 'Escape') { open = false; layout(); }
      });
    }
    shadow.querySelector('.shade').addEventListener('click', () => { open = false; layout(); });
    addEventListener('resize', layout);

    load(); layout();

    return {
      view(stock) {
        if (current && current.symbol !== stock.symbol) add(current);
        current = { ...stock }; open = false;
        const same = items.filter((i) => i.data.symbol === stock.symbol);
        same.forEach(drop); items = items.filter((i) => !same.includes(i));
        save(); layout();
      },
      leave() { if (current) { add(current); current = null; save(); layout(); } },
      update(symbol, patch) {
        if (current && current.symbol === symbol) Object.assign(current, patch);
        const it = items.find((i) => i.data.symbol === symbol);
        if (it) { Object.assign(it.data, patch); paint(it); }
      },
      symbols,
      /** หุ้นที่ดูล่าสุด ใหม่สุดอยู่หน้า รวมตัวที่เปิดดูอยู่ */
      recent: () => (current ? [current] : []).concat(items.map((i) => i.data)).slice(0, opt.max),
      /** ใช้รายการจากเครื่องอื่นแทน ยกเว้นตอนที่ผู้ใช้กำลังจับหรือกางบับเบิลอยู่ */
      adopt(list) {
        if (drag || open) return;
        const next = list.filter((d) => !current || d.symbol !== current.symbol);
        items.filter((i) => !next.some((d) => d.symbol === i.data.symbol)).forEach(drop);
        items = items.filter((i) => next.some((d) => d.symbol === i.data.symbol));
        next.slice().reverse().forEach((d) => add(d));
        save(); layout();
      },
      clear() { current = null; remove(items.slice()); },
      destroy() { cancelAnimationFrame(frame); removeEventListener('resize', layout); host.remove(); },
    };
  }

  root.StockBubbles = { create };
})(window);
