// SwordSlash 27 — title intro.
//
//   import { playIntro } from './intro.js';
//   await playIntro({ audio });     // audio = createAudio() instance (optional)
//
// Full-screen overlay: "TAP TO START" (browsers only allow sound after a tap), then the title
// SWORDSLASH 27 appears, a sword slashes horizontally through it, the two halves split apart along
// a glowing spark line, the slice sound plays and the announcer shouts "SwordSlash Twenty-Seven!".
// ~3.5 s. A second tap / key skips. Removes itself and resolves. Never rejects.
// Extra options: { skipTap: true } starts right away (no tap screen), { timeScale: 2 } slows it down (tests).

const CSS = `
.ss27i{position:fixed;inset:0;z-index:2147483000;overflow:hidden;cursor:pointer;user-select:none;-webkit-user-select:none;
  touch-action:manipulation;-webkit-tap-highlight-color:transparent;
  background:radial-gradient(ellipse at 50% 55%,#1d2538 0%,#0b0e17 55%,#030407 100%);
  font-family:Impact,'Anton','Haettenschweiler','Arial Narrow Bold','Arial Black',system-ui,sans-serif;color:#fff}
.ss27i *{box-sizing:border-box}
.ss27i .rays{position:absolute;left:50%;top:50%;width:160vmax;height:160vmax;margin:-80vmax 0 0 -80vmax;opacity:.0;
  background:repeating-conic-gradient(from 0deg,rgba(255,190,90,.10) 0deg 6deg,rgba(0,0,0,0) 6deg 18deg);
  -webkit-mask:radial-gradient(circle,#000 0%,rgba(0,0,0,.6) 30%,transparent 62%);mask:radial-gradient(circle,#000 0%,rgba(0,0,0,.6) 30%,transparent 62%)}
.ss27i .tap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3vmin}
.ss27i .tap .sw{width:min(46vw,380px);filter:drop-shadow(0 0 12px rgba(120,200,255,.55))}
.ss27i .tap .t{font-size:clamp(26px,6.5vmin,64px);letter-spacing:.12em;color:#ffe9a8;text-shadow:0 0 18px rgba(255,170,60,.8),0 3px 0 #7a3b00;
  animation:ss27pulse 1.3s ease-in-out infinite}
.ss27i .tap .s{font:600 clamp(12px,2.2vmin,20px) system-ui,sans-serif;letter-spacing:.2em;color:#9fb2d6;opacity:.8}
@keyframes ss27pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.07);opacity:.75}}
.ss27i .stage{position:absolute;inset:0;display:none;align-items:center;justify-content:center}
.ss27i .title{position:relative;font-size:clamp(40px,13vw,190px);line-height:1;white-space:nowrap;letter-spacing:.02em}
.ss27i .half{position:absolute;left:0;top:0;width:100%;will-change:transform}
.ss27i .half,.ss27i .ghost{padding:.12em .2em}
.ss27i .half span{display:inline-block;background:linear-gradient(180deg,#fff7d6 0%,#ffd76a 34%,#f39a1e 50%,#ffe28a 51%,#c46a0b 78%,#7a3600 100%);
  -webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-stroke:.018em #2a1200;
  filter:drop-shadow(0 .03em 0 #2a1200) drop-shadow(0 0 .12em rgba(255,140,30,.55))}
.ss27i .half span.n27{margin-left:.25em;background:linear-gradient(180deg,#e9fbff 0%,#8fe3ff 40%,#2f9fe0 52%,#bff1ff 53%,#1b5fa8 100%);
  -webkit-background-clip:text;background-clip:text;-webkit-text-stroke:.018em #001a33;
  filter:drop-shadow(0 .03em 0 #001a33) drop-shadow(0 0 .14em rgba(80,190,255,.7))}
.ss27i .ghost{visibility:hidden}
.ss27i .top{clip-path:inset(0 0 50% 0);-webkit-clip-path:inset(0 0 50% 0)}
.ss27i .bot{clip-path:inset(50% 0 0 0);-webkit-clip-path:inset(50% 0 0 0)}
.ss27i .line{position:absolute;left:0;width:100%;top:50%;height:.05em;margin-top:-.025em;transform-origin:0 50%;transform:scaleX(0);
  background:linear-gradient(90deg,rgba(255,255,255,0),#fff 12%,#fff6c8 50%,#ffd36b 85%,rgba(255,200,80,0));
  box-shadow:0 0 .12em #fff,0 0 .35em #ffcc55,0 0 .8em #ff8a1f;border-radius:1em}
.ss27i .blade{position:absolute;top:50%;left:0;width:.0001px;height:0}
.ss27i .blade svg{position:absolute;width:4.2em;height:auto;left:-4em;top:-.23em;filter:drop-shadow(0 0 .08em rgba(190,235,255,1)) drop-shadow(0 0 .25em rgba(120,200,255,.8))}
.ss27i .spark{position:absolute;width:.06em;height:.06em;border-radius:50%;background:#fff3b0;box-shadow:0 0 .08em #fff,0 0 .2em #ffb030;top:50%;left:0}
.ss27i .flash{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 50%,rgba(255,255,255,.95),rgba(255,220,150,.4) 35%,rgba(255,255,255,0) 70%);opacity:0;pointer-events:none}
.ss27i .sub{position:absolute;left:0;right:0;bottom:16vh;text-align:center;font:700 clamp(12px,2.4vmin,22px) system-ui,sans-serif;
  letter-spacing:.5em;color:#c8d6f0;opacity:0;text-shadow:0 0 10px rgba(100,170,255,.6)}
.ss27i .skip{position:absolute;right:2vmin;bottom:2vmin;font:600 clamp(10px,1.7vmin,15px) system-ui,sans-serif;letter-spacing:.15em;color:#7f8db0;opacity:.7}
`;

