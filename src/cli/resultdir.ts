// run이 낸 결과 폴더를 읽는다. 보고서와 질문이 가리키는 파일이 모두 있는지도 여기서 본다 (묶음과 한눈에 보기가 같이 쓴다).
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { EXCUSABLE } from '../core/verdict.js';
import type { AnatomyReport, Question, RunReport } from './report.js';

/** 리깅까지 간 결과의 상태와, 리깅하지 않고 멈춘 결과의 상태. */
export type ResultStatus = RunReport['status'] | 'needs_input' | 'blocked';
/** report.json. 리깅하지 않고 멈춘 결과에는 candidates가 없다. */
export type ResultReport = Omit<Partial<RunReport>, 'status'> & { tool: 'madirig'; status: ResultStatus; name: string; verdict: string; headline?: string; input: { image: string; reference: string | null }; show: string[]; anatomy?: AnatomyReport };

export interface ResultDir { dir: string; report: ResultReport; markdown: string; questions: Question[] }

export const isFile = async (p: string): Promise<boolean> => { try { const s = await stat(p); return s.isFile() && s.size > 0; } catch { return false; } };
export const isDir = async (p: string): Promise<boolean> => { try { return (await stat(p)).isDirectory(); } catch { return false; } };
export const isPicture = (p: string): boolean => /\.(webp|png|jpe?g|gif)$/i.test(p);

/** 결과 폴더를 읽는다. run의 결과가 아니면 까닭을 말하고 멈춘다. */
export async function readResult(dir: string): Promise<ResultDir> {
  if (!await isDir(dir)) throw new Error(`결과 폴더가 없어요: ${dir}`);
  const file = join(dir, 'report.json');
  if (!await isFile(file)) throw new Error(`run의 결과 폴더가 아니에요 (report.json이 없어요): ${dir}`);
  let report: ResultReport;
  try { report = JSON.parse(await readFile(file, 'utf8')) as ResultReport; } catch (e) { throw new Error(`${file}을 읽지 못했어요 (${(e as Error).message}).`); }
  if (report?.tool !== 'madirig' || !Array.isArray(report.show) || !report.input) throw new Error(`run이 낸 report.json이 아니에요: ${file}`);
  const md = join(dir, 'REPORT.md'), qs = join(dir, 'questions.json');
  return {
    dir, report, markdown: await isFile(md) ? await readFile(md, 'utf8') : '',
    questions: await isFile(qs) ? (JSON.parse(await readFile(qs, 'utf8')) as { questions?: Question[] }).questions ?? [] : [],
  };
}

/** 마크다운이 그림으로 가리키는 경로. */
export const markdownPictures = (md: string): string[] => [...md.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(m => m[1]);

/**
 * 보고서, 질문, 안이 가리키는 파일 (결과 폴더 기준 경로). 겹치는 것은 한 번만.
 * 미리보기를 끄고 돌린 결과는 보고서가 그 그림을 가리키지 않으므로 여기에 나오지 않는다.
 */
export function pointedFiles(r: ResultDir): string[] {
  const v: string[] = ['REPORT.md', ...r.report.show, ...markdownPictures(r.markdown), ...r.questions.map(q => q.show)];
  for (const c of r.report.candidates ?? []) {
    v.push(...Object.values(c.files));
    for (const l of c.checks) if (l.look && l.show && !l.settledAt) v.push(`candidates/${c.id}/${l.show}`);
  }
  if (r.report.fix_guide) v.push(r.report.fix_guide.file, r.report.fix_guide.zip);
  return [...new Set(v.filter(Boolean))];
}

/** 결과 폴더 안의 경로. 밖을 가리키면 읽지 않는다 (고친 보고서가 다른 파일을 묶음에 끌어들이지 못하게). */
export function inside(dir: string, path: string): string {
  const full = resolve(dir, path), rel = relative(resolve(dir), full);
  if (isAbsolute(path) || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`보고서가 결과 폴더 밖의 파일을 가리켜요: ${path}`);
  return full;
}

/** 가리키는데 없는 파일 (비어 있는 파일도 없는 것으로 친다). */
export async function missingFiles(r: ResultDir): Promise<string[]> {
  const lost: string[] = [];
  for (const f of pointedFiles(r)) if (!await isFile(inside(r.dir, f))) lost.push(f);
  return lost;
}

/**
 * 견줄 기준 그림의 자리. run이 결과 폴더에 남긴 것(왼쪽 절반이 기준 그림, 오른쪽 절반이 찾은 자리)을 먼저 쓴다: 실제로 견준 그림이고, 폴더를 옮겨도 있다.
 * 그 전에 멈춘 결과면 넣었던 파일을 찾는다.
 */
export async function referenceOf(r: ResultDir): Promise<{ path: string; half: boolean } | null> {
  const own = join(r.dir, 'debug', 'reference.webp');
  if (await isFile(own)) return { path: own, half: true };
  const given = r.report.input.reference;
  return given && await isFile(resolve(given)) ? { path: resolve(given), half: false } : null;
}

/** 한 안에서 사람이 볼 것의 수: 오류(문제가 있다고 답한 것 포함), 답할 것, 재지 못한 것. */
export function countLines(checks: RunReport['candidates'][number]['checks']): { errors: number; open: number; unjudged: number } {
  const on = checks.filter(l => !l.pass && l.grade !== 'info');
  return {
    errors: on.filter(l => !l.unjudged && !(l.allowed && EXCUSABLE.includes(l.id)) && (l.look ? l.look.state === 'rejected' : l.grade === 'error')).length,
    open: on.filter(l => !l.unjudged && l.look?.state === 'open').length,
    unjudged: on.filter(l => l.unjudged).length,
  };
}
