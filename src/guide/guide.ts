// 수정 가이드: 리깅으로 못 고치는 그림 문제를, 그림을 다시 받기 위한 요청서(md + 그림 + zip)로 만든다.
// 그림 문제를 리그에서 몰래 때우지 않는다는 것이 이 도구의 약속이다.
import { SYMMETRY_LIMIT, shortLimbs } from '../solve/bodycheck.js';
import { join, basename, extname } from 'node:path';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { Raster, newRaster, blit, blendPixel, strokeCircle, strokeLine } from '../core/raster.js';
import { PartPiece, Resize, isNeutralKey } from '../core/split.js';
import { Analysis, JointPick, Side } from '../core/assemble.js';
import type { HandLandmarks } from '../core/landmarks.js';
import { luma } from '../core/color.js';
import { iGa, waGwa, eulReul } from '../core/ko.js';
import { Solver, SolveResult, SolvedRig, jointKo, partKo } from '../solve/solve.js';
import { RigidInput, JointReport } from '../solve/checks.js';
import { RigPlayer } from '../player/rig.js';
import { seamTile } from '../render/preview.js';
import { buildZip, ZipEntry } from '../io/zip.js';
import { encodePng, rasterHash } from '../io/image.js';
import type { Answers, GuideResult } from '../cli/report.js';
import type { AnatomyItem } from '../core/anatomy.js';

export interface GuideArgs {
  dir: string; name: string;
  /** 리깅까지 간 경우에만 있다. 사전 검수에서 멈췄으면 없다. */
  solved?: SolveResult; solver?: Solver;
  analysis: Analysis; refPath?: string;
  eyeFailed: string[]; answers: Answers; key: [number, number, number] | null;
  layerConflicts: Array<{ part: string; anchor: string; front: number; behind: number; chosen: 'front' | 'behind'; behindMask: Uint8Array }>;
  /** 눈 확인에서 반대쪽 손으로 그려졌다고 답한 손 파츠. */
  handWrong: HandWrong[];
  /** 해부학 사전 검수에서 떨어진 항목 (팔꿈치가 거꾸로 꺾임, 발끝이 뒤를 향함). */
  anatomyFails?: AnatomyItem[];
}

export interface HandWrong { part: string; id: number; is: 'right' | 'left'; /** 무엇으로 판정했는지: model, model+answer, answer, human. */ by?: string }

type Kind = 'shape' | 'width' | 'color';
const KIND_OF: Record<string, Kind> = { gap: 'shape', exposed: 'shape', cover: 'shape', step: 'width', width: 'width', color: 'color' };

const pngBuffer = encodePng;

function pickOf(r: SolvedRig, joint: string): JointPick | undefined {
  const [kind, side] = joint.split('_') as [string, Side | undefined];
  if (kind === 'neck') return r.choice.neck;
  return side ? (r.choice as unknown as Record<string, Partial<Record<Side, JointPick>>>)[kind]?.[side] : undefined;
}

const maskAt = (p: PartPiece, x: number, y: number): boolean => {
  const px = Math.floor(x - p.box.x), py = Math.floor(y - p.box.y);
  return px >= 0 && py >= 0 && px < p.box.w && py < p.box.h && p.mask[py * p.box.w + px] === 1;
};

/** 파츠 그림 위에, 관절 둘레에 채워져야 할 원(점선)과 지금 비어 있는 곳(빨강)을 표시한다. */
function markEnd(piece: PartPiece, pivot: [number, number], radius: number): { image: Raster; empty: number; lacking: number } {
  const m = Math.ceil(radius) + 14;
  const img = newRaster(piece.box.w + m * 2, piece.box.h + m * 2, [52, 55, 70, 255]);
  blit(img, piece.image, m, m);
  const cx = pivot[0] - piece.box.x + m, cy = pivot[1] - piece.box.y + m;
  let inside = 0, empty = 0;
  for (let y = Math.floor(cy - radius); y <= cy + radius; y++) for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
    if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > radius * radius) continue;
    inside++;
    if (!maskAt(piece, x - m + piece.box.x + 0.5, y - m + piece.box.y + 0.5)) { empty++; blendPixel(img, x, y, 255, 40, 40, 0.8); }
  }
  // 가장 모자란 방향: 축점에서 바깥으로 가다 처음 비는 곳까지의 거리.
  let lacking = 0;
  for (let k = 0; k < 72; k++) {
    const a = k / 72 * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    let reach = 0;
    while (reach < radius && maskAt(piece, pivot[0] + dx * (reach + 0.5), pivot[1] + dy * (reach + 0.5))) reach++;
    lacking = Math.max(lacking, radius - reach);
  }
  const w = Math.max(2, Math.round(radius / 18));
  strokeCircle(img, cx, cy, radius, w, [255, 255, 255, 240], w * 4);
  strokeLine(img, cx - 6, cy, cx + 6, cy, w, [255, 255, 255, 255]);
  strokeLine(img, cx, cy - 6, cx, cy + 6, w, [255, 255, 255, 255]);
  return { image: img, empty: inside ? empty / inside : 0, lacking };
}

/**
 * 반대쪽 손으로 그려진 손에 표시한다. 손목에서 손끝으로 가는 축을 가운데 두고 손을 접어 겹쳤을 때,
 * 지금 한쪽에만 튀어나온 곳(빨강, 대개 엄지)과 같은 면을 그대로 두고 반대쪽 손으로 그리면 튀어나올 곳(파랑)을 칠한다.
 */
export function markHand(piece: PartPiece, lm: HandLandmarks): { image: Raster; now: number; want: number } {
  const p = lm.profile, m = Math.max(16, Math.round(p.L * 0.15)), W = piece.box.w + m * 2, H = piece.box.h + m * 2;
  const img = newRaster(W, H, [52, 55, 70, 255]);
  blit(img, piece.image, m, m);
  // 접는 축은 손목 그루터기의 가운데를 지난다. 무게중심은 엄지 쪽으로 끌려가 있다.
  const c = lm.wrist[0], off = (c.x - p.cx) * p.vx + (c.y - p.cy) * p.vy;
  let now = 0, want = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = x + 0.5 - m + piece.box.x, sy = y + 0.5 - m + piece.box.y, d = (sx - p.cx) * p.vx + (sy - p.cy) * p.vy - off;
    const here = maskAt(piece, sx, sy), there = maskAt(piece, sx - 2 * d * p.vx, sy - 2 * d * p.vy);
    if (here && !there) { now++; blendPixel(img, x, y, 255, 40, 40, 0.6); } else if (!here && there) { want++; blendPixel(img, x, y, 70, 150, 255, 0.75); }
  }
  const x0 = c.x - piece.box.x + m, y0 = c.y - piece.box.y + m, w = Math.max(2, Math.round(p.L / 60)), white: [number, number, number, number] = [255, 255, 255, 240];
  strokeCircle(img, x0, y0, lm.wristWidth / 2, w, white, w * 4);
  // 손목에서 손끝으로 가는 화살표.
  const len = p.L * 0.7, x1 = x0 + lm.dir[0] * len, y1 = y0 + lm.dir[1] * len, head = Math.max(8, p.L * 0.08);
  strokeLine(img, x0, y0, x1, y1, w, white);
  for (const s of [1, -1]) strokeLine(img, x1, y1, x1 - (lm.dir[0] + s * lm.dir[1] * 0.7) * head, y1 - (lm.dir[1] - s * lm.dir[0] * 0.7) * head, w, white);
  return { image: img, now, want };
}

