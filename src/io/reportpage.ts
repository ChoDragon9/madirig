// 한 캐릭터의 결과를 그림까지 안에 담은 HTML 한 장으로 만든다. 서버도 다른 파일도 없이 열린다. 파일 입출력 없음.
import { escapeHtml as esc, markdownHtml } from './markdown.js';

export interface PagePicture { /** 결과 폴더 기준 경로. */ path: string; alt: string; /** data: 주소. */ data: string; /** 움직이는 그림의 첫 장면만 넣었다. */ still?: boolean }
export interface PageQuestion { id: string; ask: string; show: string; options: string[] }
export interface PageInput {
  title: string; status: string; tone: 'pass' | 'review' | 'fail'; verdict: string;
  /** 맨 위에 나란히 놓을 그림 (조립한 모습, 기준 그림, 고른 안의 움직이는 미리보기). */
  top: PagePicture[];
  /** 보고 답할 질문. */
  questions: PageQuestion[];
  markdown: string;
  /** 보고서가 가리키는 그림 전부. 글 안에서 부르지 않은 것은 뒤에 모아 보여 준다. */
  pictures: PagePicture[];
  /** 묶음에 넣지 않은 것과 그 까닭. */
  left: string[];
  version: string;
}

const figure = (p: PagePicture, id?: string): string => `<figure${id ? ` id="${id}"` : ''}><button class="pic" type="button" aria-label="${esc(p.alt)} 크게 보기"><img src="${p.data}" alt="${esc(p.alt)}"></button><figcaption>${esc(p.alt)}${p.still ? ' <span>(움직이는 그림의 첫 장면)</span>' : ''}</figcaption></figure>`;

export function reportPage(o: PageInput): string {
  const id = new Map(o.pictures.map((p, i) => [p.path, `pic-${i + 1}`])), by = new Map(o.pictures.map(p => [p.path, p])), shown = new Set<string>();
  const put = (p: PagePicture): string => { const first = !shown.has(p.path); shown.add(p.path); return first ? figure(p, id.get(p.path)) : ''; };
  const body = markdownHtml(o.markdown.replace(/^# .*\n/, ''), {
    picture: (path, alt) => { const p = by.get(path); return p ? put({ ...p, alt }) : `<p class="warn">그림이 없어요: ${esc(path)}</p>`; },
    anchor: path => id.get(path),
  });
  const rest = o.pictures.filter(p => !shown.has(p.path)).map(put).join('\n');
  const asks = o.questions.map(q => `<li><p>${esc(q.ask)}</p><p class="soft">질문 이름 <code>${esc(q.id)}</code>, 답: ${q.options.map(x => `<code>${esc(x)}</code>`).join(' ')}${id.has(q.show) ? `, <a href="#${id.get(q.show)}">볼 그림</a>` : ''}</p></li>`).join('');
  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)} 리깅 결과</title>
<style>
:root{color-scheme:light dark;--bg:#f4f5f8;--panel:#fff;--ink:#1d2030;--soft:#5b6075;--line:#d9dce6;--on:#3457d5;--pass:#2c6e46;--review:#8a5f12;--fail:#a02e2e}
@media (prefers-color-scheme:dark){:root{--bg:#14161f;--panel:#1d202c;--ink:#eceef6;--soft:#a2a7bb;--line:#333849;--on:#8ea6ff;--pass:#7fd3a0;--review:#eabf6a;--fail:#ff9a9a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 system-ui,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;overflow-wrap:anywhere}
main{max-width:1080px;margin:0 auto;padding:16px}h1{font-size:22px;margin:8px 0}h2{font-size:18px;margin:32px 0 8px;padding-top:16px;border-top:1px solid var(--line)}h3{font-size:16px;margin:20px 0 6px}
.state{font-weight:700}.pass{color:var(--pass)}.review{color:var(--review)}.fail,.warn{color:var(--fail)}.soft,figcaption span{color:var(--soft)}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}.row figure{flex:1 1 260px;max-width:420px}
figure{margin:12px 0}figcaption{font-size:13px;color:var(--soft);margin-top:4px}.pic{display:block;max-width:100%;padding:0;border:1px solid var(--line);border-radius:8px;background:#3c4054;overflow:auto;cursor:zoom-in}
.pic img{display:block;max-width:100%;height:auto}.pic.big{cursor:zoom-out}.pic.big img{max-width:none;width:200%}.pic:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.table{overflow-x:auto;border:1px solid var(--line);border-radius:8px;background:var(--panel)}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;vertical-align:top;padding:6px 10px;border-top:1px solid var(--line);min-width:64px}thead th{border-top:0}
code{font-size:.92em}a{color:var(--on)}pre{overflow-x:auto;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px}
</style></head><body><main>
<h1>${esc(o.title)}</h1>
<p><span class="state ${o.tone}">${esc(o.status)}</span></p>
<p>${esc(o.verdict)}</p>
<div class="row">${o.top.map(p => figure(p)).join('')}</div>
${o.questions.length ? `<h2>보고 답할 것 ${o.questions.length}건</h2><ol>${asks}</ol>` : ''}
${rest ? `<h2>그림</h2>${rest}` : ''}
<h2>보고서</h2>
${body}
<h2>이 묶음에 없는 것</h2>
<ul>${o.left.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<p class="soft">madirig ${esc(o.version)}</p>
</main><script>for(const b of document.querySelectorAll('.pic'))b.onclick=()=>b.classList.toggle('big')</script></body></html>
`;
}
