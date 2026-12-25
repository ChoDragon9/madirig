// 이미 있는 rig.json을 다루는 명령: check, preview, export. 조립 코드에 기대지 않고 재생기만으로 읽는다.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Rig, RigPlayer } from '../player/rig.js';
import { rangeLine, jointKo } from '../solve/solve.js';
import { bendLines, drawnShare, measureBend, pivotLine } from '../solve/meshcheck.js';
import { restLine } from '../solve/restcheck.js';
import { integrityLines, normalizeWeights, structureFaults, dataFaults } from '../core/integrity.js';
import { CheckLine, Judged, LOOK_OPTIONS, Verdict, checkLine, judge, lookId, verdictRank } from '../core/verdict.js';
import { unitsPerScreenPx } from '../core/screen.js';
import { Raster } from '../core/raster.js';
import { readRaster, writeAnimatedWebp, writeWebp } from '../io/image.js';
import { renderPreview, posesSheet, RigSource } from '../render/preview.js';
import { out, log, EXIT } from './main.js';

export async function loadRig(path: string): Promise<Rig> {
  const rig = JSON.parse(await readFile(path, 'utf8')) as Rig;
  if (rig.format !== 'madirig-rig-1') throw new Error(`madirig 리그 파일이 아니에요 (format: ${String(rig.format)}).`);
  // 소수로 줄여 적어 생긴 오차만 바로잡는다. 크게 벗어난 웨이트는 그대로 둬서 검사에서 걸리게 한다.
  return normalizeWeights(rig);
}

/** 그리거나 내보내거나 동작을 입히려고 읽는다. 뼈나 숫자, 웨이트가 깨진 리그는 엉뚱한 그림이 나오기 전에 무엇이 틀렸는지 말하고 멈춘다. */
export async function openRig(path: string): Promise<Rig> {
  const rig = await loadRig(path), bad = integrityLines(rig).filter(l => !l.pass && !l.unjudged);
  if (bad.length) throw new Error(`리그 파일이 깨져 있어요. ${bad.map(l => `${l.id} ${l.label}: ${l.text}`).join(' / ')}. madirig check ${path}로 자세히 볼 수 있어요.`);
  return rig;
}

/** 손으로 고친 리그가 run이 낸 판정을 그대로 달고 지나가지 못하게 다시 잰다. 경고는 run이 이미 물었으므로 오류와 재지 못한 것만 돌려준다. */
export function rigFaults(rig: Rig, images: Map<string, Raster>): CheckLine[] {
  const j = judge(checkRig(rig, images, new Set(rig.parts.filter(p => images.has(p.name)).map(p => p.image))), {}, CHECK_NEEDS);
  return [...j.errors, ...j.unjudged];
}

/** 리그와 그 파츠 그림을 함께 읽는다. */
export async function loadSource(path: string): Promise<RigSource> {
  const rig = await openRig(path);
  const pieces = new Map<string, { image: Raster }>();
  const cache = new Map<string, Raster>();
  for (const p of rig.parts) {
    const file = resolve(dirname(path), p.image);
    if (!cache.has(file)) cache.set(file, await readRaster(file));
    pieces.set(p.name, { image: cache.get(file)! });
  }
  return { rig, pieces };
}

/** check의 판정에 꼭 있어야 하는 검사 (기준표의 번호). */
const CHECK_NEEDS = ['마1', '마2', '라2', '라7', '라8', '다9', '다10'] as const;

/**
 * 리그 파일을 검사한다: 자료(마1, 마2, 라7, 라8), 메시(라2~라9), 검사한 각도(다9), 가만히 세운 그림(다10).
 * 이음매(다1~다7)는 파츠를 돌려 봐야 해서 run에서만 하고, run이 남긴 판정을 읽어 온다. images는 파츠 이름 → 그림.
 */
export function checkRig(rig: Rig, images?: Map<string, Raster>, files?: Set<string>): CheckLine[] {
  const lines = integrityLines(rig, files);
  // 뼈나 숫자가 깨져 있으면 움직여 볼 수 없다. 나머지는 재지 못했다고 적는다.
  if (structureFaults(rig.bones ?? []).length || dataFaults(rig).length) {
    for (const [id, label] of [['라2', '뒤집힌 삼각형'], ['다9', '검사한 각도와 쓰는 각도'], ['다10', '가만히 세운 그림']]) lines.push(checkLine({ id, label, grade: 'error', pass: false, unjudged: '리그 자료가 깨져 있어 재지 못했어요', text: '재지 못함' }));
    return lines;
  }
  const player = new RigPlayer(rig), px = unitsPerScreenPx(Math.max(1, -rig.bounds.y0)), meta = (rig.meta ?? {}) as { checked?: Record<string, [number, number]>; verdict?: Verdict };
  const bend = (name: string, kind: string, j: Parameters<typeof measureBend>[2], only?: number): void => {
    const part = rig.parts.find(p => p.name === j.childPart), range = rig.limits[j.bone];
    if (!part || !range) return;
    const m = measureBend(rig, player, j, range, drawnShare(part, images?.get(part.name)), px, images?.get(part.name));
    if (m) lines.push(...bendLines(kind, m, range, name, '').slice(0, only));
  };
  for (const j of rig.joints) if (j.kind === 'mesh') {
    bend(jointKo(j.name), j.name.split('_')[0], j);
    const part = rig.parts.find(p => p.name === j.childPart), pv = part && pivotLine(part, j, images?.get(part.name), jointKo(j.name), ''); if (pv) lines.push(pv);
  }
  const torso = rig.parts.find(p => p.name === 'torso');
  if (torso && player.index.has('chest')) { const xs = torso.vertices.filter((_, i) => i % 2 === 0), at = player.bonePoint('chest', player.restWorld); bend('허리', 'waist', { bone: 'chest', childPart: 'torso', x: at[0], y: at[1], width: Math.max(...xs) - Math.min(...xs) }, 1); }
  lines.push(rangeLine(rig, meta.checked), restLine(rig, p => images?.get(p.name)));
  return lines;
}