/** 관절 둘레의 밝은(외곽선이 아닌) 픽셀 평균색. */
function colourNear(piece: PartPiece, at: [number, number], radius: number): string {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.floor(at[1] - radius); y <= at[1] + radius; y++) for (let x = Math.floor(at[0] - radius); x <= at[0] + radius; x++) {
    if (!maskAt(piece, x + 0.5, y + 0.5)) continue;
    const i = ((y - piece.box.y) * piece.box.w + (x - piece.box.x)) * 4, d = piece.image.data;
    if (luma(d[i], d[i + 1], d[i + 2]) < 90) continue;
    r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
  }
  if (!n) return '';
  const h = (v: number): string => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

const END_KO: Record<string, [string, string]> = {
  // 관절 종류 → [부모 파츠에서 그 자리, 자식 파츠에서 그 자리]
  neck: ['목이 올라오는 자리', '목 쪽 끝 (턱 아래)'],
  shoulder: ['어깨 자리 (소매 구멍 둘레)', '어깨에 붙는 쪽 끝'],
  wrist: ['손목 쪽 끝', '손목 쪽 끝'],
  hip: ['다리가 붙는 아래쪽 자리', '몸통에 붙는 위쪽 끝'],
};

/** 크기를 고쳐 다시 받을 파츠를 parts.json에 적어 둔다: 받은 그림을 옛 크기가 아니라 고친 크기에 맞추게 (io/input.ts). */
async function noteResize(path: string, resize: Record<string, Resize>): Promise<void> {
  if (!Object.keys(resize).length) return;
  const meta = JSON.parse(await readFile(path, 'utf8')) as { parts: Array<{ name: string; resize?: Resize }> };
  for (const p of meta.parts) if (resize[p.name]) p.resize = { ...resize[p.name], times: +resize[p.name].times.toFixed(3) };
  await writeFile(path, JSON.stringify(meta, null, 1));
}

/** 앞선 실행에서 가져온 크기 요청(resize) 가운데, 이제 크기가 맞거나 괜찮다고 답한 파츠의 것을 지운다. */
export async function keepResize(path: string, rig: SolvedRig): Promise<void> {
  const meta = JSON.parse(await readFile(path, 'utf8')) as { parts: Array<{ name: string; resize?: Resize }> }, left = [...rig.judged.errors, ...rig.judged.rejected, ...rig.judged.open];
  const still = new Set(rig.global.filter(g => !g.pass && left.some(l => l.id === g.id && l.where === g.where)).flatMap(g => (g.redraw ?? []).map(r => `${r.part} ${r.what}`))), old = meta.parts.filter(p => p.resize && !still.has(`${p.name} ${p.resize.what}`));
  if (!old.length) return;
  for (const p of old) delete p.resize;
  await writeFile(path, JSON.stringify(meta, null, 1));
}

interface Item { markedNote?: string; n: number; part: string; other: string; joint: string; code: string; title: string; where: string; why: string; files: string[]; marked?: string; save: string; prompt: string }

/** 기준 그림이나 몸에 견줘 길이를 고쳐 달라고 이미 적은 팔다리는, 좌우를 맞추라는 요청에서 뺀다: 한 파츠에 다른 길이 둘을 요청하지 않는다. */
export const notAsked = <T extends { kind: 'arm' | 'leg'; short: 'R' | 'L' }>(uneven: readonly T[], asked: ReadonlyArray<{ part: string; what: string }>): T[] => uneven.filter(u => !asked.some(o => o.part === `${u.kind}_${u.short}` && o.what === 'length'));

