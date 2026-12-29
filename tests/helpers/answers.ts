// 답 파일 테스트들(tests/answers*.test.ts)이 같이 쓰는 것.
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdRun } from '../../src/cli/run.js';
import type { Answers, Question, RunReport } from '../../src/cli/report.js';
import { loadInput } from '../../src/io/input.js';
import { rasterHash, readRaster } from '../../src/io/image.js';
import { newRaster, Raster, RGBA } from '../../src/core/raster.js';
import { quiet } from './rigged.js';
import { runSeen } from './run.js';

export const json = async <T>(f: string): Promise<T> => JSON.parse(await readFile(f, 'utf8')) as T;

export const questions = async (dir: string): Promise<Question[]> => (await json<{ questions: Question[] }>(join(dir, 'questions.json'))).questions;

/** 눈 확인까지 답해 합격한 인형. 결과 폴더는 고치지 않는다: 이 파일의 테스트가 함께 쓴다. */
let once: ReturnType<typeof runSeen> | undefined;

export const seen = (): ReturnType<typeof runSeen> => (once ??= runSeen({}));

export interface Again { code: number; dir: string; qs: Question[]; open: string[]; report: RunReport }

/** 같은 입력에 답 파일의 내용만 바꿔 다시 돌린다. */
export async function again(input: string, ref: string, a: Answers, out?: string): Promise<Again> {
  const at = await mkdtemp(join(tmpdir(), 'madirig-ans-')), answers = join(at, 'answers.json'), dir = out ?? join(at, 'out');
  await writeFile(answers, JSON.stringify(a));
  const code = await quiet(() => cmdRun({ input, ref, out: dir, answers, noAsk: true, noPreview: true, noVision: true, maxRefine: 10, body: 'teen', handKind: 'bare' }));
  const qs = await questions(dir);
  return { code, dir, qs, open: qs.filter(q => !q.answered || q.answer === 'unsure').map(q => q.id), report: await json<RunReport>(join(dir, 'report.json')) };
}

/** 남은 질문에 모두 ok라고 답하며 끝까지 돌린다 (사전 검수에서 한 번, 리그를 본 뒤 한 번 묻는다). */
export async function answerAll(input: string, ref: string, a: Answers, out?: string): Promise<{ last: Again; answers: Answers; asked: Question[] }> {
  let cur = a, last = await again(input, ref, cur, out); const asked: Question[] = [];
  for (let i = 0; i < 4 && last.open.length; i++) {
    asked.push(...last.qs.filter(q => last.open.includes(q.id)));
    cur = { ...cur, checks: { ...cur.checks, ...Object.fromEntries(last.open.map(id => [id, 'ok'])) } };
    last = await again(input, ref, cur, out);
  }
  return { last, answers: cur, asked };
}

export const INK: RGBA = [60, 40, 30, 255], GREEN: RGBA = [0, 255, 0, 255];

/** 단색(또는 체크무늬) 배경에 네모 하나. gap은 왼쪽 끝까지의 빈칸. 배경에 t를 주면 투명한 그림. */
export function pic(gap: number, bg: 'green' | 'checker' | 'clear' = 'green'): Raster {
  const r = newRaster(120, 120, bg === 'clear' ? [0, 0, 0, 0] : GREEN);
  if (bg === 'checker') for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) r.data.set(((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255, 255] : [170, 170, 170, 255], (y * 120 + x) * 4);
  for (let y = 40; y < 80; y++) for (let x = gap; x < gap + 40; x++) r.data.set(INK, (y * 120 + x) * 4);
  return r;
}

export const got = async (dir: string): Promise<Record<string, unknown>> => Object.fromEntries((await loadInput(dir)).split.parts.map((p, i) => [['hand_L', 'hand_R', 'head'][i], p.received ?? null]));

/** 도구가 적은 parts 폴더를 새 결과 폴더에 옮긴다. 그 폴더를 입력으로도 쓰고 그 자리에 다시 적는다. */
export async function reused(): Promise<{ parts: string; out: string }> {
  const out = await mkdtemp(join(tmpdir(), 'madirig-reuse-')), parts = join(out, 'parts'); await cp(join((await seen()).dir, 'parts'), parts, { recursive: true });
  return { parts, out };
}

export const hashIn = async (parts: string, n: string): Promise<string> => rasterHash(await readRaster(join(parts, `${n}.png`)));

/** 리깅하지 않고 멈추는 길까지 보는 실행: 보고서가 없어도 된다. */
export async function raw(input: string, ref: string, a: Answers, out: string, humanHands?: Record<string, 'right' | 'left'>): Promise<{ code: number; template: Answers }> {
  const answers = join(await mkdtemp(join(tmpdir(), 'madirig-ans-')), 'answers.json'); await writeFile(answers, JSON.stringify(a));
  // --human-hand를 주는 시험은 사용자 확인 기록도 같이 준 것으로 친다 (기록 게이트 자체는 setup 시험에서 본다).
  const humanConfirm = humanHands ? { by: 'user' as const, at: '2026-12-27T11:00:00+09:00', input_sha256: createHash('sha256').update(await readFile((await loadInput(input)).hashPath)).digest('hex'), hands: humanHands } : undefined;
  const code = await quiet(() => cmdRun({ input, ref, out, answers, humanHands, humanConfirm, noAsk: true, noPreview: true, noVision: true, maxRefine: 10, body: 'teen', handKind: 'bare' }));
  return { code, template: await json<Answers>(join(out, 'answers.template.json')) };
}