export async function cmdCheck(path: string | undefined, answersPath?: string): Promise<number> {
  if (!path) { out({ status: 'error', error: 'rig.json 경로를 주세요.' }); return EXIT.ERROR; }
  const rig = await loadRig(path), images = new Map<string, Raster>(), files = new Set<string>();
  for (const p of Array.isArray(rig.parts) ? rig.parts : []) { try { images.set(p.name, await readRaster(resolve(dirname(path), p.image))); files.add(p.image); } catch { /* 없는 그림은 마2에서 걸린다 */ } }
  const answers = answersPath ? (JSON.parse(await readFile(answersPath, 'utf8')) as { checks?: Record<string, string> }).checks ?? {} : {};
  const lines = checkRig(rig, images, files), j: Judged = judge(lines, answers, CHECK_NEEDS), made = (rig.meta as { verdict?: Verdict } | undefined)?.verdict;
  // 이음매와 눈 확인은 여기서 다시 재지 못한다. run이 낸 판정이 더 나쁘면 그것을 따르고, 판정이 적혀 있지 않으면 판정 못 함이다.
  const worst = [j.verdict, made ?? 'unjudged'].sort((a, b) => verdictRank(b) - verdictRank(a))[0];
  const status = { pass: 'ok', review: 'review', unjudged: 'unjudged', fail: 'below' }[worst];
  out({
    status, verdict: j.verdict, made_verdict: made ?? null, rig: path, name: rig.name, checks: [...lines, ...j.unjudged.filter(l => !lines.includes(l))],
    look: j.open.map(l => ({ id: lookId(l), check: l.id, where: l.where ?? '', text: l.text, options: LOOK_OPTIONS })),
    note: '리그 파일로 하는 검사예요. 이음매의 구멍, 계단, 색은 파츠를 돌려 봐야 해서 madirig run에서 해요. made_verdict는 run이 그때 낸 판정이고, status는 둘 가운데 나쁜 쪽이에요.',
  });
  return { ok: EXIT.OK, review: EXIT.REVIEW, unjudged: EXIT.UNJUDGED, below: EXIT.BELOW }[status]!;
}

export async function cmdPreview(path: string | undefined, outPath: string | undefined, posesPath: string | undefined, width: number, height: number): Promise<number> {
  if (!path) { out({ status: 'error', error: 'rig.json 경로를 주세요.' }); return EXIT.ERROR; }
  const src = await loadSource(path);
  const file = outPath ?? join(dirname(path), 'preview.webp');
  log(`[preview] ${src.rig.name} 동작을 그리는 중`);
  const fs = renderPreview(src, width, height);
  await writeAnimatedWebp(file, fs.frames, fs.delays, 78);
  const result: Record<string, unknown> = { status: 'ok', rig: path, preview: file, frames: fs.frames.length, size: [width, height] };
  if (posesPath) { await writeWebp(posesPath, posesSheet(src), 86); result.poses = posesPath; }
  out(result);
  return EXIT.OK;
}

/** 다른 도구가 읽기 쉬운 형식으로 내보낸다. joints = 파츠 그림(입력 시트) 좌표의 관절 자리. */
export async function cmdExport(path: string | undefined, format: string | undefined): Promise<number> {
  if (!path) { out({ status: 'error', error: 'rig.json 경로를 주세요.' }); return EXIT.ERROR; }
  const rig = await openRig(path);
  if (format === 'joints') {
    const sj = (rig.meta as Record<string, unknown> | undefined)?.sheet_joints;
    if (!sj) { out({ status: 'error', error: '이 리그에는 시트 좌표 관절 정보가 없어요. madirig run으로 만든 리그여야 해요.' }); return EXIT.ERROR; }
    out({ status: 'ok', format: 'joints', name: rig.name, source: rig.source ?? null, unit: '입력 그림의 px', scale: (rig.meta as Record<string, unknown>).scale ?? {}, draw_order: rig.slots, joints: sj });
    return EXIT.OK;
  }
  if (format === 'bones') {
    const player = new RigPlayer(rig);
    const world = player.world({});
    out({ status: 'ok', format: 'bones', name: rig.name, unit: 'px, 원점은 두 발 사이 바닥, y는 아래로 +', bones: rig.bones.map((b, i) => ({ name: b.name, parent: b.parent, x: +world[i][4].toFixed(2), y: +world[i][5].toFixed(2), angle: +(Math.atan2(world[i][1], world[i][0]) * 180 / Math.PI).toFixed(2), length: +b.len.toFixed(2) })), ik: rig.ik, limits: rig.limits, draw_order: rig.slots });
    return EXIT.OK;
  }
  out({ status: 'error', error: `모르는 형식이에요: ${String(format)}. 쓸 수 있는 형식: joints (파츠 그림 좌표의 관절 자리), bones (기본 자세의 뼈 위치와 각도). Spine 내보내기는 아직 없어요.` });
  return EXIT.ERROR;
}
