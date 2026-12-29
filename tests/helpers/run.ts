// run 테스트 파일들(tests/run*.test.ts)이 같이 쓰는 것.
import { mkdtemp, readFile, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference, puppetAt, PuppetOptions, PuppetRefOptions, SEEN } from './puppet.js';
import { writePng } from '../../src/io/image.js';
import { cmdRun, RunOptions } from '../../src/cli/run.js';
import { LOOKS_OK, eyeNames, lookNames, seeScale, Looks } from './looks.js';
import type { RunReport } from '../../src/cli/report.js';

export const exists = async (p: string): Promise<boolean> => { try { await access(p); return true; } catch { return false; } };

/** 표준 출력으로 나온 한 줄 JSON에서 테스트가 보는 것. */
export type Stdout = { status?: string; reason?: string; message?: string; anatomy?: Array<{ part: string; id: number; code?: string; why: string }>; attach?: Array<{ part: string; code: string; guess: string | null; options: string[] }> };

/**
 * 가짜 시트와 가짜 기준 그림을 만들어 run을 돌린다.
 * 기준 그림은 시트 옆에 <이름>_ref.png로 두어 run이 알아서 찾게 한다. ref에 null을 주면 기준 그림 없이 돌린다.
 */
export async function run(opts: PuppetOptions, extra: Partial<RunOptions> = {}, name = 'puppet', ref: PuppetRefOptions | null = {}, into?: string, looks: Looks | false = LOOKS_OK): Promise<{ code: number; dir: string; sheet: string; refPath: string | null; answers?: string; report: RunReport | null; out: Stdout }> {
  const base = await mkdtemp(join(tmpdir(), 'madirig-'));
  const sheet = join(base, `${name}_parts.png`);
  const sized = opts.shrinkTo ? puppetAt(opts, opts.shrinkTo, ref ?? {}) : null;
  await writePng(sheet, sized?.sheet ?? drawPuppetSheet(opts));
  const refPath = ref ? join(base, `${name}_ref.png`) : null;
  if (ref && refPath) await writePng(refPath, sized?.ref ?? drawPuppetReference(opts, ref));
  // 눈으로 본 답(tests/helpers/looks.ts)을 답 파일에 합친다. 테스트가 직접 적은 답이 먼저다. 묻는 길 자체는 looks에 false를 줘서 따로 시험한다.
  if (looks) {
    const given = extra.answers ? JSON.parse(await readFile(extra.answers, 'utf8')) as { checks?: Record<string, string> } : {};
    const file = extra.answers ?? join(base, 'answers.json');
    await writeFile(file, JSON.stringify({ ...given, checks: { ...(await lookNames(looks, sheet, refPath)), ...(await eyeNames(given.checks ?? {}, sheet, refPath)) } }));
    extra = { ...extra, answers: file };
  }
  // into를 주면 앞선 실행의 결과 폴더에 다시 쓴다 (옛 결과가 남지 않는지 보려고).
  // --human-hand를 주는 시험은 사용자 확인 기록도 같이 준 것으로 친다 (기록 게이트 자체는 setup 시험에서 본다).
  if (extra.humanHands && !extra.humanConfirm) extra = { ...extra, humanConfirm: { by: 'user', at: '2026-12-27T11:00:00+09:00', input_sha256: createHash('sha256').update(await readFile(sheet)).digest('hex'), hands: extra.humanHands } };
  const dir = into ?? join(base, 'out');
  // 표준 출력의 JSON은 테스트 출력에 섞이지 않게 잠시 막고 따로 모은다.
  const write = process.stdout.write.bind(process.stdout), err = process.stderr.write.bind(process.stderr);
  let buf = '';
  process.stdout.write = ((s: string) => { buf += s; return true; }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  let code: number;
  // 손 인식 모델은 따로 시험한다 (tests/vision.test.ts). 여기서는 꺼서 빨리 돈다.
  try {
    const once = (): Promise<number> => cmdRun({ input: sheet, out: dir, noAsk: true, noPreview: true, noVision: true, maxRefine: 40, body: 'teen', handKind: 'bare', madeBy: '말랑', ...extra });
    code = await once();
    if (looks && code === 5 && await seeScale(dir, extra.answers!, looks)) code = await once();
  }
  finally { process.stdout.write = write; process.stderr.write = err; }
  const report = await exists(join(dir, 'report.json')) ? JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')) as RunReport : null;
  let out: Stdout = {};
  try { out = JSON.parse(buf.trim().split('\n').pop() ?? '{}') as Stdout; } catch { /* JSON이 아니면 비워 둔다 */ }
  return { code, dir, sheet, refPath, answers: extra.answers, report, out };
}

/** 눈 확인 질문에 모두 답한 답 파일을 같이 주고 run을 돌린다. more로 답을 더한다. */
export async function runSeen(opts: PuppetOptions, extra: Partial<RunOptions> = {}, ref: PuppetRefOptions | null = {}, into?: string, more: Record<string, string> = {}, looks: Looks = LOOKS_OK): ReturnType<typeof run> {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json');
  // 이름 없는 소품(막대는 11번, 모자가 있으면 모자가 9번이고 막대가 12번)은 이름까지 답해야 합격이다 (가5).
  await writeFile(answers, JSON.stringify({ ...(opts.prop ? { parts: opts.hat ? { '9': 'hat', '12': 'stick' } : { '11': 'stick' } } : {}), checks: { ...SEEN, ...(opts.prop ? { place_stick: 'ok' } : {}), ...more } }));
  return run(opts, { answers, ...extra }, 'puppet', ref, into, looks);
}

export const near = (v: number, want: number, tol = 0.05): boolean => Math.abs(v / want - 1) <= tol;

export type Stopped = { status: string; next: string[]; parts: Array<{ id: number; name: string; role: string }>; anatomy: { verdict: string; hands_swapped: boolean; items: Array<{ check: string; part: string; id: number; verdict: string; code?: string; why: string }> }; fix_guide: { file: string; items: Array<{ part: string; code: string }> } | null };

export const stopped = (r: { report: RunReport | null }): Stopped => r.report as unknown as Stopped;