export async function writeFixGuide(a: GuideArgs): Promise<GuideResult | null> {
  const { solved, solver } = a;
  const groups = new Map<string, { joint: string; kind: Kind; codes: Set<string>; lims: SolveResult['partsLimits'] }>();
  for (const lim of solved?.partsLimits ?? []) {
    const kind = KIND_OF[lim.item];
    if (!kind) continue;
    const k = `${lim.joint}|${kind}`;
    const g = groups.get(k) ?? { joint: lim.joint, kind, codes: new Set<string>(), lims: [] };
    g.codes.add(lim.code); g.lims.push(lim); groups.set(k, g);
  }
  const asym = !!solved && solved.rigs[0].global.some(g => g.key === 'symmetry' && !g.pass);
  // 몸에 견줘 크기가 이상한 부위(나13, 나16): 불합격이거나, 보고 문제가 있다고 답한 것만 다시 받는다.
  const odd = !solved ? [] : [...solved.rigs[0].judged.errors, ...solved.rigs[0].judged.rejected].flatMap(l => solved.rigs[0].global.filter(g => g.id === l.id && g.where === l.where && !g.pass).flatMap(g => (g.redraw ?? []).map(r => ({ ...r, code: g.code ?? 'PROPORTION_ODD', why: `${g.value}. ${g.detail}` })))).filter((r, i, l) => l.findIndex(q => q.part === r.part && q.what === r.what) === i); // 한 파츠의 길이가 두 검사(나16, 나18)에서 걸려도 요청은 하나다.
  const fails = a.anatomyFails ?? [];
  // 같은 파츠가 좌우 뒤집힘으로도 걸렸으면 그 요청서 하나로 충분하다 (뒤집으면 팔꿈치와 발끝 방향도 같이 고쳐진다).
  const mirroredParts = new Set(fails.filter(f => f.code === 'PART_MIRRORED').map(f => f.part));
  const bends = fails.filter(f => f.code === 'PART_MIRRORED' || f.code === 'ARM_UPSIDE_DOWN' || ((f.code === 'HAND_BROKEN' || f.code === 'PART_MIXED') && f.id > 0) || ((f.code === 'ARM_BENT_BACKWARD' || f.code === 'FOOT_BACKWARD' || (f.code === 'LEG_BENT_FORWARD' && f.blocking)) && !mirroredParts.has(f.part)));
  if (!groups.size && !a.eyeFailed.length && !a.layerConflicts.length && !asym && !odd.length && !a.handWrong.length && !bends.length) return null;

  const gdir = join(a.dir, 'fix-guide');
  await mkdir(join(gdir, '지금'), { recursive: true });
  await mkdir(join(gdir, '참조'), { recursive: true });
  const entries: ZipEntry[] = [];
  const put = async (rel: string, data: Buffer): Promise<void> => { await writeFile(join(gdir, rel), data); if (!entries.some(e => e.name === rel)) entries.push({ name: rel, data }); };
  const putPart = async (folder: string, part: string): Promise<string | null> => {
    const info = a.analysis.parts.get(a.analysis.shared.get(part) ?? part);
    if (!info) return null;
    const rel = `${folder}/${part}.png`;
    await put(rel, await pngBuffer(info.piece.image));
    return rel;
  };
  let refRel: string | null = null;
  if (a.refPath) { refRel = `참조/${basename(a.refPath, extname(a.refPath))}${extname(a.refPath)}`; await put(refRel, await readFile(a.refPath)); }
  // 거의 순색이면 순색으로 적는다 (#FF01FE → #FF00FF).
  const snap = (v: number): number => (v >= 248 ? 255 : v <= 7 ? 0 : v);
  // 흰색 같은 무채색 배경은 흰 옷과 구별되지 않으니, 다시 받을 때는 자홍으로 받는다.
  const keyHex = a.key && !isNeutralKey(a.key) ? `#${a.key.map(v => snap(v).toString(16).padStart(2, '0')).join('').toUpperCase()}` : null;
  const outSpec = `출력: 이 파츠 한 개만 그린 그림 한 장. 배경은 ${keyHex ? `순수한 단색 ${keyHex}` : '순수한 단색 #FF00FF'} (그라데이션, 그림자, 바닥 없음). 파츠 둘레에 여백을 20px 이상 두고, 글자나 표시선, 점선 원은 그리지 마세요.`;

  const items: Item[] = [];
  for (const g of groups.values()) {
    if (!solved || !solver) break;
    const rig = solved.rigs.find(r => r.joints.some(j => j.joint === g.joint && !j.clean)) ?? solved.rigs[0];
    const rep: JointReport | undefined = rig.joints.find(j => j.joint === g.joint);
    const pick = pickOf(rig, g.joint);
    const inp: RigidInput | null = pick ? solver.rigidInput(g.joint, pick, rig.choice.scale) : null;
    const bj = rig.built.joints.find(j => j.name === g.joint);
    if (!rep || !pick || !inp || !bj) continue;
    const kindName = g.joint.split('_')[0];
    const ends = END_KO[kindName] ?? ['붙는 자리', '붙는 쪽 끝'];
    const parentName = bj.parentPart, childName = bj.childPart;
    const n = items.length + 1;
    const seamRel = `지금/${g.joint}_이음매.png`;
    await put(seamRel, await pngBuffer(seamTile(rig.built, new RigPlayer(rig.built.rig), bj, inp, rep.worstAngle, 320)));
    const show = (item: string, v: number): string => (item === 'color' ? v.toFixed(1) : item === 'gap' || item === 'step' ? `화면에서 ${v.toFixed(1)}px` : `${(v * 100).toFixed(1)}%`);
    const values = g.lims.map(l => { const it = rep.items[l.item]; return `${it?.label ?? l.item} ${show(l.item, l.best)} (${it?.provisional ? '임시 기준' : '기준'} ${show(l.item, l.limit)} 이하, ${l.mixed ? `자리를 ${l.attempts}번 바꿔 봐도 모든 항목을 함께 통과한 자리가 없었음` : `시도 ${l.attempts}번 가운데 가장 좋았던 값`})`; }).join(', ');

    if (g.kind === 'shape') {
      // 관절 원판을 덜 덮는 쪽이 고칠 파츠.
      const fixChild = (rep.coverChild ?? 1) <= (rep.coverParent ?? 1);
      const part = fixChild ? childName : parentName, other = fixChild ? parentName : childName;
      const piece = fixChild ? inp.child : inp.parent, scale = fixChild ? inp.childScale : inp.parentScale;
      const pivot = fixChild ? pick.child : pick.parent;
      const radius = 0.5 * inp.width / scale;
      const mark = markEnd(piece, pivot, radius);
      const markedRel = `지금/${part}_표시.png`;
      await put(markedRel, await pngBuffer(mark.image));
      const now = await putPart('지금', part), oth = await putPart('참조', other);
      const end = fixChild ? ends[1] : ends[0];
      const hidden = fixChild ? !inp.childInFront : inp.childInFront;
      const D = Math.round(radius * 2), P = Math.round(mark.empty * 100), M = Math.round(mark.lacking);
      items.push({
        n, part, other, joint: g.joint, code: [...g.codes].join(', '), title: `${iGa(end)} 짧거나 둥글지 않아 ${jointKo(g.joint)}에 틈이 생겨요`,
        where: `${partKo(part)} 파츠(\`${part}\`)의 ${end}. ${waGwa(partKo(other))} 만나는 ${jointKo(g.joint)} 이음매예요.`,
        why: `${eulReul(jointKo(g.joint))} 가동 범위(${inp.range[0]}도에서 ${inp.range[1]}도) 안에서 돌리면 이음매가 벌어져요: ${values}. 관절 자리를 ${g.lims[0].attempts}번 바꿔 봐도 남아서, 리깅이 아니라 그림의 끝 모양 문제로 봤어요. 관절을 감싸는 원(지름 약 ${D}px)의 ${P}%가 비어 있고, 가장 모자란 곳은 약 ${M}px이에요.`,
        files: [now, markedRel, oth, refRel].filter((x): x is string => !!x), marked: markedRel, save: `${part}.png`,
        prompt: [
          `첨부한 그림 가운데 ${part}.png는 지금 쓰는 ${partKo(part)} 파츠이고, ${part}_표시.png는 같은 파츠에 고칠 자리를 표시한 그림입니다.${oth ? ` ${other}.png는 이 파츠와 맞붙는 ${partKo(other)} 파츠입니다.` : ''}`,
          `${part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 크기와 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
          '',
          `고칠 곳은 한 군데입니다: ${end}.`,
          `- 표시 그림의 흰 점선 원(지름 약 ${D}px) 안이 파츠로 빈틈없이 채워지게 해 주세요. 지금은 원의 ${P}%가 비어 있습니다(빨간 부분). 가장 모자란 쪽은 약 ${M}px 더 필요합니다.`,
          `- 그 끝은 납작하게 자르지 말고, 폭이 그대로 이어지다가 둥근 반원으로 끝나게 해 주세요.`,
          hidden ? `- 이 끝은 조립하면 ${partKo(other)} 뒤에 숨는 자리입니다. 장식이나 굵은 테두리 없이 옆면의 색과 무늬가 끝까지 이어지면 됩니다.` : `- 이 끝은 조립하면 ${partKo(other)} 위에 겹쳐 보이는 자리입니다. 윤곽이 끊기지 않게 매끈하게 이어 주세요.`,
          `- 그 밖의 부분(길이, 폭, 색, 무늬, 반대쪽 끝)은 ${part}.png 그대로 두세요.`,
          '', outSpec,
        ].join('\n'),
      });
    } else if (g.kind === 'width' && inp.widths) {
      const fixChild = inp.widths.child < inp.widths.parent; // 좁은 쪽을 넓힌다
      const part = fixChild ? childName : parentName, other = fixChild ? parentName : childName;
      const scale = fixChild ? inp.childScale : inp.parentScale;
      const nowW = Math.round((fixChild ? inp.widths.child : inp.widths.parent) / scale), wantW = Math.round((fixChild ? inp.widths.parent : inp.widths.child) / scale);
      const now = await putPart('지금', part), oth = await putPart('참조', other);
      const end = fixChild ? ends[1] : ends[0];
      items.push({
        n, part, other, joint: g.joint, code: [...g.codes].join(', '), title: `${end}의 폭이 ${waGwa(partKo(other))} 달라 계단이 생겨요`,
        where: `${partKo(part)} 파츠(\`${part}\`)의 ${end}.`,
        why: `맞닿는 두 파츠의 폭이 달라요: ${values}. 파츠 크기를 바꿔 맞추는 것도 해 봤지만 합격선 안으로 들어오지 않았어요. 이 파츠의 그 끝 폭은 지금 약 ${nowW}px이고, 맞으려면 약 ${wantW}px이어야 해요 (이 파츠 그림의 픽셀 기준).`,
        files: [now, oth, seamRel, refRel].filter((x): x is string => !!x), save: `${part}.png`,
        prompt: [
          `첨부한 ${part}.png는 지금 쓰는 ${partKo(part)} 파츠이고, ${other}.png는 이 파츠와 맞붙는 ${partKo(other)} 파츠입니다.`,
          `${part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 크기와 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
          '',
          `고칠 곳은 한 군데입니다: ${end}의 폭.`,
          `- 그 끝의 폭을 지금 약 ${nowW}px에서 약 ${wantW}px로 ${wantW > nowW ? '넓혀' : '좁혀'} 주세요. ${partKo(other)}의 맞닿는 끝과 폭이 같아야 합니다.`,
          `- 폭은 갑자기 바뀌지 않고 자연스럽게 이어지게 해 주세요. 끝은 둥근 반원으로 마무리합니다.`,
          `- 그 밖의 부분은 ${part}.png 그대로 두세요.`,
          '', outSpec,
        ].join('\n'),
      });
    } else if (g.kind === 'color') {
      const part = childName, other = parentName;
      const hex = colourNear(inp.parent, pick.parent, inp.width / inp.parentScale), hexNow = colourNear(inp.child, pick.child, inp.width / inp.childScale);
      const now = await putPart('지금', part), oth = await putPart('참조', other);
      items.push({
        n, part, other, joint: g.joint, code: [...g.codes].join(', '), title: `살색이 ${waGwa(partKo(other))} 달라 ${jointKo(g.joint)}에 경계가 보여요`,
        where: `${partKo(part)} 파츠(\`${part}\`) 전체의 살색. ${waGwa(partKo(other))} 만나는 ${jointKo(g.joint)} 이음매에서 드러나요.`,
        why: `맞닿는 두 파츠의 살색이 달라요: ${values}.${hex && hexNow ? ` 이음매 둘레의 평균색은 이 파츠가 약 ${hexNow}, ${iGa(partKo(other))} 약 ${hex}이에요.` : ''} 색은 리깅으로 고칠 수 없어요.`,
        files: [now, oth, seamRel, refRel].filter((x): x is string => !!x), save: `${part}.png`,
        prompt: [
          `첨부한 ${part}.png는 지금 쓰는 ${partKo(part)} 파츠이고, ${other}.png는 이 파츠와 맞붙는 ${partKo(other)} 파츠입니다.`,
          `${part}.png와 같은 모양, 같은 그림체, 같은 외곽선 굵기, 같은 크기와 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
          '',
          '고칠 곳은 색 하나입니다.',
          `- 살색(밝은 면과 그늘 모두)을 ${other}.png의 살색과 똑같이 맞춰 주세요.${hex ? ` 맞닿는 자리의 기준 색은 약 ${hex}입니다.` : ''}`,
          `- 모양과 외곽선은 바꾸지 마세요.`,
          '', outSpec,
        ].join('\n'),
      });
    }
  }

  // 좌우 한 쌍의 길이가 크게 달라 좌우 뼈 길이 검사에서 떨어진 경우: 짧은 쪽을 다시 받는다.
  const best = solved?.rigs[0];
  const uneven = best?.global.find(g => g.key === 'symmetry' && !g.pass);
  if (best && uneven) {
    const drawn = (kind: 'arm' | 'leg'): { R: number; L: number } => { const at = (s: 'R' | 'L'): number => (a.analysis[kind][s]?.profile.L ?? 0) * (best.choice.scale[`${kind}_${s}`] ?? 1); return { R: at('R'), L: at('L') }; };
    for (const { kind, short, diff } of notAsked(shortLimbs(uneven.over ?? [], { arm: drawn('arm'), leg: drawn('leg') }), odd)) {
      const lr = a.analysis[kind].R!.profile.L, ll = a.analysis[kind].L!.profile.L, { R: sr, L: sl } = drawn(kind), long = short === 'R' ? 'L' : 'R';
      const part = `${kind}_${short}`, other = `${kind}_${long}`;
      const nowLen = Math.round(short === 'R' ? lr : ll), wantLen = Math.round((short === 'R' ? sl : sr) / (best.choice.scale[part] ?? 1));
      const now = await putPart('지금', part), oth = await putPart('참조', other);
      items.push({
        n: items.length + 1, part, other, joint: '', code: 'ASYMMETRY', title: `${partKo(other)}보다 ${Math.round(diff * 100)}% 짧아 좌우 뼈 길이가 안 맞아요`,
        where: `${partKo(part)} 파츠(\`${part}\`) 전체 길이.`,
        why: `좌우 한 쌍인 두 파츠의 길이가 ${Math.round(diff * 100)}% 달라요 (이 파츠 약 ${nowLen}px, 맞으려면 약 ${wantLen}px). 관절 자리를 옮겨서는 좌우 뼈 길이 차를 임시 기준(${SYMMETRY_LIMIT.value * 100}%) 안으로 넣을 수 없었어요. 한쪽 끝이 잘렸거나 짧게 그려진 파츠예요.`,
        files: [now, oth, refRel].filter((x): x is string => !!x), save: `${part}.png`,
        prompt: [
          `첨부한 ${part}.png는 지금 쓰는 ${partKo(part)} 파츠이고, ${other}.png는 반대쪽 ${partKo(other)} 파츠입니다.`,
          `${part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 폭과 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
          '',
          '고칠 곳은 길이 하나입니다.',
          `- 전체 길이를 지금 약 ${nowLen}px에서 약 ${wantLen}px로 늘려 주세요. ${other}.png와 길이가 같아야 합니다.`,
          '- 몸에 붙는 쪽 끝이 잘려 있으면, 폭이 그대로 이어지다가 둥근 반원으로 끝나게 마저 그려 주세요.',
          `- 그 밖의 부분은 ${part}.png 그대로 두세요.`,
          '', outSpec,
        ].join('\n'),
      });
    }
  }

  const resize: Record<string, Resize> = {};
  for (const o of odd) {
    const now = await putPart('지금', o.part); if (!now) continue;
    const t = o.times ?? 1, k = t.toFixed(2), to = t < 1 ? '작게' : '크게', hand = o.part.startsWith('hand_'), limb = o.part.startsWith('arm_') ? '팔' : '다리';
    const drawn = a.analysis.parts.get(o.part);
    if (drawn && (o.what === 'size' || o.what === 'length' || o.what === 'foot')) resize[o.part] = { what: o.what, times: t, hash: rasterHash(drawn.piece.image) };
    const [title, change, keep]: [string, string[], string] = o.what === 'wrist'
      ? [`손목이 팔 끝보다 가늘어요 (손목 폭을 지금의 약 ${k}배로)`, ['고칠 곳은 손목의 폭 하나입니다.', `- 팔에 붙는 쪽 끝(손목)의 폭을 지금의 약 ${k}배로 넓혀 주세요. 손바닥과 손가락의 크기는 그대로 둡니다.`], '모양, 방향, 색, 무늬']
      : o.what === 'look' ? ['크기가 이상하다고 답한 손이에요 (도구가 정확히 재지 못했어요)', ['고칠 곳은 손의 크기 하나입니다.', `- 손을 편 길이(손목에서 가운뎃손가락 끝까지)가 약 ${o.px}px이면 어른의 비율입니다. 주먹이면 그 0.6배쯤입니다. 첨부한 그림의 1px을 그대로 1px로 세어 그 크기로 그려 주세요.`], '모양, 방향, 색, 무늬']
        : o.what === 'foot' ? [`발이 몸에 견줘 너무 ${t < 1 ? '커요' : '작아요'} (발만 지금의 약 ${k}배로)`, ['고칠 곳은 발의 크기 하나입니다.', `- 발(신발)만 지금의 약 ${k}배로 ${to} 그려 주세요. 다리의 길이와 폭은 그대로 둡니다.`], '다리와 옷, 색, 무늬']
          : o.what === 'hem' ? [`옷 밑단이 기준 그림보다 ${o.px! > 0 ? '낮아요' : '높아요'} (약 ${Math.abs(o.px!)}px ${o.px! > 0 ? '올리기' : '내리기'})`, ['고칠 곳은 옷 밑단의 높이 하나입니다.', `- 다리 쪽 옷 밑단을 약 ${Math.abs(o.px!)}px ${o.px! > 0 ? '올려서 짧게' : '내려서 길게'} 그려 주세요. 첨부한 그림의 1px을 그대로 1px로 셉니다. 허리 위쪽은 그대로 둡니다.`], '모양, 방향, 색, 무늬']
          : o.what === 'stub' ? [`손이 소매 끝을 덮어 팔이 짧아 보여요 (손목을 약 ${o.px}px 더 길게)`, ['고칠 곳은 손목의 길이 하나입니다.', `- 소매 속으로 들어가는 손목 쪽 끝을 약 ${o.px}px 더 길게 그려 주세요. 폭이 그대로 이어지다가 둥글게 끝나게 합니다. 손바닥과 손가락은 그대로 둡니다.`], '모양, 방향, 색, 무늬']
          : o.top && o.top > 0 ? [`다리 위쪽이 짧아서 기준 그림보다 높이 붙어요 (위로 약 ${o.top}px 더)`, ['고칠 곳은 다리의 위쪽 끝 하나입니다.', `- 옷 속으로 들어가는 위쪽 끝을 약 ${o.top}px 더 길게 그려 주세요. 폭이 그대로 이어지다가 둥근 반원으로 끝나게 합니다. 무릎 아래와 신발은 그대로 둡니다.`], '모양, 방향, 색, 무늬']
          : o.what === 'length' ? [`${limb} 길이가 ${o.code === 'REF_PLACE_OFF' ? '기준 그림보다' : '몸에 견줘'} 너무 ${t < 1 ? '길어요' : '짧아요'} (길이를 지금의 약 ${k}배로)`, ['고칠 곳은 길이 하나입니다.', `- 길이를 지금의 약 ${k}배로 ${t < 1 ? '줄여' : '늘려'} 주세요. 폭은 그대로 둡니다.`], '모양, 방향, 색, 무늬']
            : [`몸에 견줘 너무 ${t < 1 ? '커요' : '작아요'} (지금의 약 ${k}배가 맞아요)`, ['고칠 곳은 크기 하나입니다.', `- ${hand ? '손 전체' : '전체'} 크기를 지금의 약 ${k}배로 ${to} 그려 주세요.${hand ? ' 팔에 붙는 쪽 끝(손목)의 폭은 지금 그대로 두세요.' : ''}`], '모양, 방향, 색, 무늬'];
    items.push({
      n: items.length + 1, part: o.part, other: 'torso', joint: '', code: o.code, title, where: `${partKo(o.part)} 파츠(\`${o.part}\`).`,
      why: `${o.why}${o.ref ? ` **기준 그림의 손도 약 ${o.ref.toFixed(2)}배로 고쳐서 같이 넣으세요.** 그대로 두면 도구가 손을 기준 그림의 크기로 도로 키워요.` : ''}${o.what === 'look' ? ' **받은 그림은 투명 PNG로 저장하세요.** 단색 배경으로 받았으면 크기는 그대로 두고 배경만 지우세요. 단색 배경이 남아 있으면 도구가 옛 크기로 맞춰요.' : o.what === 'foot' || o.what === 'wrist' ? '' : o.what === 'hem' || o.what === 'stub' ? ' 크기가 달라지지 않게 투명 PNG로 저장하세요.' : ' 단색 배경으로 받으면 크기가 조금 달라도 도구가 이 배율에 맞춰요.'}`,
      files: [now, refRel].filter((x): x is string => !!x), save: `${o.part}.png`,
      prompt: [
        `첨부한 ${o.part}.png는 지금 쓰는 ${partKo(o.part)} 파츠입니다.${refRel ? ' 전신 그림은 이 캐릭터의 완성된 모습입니다.' : ''}`,
        `${o.part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
        '', ...change, `- ${keep}는 ${o.part}.png 그대로 두세요.`,
        '', o.what === 'look' ? '출력: 이 파츠 한 개만 그린 그림 한 장. 배경은 투명하게 비웁니다 (그라데이션, 그림자, 바닥 없음). 글자나 표시선은 그리지 마세요.' : outSpec,
      ].join('\n'),
    });
  }
  await noteResize(join(a.dir, 'parts', 'parts.json'), resize);

  // 그리는 순서를 한 장으로 못 맞추는 파츠.
  for (const c of a.layerConflicts) {
    const info = a.analysis.parts.get(c.part);
    if (!info) continue;
    const piece = info.piece, img = newRaster(piece.box.w, piece.box.h, [52, 55, 70, 255]);
    blit(img, piece.image, 0, 0);
    for (let p = 0; p < c.behindMask.length; p++) if (c.behindMask[p]) blendPixel(img, p % piece.box.w, (p / piece.box.w) | 0, 255, 40, 40, 0.6);
    const markedRel = `지금/${c.part}_표시.png`;
    await put(markedRel, await pngBuffer(img));
    const now = await putPart('지금', c.part), oth = await putPart('참조', c.anchor);
    const tot = c.front + c.behind, pb = Math.round(c.behind / tot * 100);
    items.push({
      n: items.length + 1, part: c.part, other: c.anchor, joint: '', code: 'LAYER_CONFLICT', title: `한 장으로는 ${waGwa(partKo(c.anchor))} 그리는 순서를 맞출 수 없어요`,
      where: `\`${c.part}\` 파츠. ${partKo(c.anchor)}에 붙는 파츠예요.`,
      why: `기준 그림에서 이 파츠가 ${waGwa(partKo(c.anchor))} 겹치는 곳을 보면, ${100 - pb}%는 ${partKo(c.anchor)} 앞에 있고 ${pb}%는 뒤에 있어요. 뒤에 있어야 할 면(예: 모자 안쪽)이 같은 그림에 그려져 있어서, 앞에 두면 그 면이 ${eulReul(partKo(c.anchor))} 가리고 뒤에 두면 앞면이 가려져요. 지금 리그는 ${c.chosen === 'behind' ? '뒤' : '앞'}에 두었어요.`,
      files: [now, markedRel, oth, refRel].filter((x): x is string => !!x), marked: markedRel, markedNote: '빨강은 기준 그림에서 이 파츠 대신 다른 파츠가 보인 곳. 그곳과 이어진 안쪽 면 전체가 지울 곳', save: `${c.part}.png`,
      prompt: [
        `첨부한 ${c.part}.png는 지금 쓰는 파츠이고, ${c.part}_표시.png는 같은 파츠에서 지워야 할 곳을 빨갛게 표시한 그림입니다.${refRel ? ' 전신 그림은 이 파츠를 쓴 모습의 기준입니다.' : ''}`,
        `${c.part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 크기와 같은 각도로 이 파츠 하나만 다시 그려 주세요.`,
        '',
        '고칠 곳은 한 군데입니다: 빨갛게 표시한 곳과, 그곳에 이어진 안쪽 면 전체.',
        `- 빨갛게 표시한 곳은 조립하면 ${partKo(c.anchor)} 뒤에 있어야 하는 면(안쪽 면, 모자라면 입구 안쪽의 어두운 면)입니다. 표시는 일부에만 찍혀 있으니, 그곳과 이어진 안쪽 면 전체를 그리지 말고 비워 주세요. 전신 그림에서 실제로 보이는 바깥 면만 남깁니다.`,
        '- 남는 부분의 가장자리는 외곽선으로 매끈하게 마무리해 주세요.',
        `- 그 밖의 부분은 ${c.part}.png 그대로 두세요.`,
        '', outSpec,
      ].join('\n'),
    });
  }

  // 눈 확인에서 나온 문제: 반대쪽 손으로 그려진 손 파츠.
  for (const h of a.handWrong) {
    const side = h.part.endsWith('_R') ? 'R' : 'L';
    const armName = `arm_${side}`, otherHand = `hand_${side === 'R' ? 'L' : 'R'}`;
    const armKo = side === 'R' ? '화면 앞쪽 팔(캐릭터의 오른팔)' : '화면 뒤쪽 팔(캐릭터의 왼팔)';
    const want = side === 'R' ? '오른손' : '왼손', isKo = h.is === 'left' ? '왼손' : '오른손';
    const now = await putPart('지금', h.part), arm = await putPart('참조', armName), oth = await putPart('참조', otherHand);
    // 어디가 틀렸는지 그림으로도 보인다. 이름만 바뀐 손도 그 파츠의 그림에서 잰 값을 쓴다.
    const lm = a.analysis.hand[side], info = a.analysis.parts.get(h.part);
    let markedRel: string | undefined;
    if (lm && info && !a.analysis.shared.has(h.part)) { markedRel = `지금/${h.part}_표시.png`; await put(markedRel, await pngBuffer(markHand(info.piece, lm).image)); }
    items.push({
      n: items.length + 1, part: h.part, other: armName, joint: `wrist_${side}`, code: 'HAND_WRONG_SIDE', title: `${isKo}으로 그려져 있는데 ${armKo}에 붙는 손이라 ${want}이어야 해요`,
      where: `${partKo(h.part)} 파츠(\`${h.part}\`, 번호 ${h.id}). ${armKo} 끝에 붙어요.`,
      why: `${h.by === 'model' ? '손 인식 모델이 이 파츠를' : h.by === 'model+answer' ? '손 인식 모델과 눈 확인 답이 모두 이 파츠를' : h.by === 'human' ? '사람이 직접 보고 이 파츠가' : '눈 확인에서 이 파츠가'} ${isKo}이라고 ${h.by === 'model' || h.by === 'model+answer' ? '판정했어요' : '답했어요'}. ${armKo}에는 ${want}이 붙어야 해서, 지금은 손이 뒤집혀 보여요 (손등이 보일 자리에 손바닥이 보이거나 엄지가 반대쪽에 있어요). 두 손을 바꿔 붙여도 안 맞는 경우라 리그에서 그림을 뒤집어 때우지 않았어요.`,
      files: [now, markedRel, arm, oth, refRel].filter((x): x is string => !!x), save: `${h.part}.png`,
      marked: markedRel, markedNote: `흰 점선 원이 손목, 화살표가 손끝 쪽. 빨강은 지금 한쪽에만 튀어나온 곳(대개 엄지), 파랑은 손바닥이나 손등이 지금과 같은 면으로 보이게 ${want}을 그렸을 때 튀어나올 곳. 보이는 면을 바꿔 그리면 엄지는 빨강 쪽에 그대로 있어요`,
      prompt: [
        `첨부한 ${h.part}.png는 지금 쓰는 손 파츠입니다. ${isKo}으로 그려져 있는데, 이 손은 캐릭터의 ${side === 'R' ? '오른팔' : '왼팔'}(${armName}.png) 끝에 붙는 ${want}이어야 합니다.${oth ? ` ${otherHand}.png는 반대쪽 손이라 그대로 둡니다.` : ''}`,
        ...(markedRel ? [`${h.part}_표시.png는 같은 손에 표시를 한 그림입니다. 흰 점선 원이 손목, 화살표가 손끝 쪽입니다. 빨간 곳은 지금 한쪽에만 튀어나온 곳(대개 엄지)입니다. 손바닥이나 손등이 지금과 같은 면으로 보이게 그린다면 엄지는 파란 곳에 와야 합니다. 보이는 면을 바꿔 그린다면 엄지는 빨간 쪽에 그대로 둡니다. 표시는 그림에 옮겨 그리지 마세요.`] : []),
        `${h.part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 크기로 이 손 하나만 ${want}으로 다시 그려 주세요.`,
        '',
        `- 손 모양(편 손인지 주먹인지)과 손목이 놓인 방향은 ${h.part}.png와 같게 둡니다.`,
        `- ${want}이어야 합니다. 손가락을 위로 세웠다고 할 때, 손바닥이 보이는 그림이면 엄지가 ${side === 'R' ? '오른쪽' : '왼쪽'}에, 손등이 보이는 그림이면 엄지가 ${side === 'R' ? '왼쪽' : '오른쪽'}에 옵니다.`,
        refRel
          ? `- 전신 그림에서 캐릭터의 ${side === 'R' ? '오른팔' : '왼팔'} 끝에 달린 손을 보고, 손등이 보이는지 손바닥이 보이는지와 엄지의 방향을 그대로 따라 주세요.`
          : `- 캐릭터는 화면 오른쪽을 보는 3/4 옆모습이고 팔을 내린 자세입니다. ${side === 'R' ? '앞쪽 팔의 손은 보는 사람에게 손등이 보이고' : '뒤쪽 팔의 손은 보는 사람에게 손바닥 쪽이 보이고'}, 엄지는 캐릭터가 보는 쪽(화면 오른쪽)을 향합니다.`,
        '- 손목 쪽 끝은 팔 끝과 같은 폭으로, 둥근 반원으로 마무리합니다.',
        '', outSpec,
      ].join('\n'),
    });
  }
  // 해부학 사전 검수에서 떨어진 파츠: 좌우가 뒤집혔거나, 위아래가 뒤바뀌었거나, 굽은 방향이나 발끝 방향이 거꾸로 그려진 파츠.
  for (const f of bends) {
    const now = await putPart('지금', f.part);
    const sideKo = f.part.endsWith('_R') ? '화면 앞쪽(캐릭터의 오른쪽)' : f.part.endsWith('_L') ? '화면 뒤쪽(캐릭터의 왼쪽)' : '';
    const limbKo = /^arm_/.test(f.part) ? '팔' : /^leg_/.test(f.part) ? '다리' : '';
    const where = `${partKo(f.part)} 파츠(\`${f.part}\`, 번호 ${f.id}).${sideKo && limbKo ? ` ${sideKo} ${limbKo}이에요.` : ''}`;
    const same = `${f.part}.png와 같은 그림체, 같은 색, 같은 외곽선 굵기, 같은 크기로 이 파츠 하나만 다시 그려 주세요.`;
    if (f.code === 'PART_MIRRORED') {
      items.push({
        n: items.length + 1, part: f.part, other: 'torso', joint: '', code: f.code, title: '좌우가 뒤집혀 그려져 있어요', where,
        why: `${f.why} 기준 그림과 반대 방향으로 그려진 파츠는 관절 자리를 바꿔서는 고칠 수 없어서 리깅을 시작하지 않았어요. 모양과 무늬가 그대로라면, 이 그림을 좌우로 뒤집어 같은 이름으로 덮어쓰기만 해도 돼요.`,
        files: [now, refRel].filter((x): x is string => !!x), save: `${f.part}.png`,
        prompt: [
          `첨부한 ${f.part}.png는 지금 쓰는 ${partKo(f.part)} 파츠입니다.${refRel ? ' 전신 그림은 이 캐릭터의 완성된 모습입니다.' : ''} 캐릭터는 화면 오른쪽을 보는 옆모습입니다.`,
          `지금 파츠는 전신 그림과 견주면 좌우가 뒤집혀 있습니다. ${same}`,
          '',
          '고칠 곳은 한 군데입니다: 좌우 방향.',
          '- 지금 그림을 거울에 비춘 것처럼 좌우만 바꿔 그려 주세요. 전신 그림에서 이 부분이 보이는 방향과 같아야 합니다.',
          `- 그 밖의 부분(길이, 폭, 색, 옷, 무늬)은 ${f.part}.png 그대로 두세요.`,
          '', outSpec,
        ].join('\n'),
      });
      continue;
    }
    if (f.code === 'ARM_UPSIDE_DOWN') {
      items.push({
        n: items.length + 1, part: f.part, other: 'torso', joint: '', code: f.code, title: '위아래가 뒤바뀌어 그려져 있어요 (어깨 쪽 끝이 아래에 있어요)', where,
        why: `${f.why} 이 도구는 팔 파츠의 위쪽 끝을 어깨로 봐요. 뒤바뀐 채로는 어깨와 손목을 거꾸로 잡게 되어 리깅을 시작하지 않았어요. 그림을 반 바퀴(180도) 돌려 같은 이름으로 덮어쓰기만 해도 돼요.`,
        files: [now, refRel].filter((x): x is string => !!x), save: `${f.part}.png`,
        prompt: [
          `첨부한 ${f.part}.png는 지금 쓰는 팔 파츠입니다.${refRel ? ' 전신 그림은 이 캐릭터의 완성된 모습입니다.' : ''}`,
          `지금은 어깨 쪽 끝이 아래에, 손목 쪽 끝이 위에 있습니다. ${same}`,
          '',
          '고칠 곳은 한 군데입니다: 위아래 방향.',
          '- 어깨 쪽 끝(둥근 끝, 소매가 시작되는 쪽)이 위에, 손목 쪽 끝이 아래에 오게 팔을 내린 모습으로 그려 주세요.',
          `- 그 밖의 부분(길이, 폭, 색, 옷, 무늬)은 ${f.part}.png 그대로 두세요.`,
          '', outSpec,
        ].join('\n'),
      });
      continue;
    }
    if (f.code === 'HAND_BROKEN' || f.code === 'PART_MIXED') {
      const hand = f.code === 'HAND_BROKEN';
      items.push({
        n: items.length + 1, part: f.part, other: hand ? f.part.replace('hand', 'arm') : 'torso', joint: '', code: f.code, title: hand ? '손 그림이 온전하지 않아요' : '다른 부위가 함께 그려져 있어요', where,
        why: `${f.why} ${hand ? '손가락은 리깅으로 고칠 수 없어서' : '남은 부위는 리깅으로 떼어 낼 수 없어서'} 리깅을 시작하지 않았어요.`,
        files: [now, refRel].filter((x): x is string => !!x), save: `${f.part}.png`,
        prompt: [
          `첨부한 ${f.part}.png는 지금 쓰는 ${partKo(f.part)} 파츠입니다.${refRel ? ' 전신 그림은 이 캐릭터의 완성된 모습입니다.' : ''}`, same, '',
          ...(hand ? ['고칠 곳은 한 군데입니다: 손가락.', '- 엄지 하나와 손가락 넷이 저마다 또렷이 나뉘게 그려 주세요 (네 손가락 그림체면 캐릭터의 다른 손과 같은 수). 손가락이 더 있거나 녹아 붙거나 끊기면 안 됩니다.', '- 손의 방향, 쥔 모양, 오른손인지 왼손인지, 손목 끝은 지금 그림 그대로 두세요.']
            : [`고칠 곳은 한 군데입니다: ${partKo(f.part)}만 남기기.`, `- ${iGa(partKo(f.part))} 아닌 부위(팔, 손, 다리, 무기 등)는 모두 지우고, 지운 자리 밑에 가려져 있던 몸과 옷을 빈틈없이 이어 그려 주세요.`, `- 그 밖의 부분(길이, 폭, 색, 옷, 무늬)은 ${f.part}.png 그대로 두세요.`]),
          '', outSpec,
        ].join('\n'),
      });
      continue;
    }
    const isArm = f.code === 'ARM_BENT_BACKWARD', isKnee = f.code === 'LEG_BENT_FORWARD';
    items.push({
      n: items.length + 1, part: f.part, other: 'torso', joint: '', code: f.code ?? '', title: isArm ? '팔꿈치가 거꾸로 꺾인 방향으로 그려져 있어요' : isKnee ? '무릎이 거꾸로 꺾인 방향으로 그려져 있어요' : '발끝이 캐릭터의 등 쪽을 향해 그려져 있어요',
      where: `${partKo(f.part)} 파츠(\`${f.part}\`, 번호 ${f.id}). ${sideKo} ${isArm ? '팔' : '다리'}이에요.`,
      why: `${f.why} 사람 몸에서 나올 수 없는 방향이라 리깅으로는 고칠 수 없어요. 그래서 리깅을 시작하지 않았어요.`,
      files: [now, refRel].filter((x): x is string => !!x), save: `${f.part}.png`,
      prompt: [
        `첨부한 ${f.part}.png는 지금 쓰는 ${isArm ? '팔' : '다리'} 파츠입니다. 캐릭터는 화면 오른쪽을 보는 옆모습이고, 이 파츠는 위쪽 끝이 ${isArm ? '어깨, 아래쪽 끝이 손목' : '골반, 아래쪽 끝이 발'}입니다.${refRel ? ' 전신 그림은 이 캐릭터의 완성된 모습입니다.' : ''}`,
        same,
        '',
        isArm ? '고칠 곳은 한 군데입니다: 팔꿈치가 꺾인 방향.' : isKnee ? '고칠 곳은 한 군데입니다: 무릎이 꺾인 방향.' : '고칠 곳은 한 군데입니다: 발끝이 향하는 방향.',
        ...(isKnee ? ['- 지금은 정강이가 화면 오른쪽(캐릭터가 보는 쪽)으로 꺾여 있습니다. 사람의 무릎은 그 방향으로 굽지 않습니다.', '- 다리를 곧게 편 모습으로 그리거나, 굽힌다면 정강이가 화면 왼쪽(캐릭터의 등 쪽)으로 조금만 가게 그려 주세요.'] : isArm
          ? ['- 지금은 아래팔이 화면 왼쪽(캐릭터의 등 쪽)으로 꺾여 있습니다. 사람의 팔꿈치는 그 방향으로 굽지 않습니다.', '- 팔을 곧게 내린 모습으로 그리거나, 굽힌다면 아래팔이 화면 오른쪽(캐릭터가 보는 쪽)으로 조금만 나오게 그려 주세요.']
          : ['- 지금은 발끝이 화면 왼쪽(캐릭터의 등 쪽)을 향합니다.', '- 발끝이 화면 오른쪽(캐릭터가 보는 쪽)을 향하게 그려 주세요. 뒤꿈치는 화면 왼쪽에 옵니다.']),
        `- 그 밖의 부분(길이, 폭, 색, 옷)은 ${f.part}.png 그대로 두세요.`,
        '', outSpec,
      ].join('\n'),
    });
  }
  if (!items.length && !a.eyeFailed.length) { await rm(gdir, { recursive: true, force: true }); return null; }

  const L: string[] = [];
  L.push(`# 다시 받을 그림: ${a.name}`, '');
  L.push(a.solved ? 'madirig가 검수한 뒤 만든 요청서예요. 관절 자리나 배율을 바꿔서는 고칠 수 없고, 파츠 그림을 고쳐야 하는 곳만 모았어요. 리그에서 몰래 때운 것은 없어요.' : 'madirig가 리깅하기 전에 한 해부학 사전 검수에서 떨어진 파츠의 요청서예요. 손이나 팔, 머리, 몸통, 다리가 몸에 맞지 않는 방향으로 그려져 있어서 리깅을 시작하지 않았어요. 아래 그림을 다시 받은 뒤에 리깅해요.', '');
  L.push('## 쓰는 법', '');
  L.push(`1. 이 폴더의 묶음 \`${a.name}_다시_그림_요청.zip\`을 풀어요. 요청서와 \`지금/\`, \`참조/\` 그림이 들어 있어요.`);
  L.push('2. 항목마다 "첨부 그림"에 적힌 파일을 그림 만드는 AI(예: Gemini)에 올리고, 프롬프트를 그대로 붙여 넣어요.');
  L.push('3. 받은 그림을 "저장 이름"으로, 결과 폴더의 `parts/` 폴더에 덮어써요. 배경이 단색이어도 돼요 (도구가 지우고, 원래 파츠 크기에 맞춰요. 크기를 고치는 항목은 고친 크기에 맞춰요. 투명 PNG로 저장하라고 적힌 항목은 꼭 투명 배경이어야 해요).');
  L.push('4. `madirig run <결과 폴더>/parts' + (a.refPath ? ' --ref <기준 그림>' : '') + '` 로 다시 검수해요.', '');
  L.push(`고칠 곳은 ${items.length}건이에요.`, '');
  for (const it of items) {
    L.push(`## ${it.n}. ${partKo(it.part)}: ${it.title}`, '');
    L.push(`- 문제 코드: ${it.code}`);
    L.push(`- 어디서: ${it.where}`);
    L.push(`- 왜 다시: ${it.why}`);
    L.push(`- 첨부 그림: ${it.files.map(f => `\`${f}\``).join(', ')}`);
    L.push(`- 지금 모습: ${it.marked ? `\`${it.marked}\` (${it.markedNote ?? '흰 점선 원이 채워져야 할 자리, 빨강이 지금 비어 있는 곳'})` : `\`${it.files[0]}\``}`);
    L.push(`- 저장 이름: \`${it.save}\``, '');
    if (it.marked) L.push(`![${it.part} 표시](${it.marked})`, '');
    L.push('```text', it.prompt, '```', '');
  }
  const loose = a.eyeFailed.filter(f => !/^\d+번 손 파츠/.test(f));
  if (loose.length) {
    L.push('## 눈 확인에서 나온 그 밖의 문제', '');
    for (const f of loose) L.push(`- ${f}`);
    L.push('', '어느 파츠인지 도구가 알 수 없어 프롬프트를 만들지 못했어요. `debug/numbered.webp`에서 해당 파츠를 골라, 위 항목과 같은 틀로 요청해 주세요.', '');
  }
  const md = L.join('\n');
  const mdRel = `${a.name}_다시_그림_요청.md`;
  await writeFile(join(gdir, mdRel), md);
  const zipRel = `${a.name}_다시_그림_요청.zip`;
  entries.sort((x, y) => (x.name < y.name ? -1 : 1));
  await writeFile(join(gdir, zipRel), buildZip([{ name: mdRel, data: Buffer.from(md, 'utf8') }, ...entries]));
  return { file: `fix-guide/${mdRel}`, zip: `fix-guide/${zipRel}`, items: items.map(i => ({ part: i.part, joint: i.joint || undefined, code: i.code, title: i.title })) };
}
