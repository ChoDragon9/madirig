// 이미 있는 rig.json을 다루는 명령: check, preview, export. 조립 코드에 기대지 않고 재생기만으로 읽는다.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Rig, RigPlayer } from '../player/rig.js';
import { previewClips } from '../player/clips.js';
import { checkMeshJoint, sampleAngles, LIMITS } from '../solve/checks.js';
import { Raster } from '../core/raster.js';
import { readRaster, writeAnimatedWebp, writeWebp } from '../io/image.js';
import { renderPreview, posesSheet, RigSource } from '../render/preview.js';
import { out, log, EXIT } from './main.js';

export async function loadRig(path: string): Promise<Rig> {
  const rig = JSON.parse(await readFile(path, 'utf8')) as Rig;
  if (rig.format !== 'madirig-rig-1') throw new Error(`madirig 리그 파일이 아니에요 (format: ${String(rig.format)}).`);
  return rig;
}

async function loadSource(path: string): Promise<RigSource> {
  const rig = await loadRig(path);
  const pieces = new Map<string, { image: Raster }>();
  const cache = new Map<string, Raster>();
  for (const p of rig.parts) {
    const file = resolve(dirname(path), p.image);
    if (!cache.has(file)) cache.set(file, await readRaster(file));
    pieces.set(p.name, { image: cache.get(file)! });
  }
  return { rig, pieces };
}

export interface CheckLine { key: string; label: string; value: string; pass: boolean }

/** 리그 파일만 보고 할 수 있는 검사: 구조, 웨이트, 가동 범위, 굽힘 변형. 이음매 검수는 파츠 그림이 필요해서 run에서만 한다. */
export function checkRig(rig: Rig): CheckLine[] {
  const lines: CheckLine[] = [];
  const names = new Set(rig.bones.map(b => b.name));
  const roots = rig.bones.filter(b => b.parent === null).length;
  const orphans = rig.bones.filter(b => b.parent !== null && !names.has(b.parent)).map(b => b.name);
  let player: RigPlayer | null = null, err = '';
  try { player = new RigPlayer(rig); } catch (e) { err = (e as Error).message; }
  const structOk = roots === 1 && !orphans.length && !!player && names.size === rig.bones.length;
  lines.push({ key: 'structure', label: '뼈 구조', value: structOk ? `뼈 ${rig.bones.length}개, 뿌리 1개` : (err || `뿌리 ${roots}개, 부모 없는 뼈 ${orphans.join(', ') || '없음'}`), pass: structOk });
  let badW = 0, badT = 0, badI = 0;
  for (const p of rig.parts) {
    const nv = p.vertices.length / 2;
    if (p.uvs.length !== p.vertices.length || p.weights.length !== nv) badI++;
    for (const w of p.weights) { let s = 0; for (let k = 1; k < w.length; k += 2) s += w[k]; if (Math.abs(s - 1) > 0.002) badW++; for (let k = 0; k < w.length; k += 2) if (w[k] < 0 || w[k] >= rig.bones.length) badW++; }
    for (let i = 0; i < p.triangles.length; i += 3) {
      const A = p.triangles[i] * 2, B = p.triangles[i + 1] * 2, C = p.triangles[i + 2] * 2;
      if (A / 2 >= nv || B / 2 >= nv || C / 2 >= nv) { badI++; continue; }
      const s = (p.vertices[B] - p.vertices[A]) * (p.vertices[C + 1] - p.vertices[A + 1]) - (p.vertices[C] - p.vertices[A]) * (p.vertices[B + 1] - p.vertices[A + 1]);
      if (Math.abs(s) < 1e-6) badT++;
    }
    if (!names.has(p.bone)) badI++;
  }
  lines.push({ key: 'mesh', label: '메시와 웨이트', value: `웨이트 합이 1이 아닌 정점 ${badW}개, 넓이 없는 삼각형 ${badT}개, 잘못된 번호 ${badI}건`, pass: badW + badT + badI === 0 });
  const slotOk = rig.slots.every(s => rig.parts.some(p => p.name === s)) && rig.parts.every(p => rig.slots.includes(p.name));
  lines.push({ key: 'slots', label: '그리는 순서', value: slotOk ? `파츠 ${rig.parts.length}개가 모두 순서에 있음` : '순서와 파츠 목록이 안 맞음', pass: slotOk });
  if (player) {
    let viol = 0; const which = new Set<string>();
    for (const clip of previewClips(rig, player)) for (const f of clip.frames) for (const v of player.limitViolations(f)) { viol++; which.add(v.bone); }
    lines.push({ key: 'limits', label: '가동 범위 위반', value: viol ? `${viol}건 (${[...which].join(', ')})` : '0건', pass: viol === 0 });
    for (const j of rig.joints) {
      if (j.kind !== 'mesh') continue;
      const part = rig.parts.find(p => p.name === j.childPart), range = rig.limits[j.bone];
      if (!part || !range) continue;
      const bent = sampleAngles(range, 4).filter(d => Math.abs(d) > 1).map(d => player!.skin(part, player!.world({ rot: { [j.bone]: d } })));
      const rep = checkMeshJoint(j.name, part.vertices, bent, part.triangles, j.x, j.y, j.width, 0.8, '', new Array(part.triangles.length / 3).fill(0));
      const d = rep.items.deform;
      lines.push({ key: `deform_${j.name}`, label: `굽힘 변형 ${j.name}`, value: `${(d.value * 100).toFixed(1)}% (합격선 ${(LIMITS.deform * 100).toFixed(0)}%)`, pass: d.pass });
    }
  }
  return lines;
}

export async function cmdCheck(path: string | undefined): Promise<number> {
  if (!path) { out({ status: 'error', error: 'rig.json 경로를 주세요.' }); return EXIT.ERROR; }
  const rig = await loadRig(path);
  const lines = checkRig(rig);
  const pass = lines.every(l => l.pass);
  out({ status: pass ? 'ok' : 'below', rig: path, name: rig.name, checks: lines, note: '리그 파일만으로 하는 검사예요. 이음매 틈, 끝 노출, 폭, 색 검수는 파츠 그림을 돌려 봐야 해서 madirig run에서 해요.' });
  return pass ? EXIT.OK : EXIT.BELOW;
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
  const rig = await loadRig(path);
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
