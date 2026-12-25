// 보고서 마크다운을 HTML로 바꾼다. madirig가 쓰는 꼴만 안다: 제목, 문단, 목록, 표, 그림, 굵게, `코드`, ``` 글상자.
export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface MarkdownHooks {
  /** 그림 한 장을 넣을 HTML. */
  picture: (path: string, alt: string) => string;
  /** `코드`로 적힌 경로가 이 페이지 안에 있으면 그 자리의 이름. */
  anchor?: (path: string) => string | undefined;
}

export function markdownHtml(md: string, h: MarkdownHooks): string {
  const inline = (s: string): string => s.split(/(`[^`]*`)/).map(t => {
    if (!/^`[^`]*`$/.test(t)) return escapeHtml(t).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    const code = t.slice(1, -1), to = h.anchor?.(code);
    return to ? `<a href="#${escapeHtml(to)}"><code>${escapeHtml(code)}</code></a>` : `<code>${escapeHtml(code)}</code>`;
  }).join('');
  const lines = md.split('\n'), out: string[] = [];
  const cells = (l: string): string[] => l.replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const head = /^(#{1,6}) (.*)$/.exec(l), pic = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(l);
    if (head) out.push(`<h${head[1].length}>${inline(head[2])}</h${head[1].length}>`);
    else if (pic) out.push(h.picture(pic[2], pic[1]));
    else if (l.startsWith('```')) { const v: string[] = []; while (++i < lines.length && !lines[i].startsWith('```')) v.push(lines[i]); out.push(`<pre>${escapeHtml(v.join('\n'))}</pre>`); }
    else if (l.startsWith('|') && /^\|[-:| ]+\|$/.test(lines[i + 1] ?? '')) {
      const v = [`<thead><tr>${cells(l).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`]; i++;
      while ((lines[i + 1] ?? '').startsWith('|')) v.push(`<tr>${cells(lines[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`);
      out.push(`<div class="table"><table>${v.join('')}</tbody></table></div>`);
    } else if (/^(- |\d+\. )/.test(l)) {
      const mark = /^(- |\d+\. )/, tag = l.startsWith('- ') ? 'ul' : 'ol', v = [l];
      while (mark.test(lines[i + 1] ?? '')) v.push(lines[++i]);
      out.push(`<${tag}>${v.map(x => `<li>${inline(x.replace(mark, ''))}</li>`).join('')}</${tag}>`);
    } else out.push(`<p>${inline(l)}</p>`);
  }
  return out.join('\n');
}