const SWORD_SVG_T = `<svg viewBox="0 0 360 40" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="ss27b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#cfe2f2"/>
<stop offset=".5" stop-color="#7f97ad"/><stop offset="1" stop-color="#dfeaf5"/></linearGradient>
<linearGradient id="ss27g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe38a"/><stop offset=".5" stop-color="#d18f16"/><stop offset="1" stop-color="#7a4700"/></linearGradient></defs>
<rect x="0" y="16" width="62" height="8" rx="3" fill="#4a2a12"/><g stroke="#2a160a" stroke-width="2">
<line x1="12" y1="16" x2="8" y2="24"/><line x1="24" y1="16" x2="20" y2="24"/><line x1="36" y1="16" x2="32" y2="24"/><line x1="48" y1="16" x2="44" y2="24"/></g>
<circle cx="-2" cy="20" r="7" fill="url(#ss27g)"/><rect x="60" y="2" width="12" height="36" rx="4" fill="url(#ss27g)"/>
<circle cx="66" cy="20" r="4" fill="#ff3b3b"/>
<path d="M72 13 L330 14 L360 20 L330 26 L72 27 Z" fill="url(#ss27b)" stroke="#5d7286" stroke-width="1"/>
<path d="M78 19 L320 19.4 L320 20.6 L78 21 Z" fill="#8aa3b9" opacity=".7"/></svg>`;

