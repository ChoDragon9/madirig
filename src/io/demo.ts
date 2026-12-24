// 더블클릭으로 여는 확인용 페이지 한 장. 재생기, 캐릭터 자료, 그림을 모두 안에 담아 서버 없이 열린다.
import { CharacterData } from '../player/actor.js';

/** <script> 안에 넣어도 태그가 닫히지 않게 한다. */
const inScript = (s: string): string => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function demoPage(o: { title: string; player: string; data: CharacterData; image: string }): string {
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)} 동작 확인</title>
<style>
:root{color-scheme:light dark;--bg:#f4f5f8;--panel:#fff;--ink:#1d2030;--soft:#5b6075;--line:#d9dce6;--on:#3457d5;--sky:#e6eaf4;--ground:#c3c9da}
@media (prefers-color-scheme:dark){:root{--bg:#14161f;--panel:#1d202c;--ink:#eceef6;--soft:#a2a7bb;--line:#333849;--on:#8ea6ff;--sky:#232735;--ground:#3a4056}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
main{max-width:960px;margin:0 auto;padding:16px}h1{font-size:18px;margin:0 0 12px}
#view{position:relative;height:min(62vh,560px);border:1px solid var(--line);border-radius:12px;overflow:hidden;background:linear-gradient(var(--sky) 0 84%,var(--ground) 84%)}
canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
#info{position:absolute;left:12px;top:10px;font-size:13px;color:var(--soft);font-variant-numeric:tabular-nums}
#flash{position:absolute;right:12px;top:10px;font-weight:600;color:var(--on);opacity:0;transition:opacity .4s}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;align-items:center}
button{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer;min-height:40px}
button[aria-pressed=true]{border-color:var(--on);color:var(--on);font-weight:600}button:focus-visible,input:focus-visible{outline:2px solid var(--on);outline-offset:2px}
label{color:var(--soft);display:flex;gap:8px;align-items:center}
</style></head><body><main>
<h1>${esc(o.title)}</h1>
<div id="view"><canvas id="c"></canvas><div id="info"></div><div id="flash"></div></div>
<div class="row" id="clips"></div>
<div class="row"><button id="flip" aria-pressed="false">왼쪽 보기</button><button id="mesh" aria-pressed="false">삼각형 보기</button><button id="mode">2D 캔버스로 그리기</button>
<label>빠르기 <input id="speed" type="range" min="0.1" max="2" step="0.1" value="1"></label><label>여럿 <input id="many" type="range" min="1" max="30" step="1" value="1"></label></div>
</main>
<script>
${inScript(o.player)}
</script>
<script>
(async () => {
  const data = ${inScript(JSON.stringify(o.data))};
  const image = "${o.image}";
  const $ = id => document.getElementById(id), view = $('view');
  const hero = await Madirig.fromData(data, image);
  let stage, mesh = false, fps = 60, note = '';
  const names = Object.keys(data.clips);
  let now = names.includes('idle') ? 'idle' : names[0];
  const report = window.madirigDemo = { renderer: '', frames: 0, ms: 0, error: '' };
  function build(renderer) {
    const old = $('c'), fresh = old.cloneNode(); old.replaceWith(fresh);
    if (stage) stage.dispose();
    stage = Madirig.createStage(fresh, { renderer }); report.renderer = stage.renderer; crowd(); loop();
    $('mode').textContent = stage.renderer === 'webgl' ? '2D 캔버스로 그리기' : 'WebGL로 그리기';
  }
  function crowd() {
    const n = +$('many').value; while (stage.actors.length > n) stage.remove(stage.actors[stage.actors.length - 1]);
    while (stage.actors.length < n) { const a = stage.add(hero); a.onEvent = (e, clip, who) => { if (who === stage.actors[0]) flash(e); }; a.play(now); a.update(Math.random()); }
  }
  let timer = 0; function flash(text) { $('flash').textContent = text; $('flash').style.opacity = 1; clearTimeout(timer); timer = setTimeout(() => $('flash').style.opacity = 0, 250); }
  function start(name) {
    now = name; for (const b of $('clips').children) b.setAttribute('aria-pressed', b.dataset.k === name);
    const c = data.clips[name], back = c.loop || c.hold ? {} : { then: 'idle' };
    for (const a of stage.actors) a.play(name, { ...(c.loop ? {} : { from: 0 }), ...(names.includes('idle') ? back : {}) });
  }
  function loop() {
    stage.start(() => {
      const t0 = performance.now(), w = stage.width, h = stage.height, n = stage.actors.length, size = Math.min(h * 0.66, w * 0.6) * (n > 1 ? 0.55 : 1);
      stage.actors.forEach((a, i) => { a.height = size; a.flip = $('flip').getAttribute('aria-pressed') === 'true'; const row = i % 3; a.x = n > 1 ? w * (0.08 + 0.84 * ((i * 0.381966) % 1)) : w * 0.45; a.y = h * (0.9 + (n > 1 ? row * 0.03 : 0)); });
      requestAnimationFrame(() => { report.ms = report.ms * 0.95 + (performance.now() - t0) * 0.05; });
      report.frames++;
    });
  }
  const speed = () => { for (const a of stage.actors) a.timeScale = +$('speed').value; };
  for (const k of names) { const b = document.createElement('button'); b.textContent = data.clips[k].title || k; b.dataset.k = k; b.onclick = () => { start(k); speed(); }; $('clips').append(b); }
  $('flip').onclick = e => e.target.setAttribute('aria-pressed', e.target.getAttribute('aria-pressed') !== 'true');
  $('mesh').onclick = e => { mesh = !mesh; e.target.setAttribute('aria-pressed', mesh); };
  $('mode').onclick = () => { build(stage.renderer === 'webgl' ? 'canvas' : 'auto'); start(now); speed(); };
  $('speed').oninput = speed; $('many').oninput = () => { crowd(); speed(); };
  // 삼각형은 재생기가 낸 정점 배열로 따로 그린다. 게임이 자기 그리기 방식으로 쓰는 법의 예이기도 하다.
  const over = document.createElement('canvas'); view.insertBefore(over, $('info')); const g = over.getContext('2d');
  let last = performance.now();
  (function tick(t) {
    fps = fps * 0.95 + 1000 / Math.max(1, t - last) * 0.05; last = t; requestAnimationFrame(tick);
    const a = stage && stage.actors[0]; if (!a) return;
    $('info').textContent = (stage.renderer === 'webgl' ? 'WebGL' : '2D 캔버스') + ' · ' + (data.clips[a.clip]?.title || a.clip) + ' ' + Math.floor(a.frame) + ' · 초당 ' + Math.round(fps) + '장';
    over.width = view.clientWidth; over.height = view.clientHeight; if (!mesh) return;
    g.strokeStyle = '#ff5c8a'; g.lineWidth = 0.6; g.beginPath(); const p = a.positions, k = a.indices;
    for (let i = 0; i < k.length; i += 3) { g.moveTo(p[k[i] * 2], p[k[i] * 2 + 1]); for (const j of [1, 2, 0]) g.lineTo(p[k[i + j] * 2], p[k[i + j] * 2 + 1]); } g.stroke();
  })(last);
  build('auto'); start(now);
})().catch(e => { document.getElementById('info').textContent = e.message; (window.madirigDemo = window.madirigDemo || {}).error = e.message; });
</script></body></html>
`;
}