export function playIntro({ audio = null, skipTap = false, timeScale = 1 } = {}) {
  return new Promise(resolve => {
    let root = null, style = null, finished = false, phase = 'tap', anims = [], timers = [];
    const ts = Math.max(0.1, +timeScale || 1);
    const safe = f => { try { return f(); } catch (e) { return undefined; } };
    const later = (ms, f) => timers.push(setTimeout(() => safe(f), ms * ts));
    const animate = (el, kf, o) => {
      const a = safe(() => el.animate(kf, Object.assign({ fill: 'both' }, o, { duration: (o.duration || 0) * ts, delay: (o.delay || 0) * ts })));
      if (a) anims.push(a);
      else safe(() => Object.assign(el.style, kf[kf.length - 1]));       // no Web Animations: jump to the end state
      return a;
    };
    function finish() {
      if (finished) return; finished = true;
      for (const t of timers) clearTimeout(t);
      safe(() => removeEventListener('keydown', onKey, true));
      safe(() => { root && root.remove(); style && style.remove(); });
      resolve();
    }
    function fadeOut(ms) {
      if (phase === 'out') return; phase = 'out';
      for (const t of timers) clearTimeout(t); timers = [];
      const a = safe(() => root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' }));
      setTimeout(finish, (a ? ms : 0) + 30);
    }
    function onTap(e) {
      safe(() => e && e.preventDefault && e.preventDefault());
      if (phase === 'tap') start();
      else if (phase === 'show') { safe(() => audio && audio.stopSpeaking && audio.stopSpeaking()); fadeOut(220); }
    }
    function onKey(e) { if (['Enter', ' ', 'Escape', 'Spacebar'].includes(e.key)) { e.stopPropagation(); onTap(e); } }

    try {
      style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
      root = document.createElement('div'); root.className = 'ss27i';
      root.innerHTML = `<div class="rays"></div>
        <div class="tap"><div class="sw">${SWORD_SVG_T.replace(/ss27([bg])/g, 'ss27t$1')}</div><div class="t">TAP TO START</div><div class="s">SWORDSLASH 27</div></div>
        <div class="stage"><div class="title">
          <div class="ghost"><span style="display:inline-block">SWORDSLASH</span><span style="display:inline-block;margin-left:.25em">27</span></div>
          <div class="half top"><span>SWORDSLASH</span><span class="n27">27</span></div>
          <div class="half bot"><span>SWORDSLASH</span><span class="n27">27</span></div>
          <div class="line"></div><div class="blade">${SWORD_SVG_T.replace(/ss27([bg])/g, 'ss27s$1')}</div>
        </div></div>
        <div class="flash"></div><div class="sub">GET READY, KNIGHT</div><div class="skip"></div>`;
      (document.body || document.documentElement).appendChild(root);
      root.addEventListener('pointerdown', onTap);
      root.addEventListener('touchstart', onTap, { passive: false });
      addEventListener('keydown', onKey, true);
    } catch (e) { finish(); return; }

    function start() {
      phase = 'show';
      safe(() => audio && audio.resume && audio.resume());
      const $ = s => root.querySelector(s);
      const tap = $('.tap'), stage = $('.stage'), title = $('.title'), top = $('.top'), bot = $('.bot');
      const line = $('.line'), blade = $('.blade'), flash = $('.flash'), sub = $('.sub'), rays = $('.rays');
      $('.skip').textContent = 'TAP TO SKIP';
      tap.style.display = 'none'; stage.style.display = 'flex';

      // 1. title slams in (0 - 550 ms)
      animate(title, [{ transform: 'scale(2.6)', opacity: 0, filter: 'blur(8px)' }, { transform: 'scale(.96)', opacity: 1, filter: 'blur(0)', offset: .75 },
        { transform: 'scale(1)', opacity: 1, filter: 'blur(0)' }], { duration: 550, easing: 'cubic-bezier(.2,.8,.2,1)' });
      animate(rays, [{ opacity: 0, transform: 'rotate(0deg)' }, { opacity: 1, transform: 'rotate(25deg)' }], { duration: 3600, easing: 'ease-out' });
      later(380, () => audio && audio.boom && audio.boom());

      // 2. sword flies across (750 - 1050 ms) with the spark line growing behind it
      const W = () => title.offsetWidth || 800;          // layout width (ignores the scale-in transform)
      const swipe = 320, t0 = 750;
      // sword: enters at the left edge of the title, crosses it in `swipe` ms, leaves on the right
      animate(blade, [{ transform: `translateX(${-0.12 * W()}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1, offset: .1 },
        { transform: `translateX(${W() * 1.08}px)`, opacity: 1, offset: .9 }, { transform: `translateX(${W() * 1.2}px)`, opacity: 0 }],
        { duration: swipe / 0.8, delay: t0, easing: 'linear' });
      // spark line grows right behind the blade tip, glows, then fades
      const lineDur = 1200, k = (swipe / 0.8) / lineDur;
      animate(line, [{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(0)', opacity: 1, offset: 0.1 * k },
        { transform: 'scaleX(1)', opacity: 1, offset: 0.9 * k }, { transform: 'scaleX(1)', opacity: 1, offset: .55 }, { transform: 'scaleX(1)', opacity: 0 }],
        { duration: lineDur, delay: t0, easing: 'linear' });
      later(t0 - 60, () => audio && audio.slice && audio.slice());

      // 3. cut! halves split apart (1080 ms+), flash, shake, sparks fly off the cut
      const tc = t0 + swipe + 30;
      animate(top, [{ transform: 'translate(0,0) rotate(0)' }, { transform: 'translate(-.12em,-.16em) rotate(-2.2deg)', offset: .35 },
        { transform: 'translate(-.08em,-.12em) rotate(-1.6deg)' }], { duration: 1300, delay: tc, easing: 'cubic-bezier(.15,.9,.3,1)' });
      animate(bot, [{ transform: 'translate(0,0) rotate(0)' }, { transform: 'translate(.12em,.16em) rotate(1.8deg)', offset: .35 },
        { transform: 'translate(.08em,.12em) rotate(1.3deg)' }], { duration: 1300, delay: tc, easing: 'cubic-bezier(.15,.9,.3,1)' });
      animate(flash, [{ opacity: 0 }, { opacity: .85, offset: .1 }, { opacity: 0 }], { duration: 650, delay: tc - 20 });
      animate(stage, [{ transform: 'translate(0,0)' }, { transform: 'translate(-9px,5px)' }, { transform: 'translate(8px,-6px)' },
        { transform: 'translate(-5px,3px)' }, { transform: 'translate(2px,-1px)' }, { transform: 'translate(0,0)' }], { duration: 380, delay: tc });
      const nS = 26;
      for (let i = 0; i < nS; i++) {
        const s = document.createElement('div'); s.className = 'spark'; title.appendChild(s);
        const x0 = (i / nS) * 100, dir = Math.random() < 0.5 ? -1 : 1;
        const dx = (Math.random() * 0.6 + 0.1) * (Math.random() < .3 ? -1 : 1), dy = dir * (Math.random() * 0.5 + 0.15);
        s.style.left = x0 + '%';
        const sc = 0.6 + Math.random() * 1.4;
        animate(s, [{ transform: `translate(0,0) scale(${sc})`, opacity: 0 }, { transform: `translate(0,0) scale(${sc})`, opacity: 1, offset: .05 },
          { transform: `translate(${dx}em,${dy + 0.25}em) scale(0)`, opacity: 0 }],
          { duration: 600 + Math.random() * 500, delay: t0 + (i / nS) * swipe, easing: 'cubic-bezier(.1,.7,.4,1)' });
      }
      // 4. announcer + subtitle
      later(tc + 120, () => audio && audio.speak && audio.speak('SwordSlash Twenty-Seven!', 'announcer'));
      animate(sub, [{ opacity: 0, letterSpacing: '1.2em' }, { opacity: 1, letterSpacing: '.5em' }], { duration: 700, delay: tc + 350, easing: 'ease-out' });
      // 5. glow pulse then fade out
      animate(title, [{ filter: 'brightness(1)' }, { filter: 'brightness(1.5)' }, { filter: 'brightness(1)' }], { duration: 500, delay: tc + 900, fill: 'none' });
      later(3350, () => fadeOut(450 * ts));
      timers.push(setTimeout(() => { if (!finished) fadeOut(0); }, 9000 * ts));   // absolute safety net
    }
    if (skipTap) start();
  });
}
