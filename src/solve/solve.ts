// 관절 후보를 검수하고, 떨어지는 관절은 값을 바꿔 다시 시도하고, 서로 다른 좋은 안 3개를 고른다. 파일 입출력 없음.
import { Lab, luma, rgbToLab } from '../core/color.js';
import { isSkin, profileCoords, profilePoint, Profile } from '../core/measure.js';
import type { PartPiece } from '../core/split.js';
import { Analysis, JointPick, BendPick, RigChoice, Placement, Built, Side, SIDES, jointOptions, assemble, xfApply } from '../core/assemble.js';
import { RigPlayer } from '../player/rig.js';
import { iGa } from '../core/ko.js';
import { previewClips } from '../player/clips.js';
import { checkRigidJoint, checkMeshJoint, JointReport, RigidInput, sampleAngles } from './checks.js';

/** 기준 그림에서 손을 찾았다고 믿는 맞춤 점수 (임시. 가히리 18벌에서 이 위로 맞춘 손은 모두 제자리였다). */
export const HAND_REF_SCORE = 0.6;
/** 두 손의 배율이 이보다 더 다르면 기준 그림에서 손이 아닌 것을 찾은 것으로 본다. 기준표 가9의 배율 한계와 같은 값. */
export const HAND_PAIR_RATIO = 1.11;
/** 기준 그림에서 배율을 찾는 마지막 걸음이 4.5%라서 반 걸음쯤은 잰 오차다. 이보다 작은 차이면 손을 그려진 그대로 둔다. */
export const HAND_REF_STEP = 0.03;
/** 파츠의 한쪽 끝에서 살색인 몫. dir은 그 끝을 향하는 방향, 끝에서 폭의 0.35배까지를 본다. 가장 바깥은 선이라 뺀다. */
export function endSkin(p: PartPiece, dir: [number, number], width: number, ref: Lab): number {
  const { w, h, data } = p.image, at = (x: number, y: number): number => x * dir[0] + y * dir[1]; let top = -Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) top = Math.max(top, at(x, y));
  let n = 0, skin = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, d = top - at(x, y); if (data[o + 3] < 255 || d < width * 0.06 || d > width * 0.35) continue; if (luma(data[o], data[o + 1], data[o + 2]) < 70) continue; n++; if (isSkin(rgbToLab(data[o], data[o + 1], data[o + 2]), ref)) skin++; }
  return n ? skin / n : 0;
}

export type Preset = 'balanced' | 'tight' | 'cue';
export interface Variant { scale: string; preset: Preset; feet: 'drawn' | 'level' }

export interface Attempt {
  n: number;
  phase: 'candidate' | 'refine' | 'blend' | 'symmetry';
  scale: string;
  joint: string;
  child?: [number, number];
  parent?: [number, number];
  cue: string;
  score: number;
  fails: string[];
  note?: string;
}

export interface GlobalItem {
  key: string;
  label: string;
  value: string;
  pass: boolean;
  /** fail = 합격에 영향, info = 알림만. */
  kind: 'fail' | 'info';
  code?: string;
  detail: string;
}

export interface SolvedRig {
  variant: Variant;
  choice: RigChoice;
  built: Built;
  joints: JointReport[];
  global: GlobalItem[];
  score: number;
  pass: boolean;
  /** 이 안이 어떤 안인지 한 줄. */
  summary: string;
  /** 1위 안과 무엇이 다른지 한 줄 (1위 안은 빈 문자열). */
  diff: string;
}

export interface PartsLimit {
  joint: string; code: string; item: string; best: number; limit: number; scale: string; attempts: number;
  /** true면 한 항목이 늘 떨어진 것이 아니라, 항목은 번갈아 떨어졌지만 합격한 자리가 하나도 없었던 경우. best는 고른 자리의 값. */
  mixed?: boolean;
}

export interface SolveOptions {
  analysis: Analysis;
  skin: Lab | null;
  placements: Placement[];
  /** 배율 묶음: 이름 → 파츠별 배율. 'sheet'는 꼭 있어야 한다. */
  scaleSets: Record<string, Record<string, number>>;
  scaleNotes: Record<string, string>;
  name: string;
  /** 관절 하나에 쓰는 재시도 한도. */
  maxRefine: number;
  /** 눈 확인에서 나온 문제와 남은 질문 수. */
  eye: { pending: number; failed: string[] };
  /** 붙일 곳을 믿을 만큼 가리지 못했는데 답도 없는 소품들 (한 줄 설명). 하나라도 있으면 합격으로 치지 않는다. */
  attachOpen?: string[];
  /** 사전 검수에서 경고로 남아 눈으로 보고 답해야 하는 것들 (한 줄 설명). 하나라도 있으면 합격으로 치지 않는다. */
  reviewOpen?: string[];
  /** 답 파일이 일부러 리그에서 뺀 소품 (attach가 none). 이 밖의 소품이 리그에 들어가지 못했으면 합격으로 치지 않는다. */
  dropped?: string[];
  /** 기준 그림에서 찾은 파츠의 배율 (몸통을 1로 보고)과 맞춤 점수. 손 크기를 정할 때 쓴다. */
  refScales?: Record<string, { score: number; scale: number }>;
  /** 기준 그림에서 잰 파츠 중심 (몸통 시트 좌표). 닮음 검사에 쓴다. */
  refCentres?: Record<string, [number, number]>;
  progress?: (msg: string) => void;
}

export interface SolveResult {
  rigs: SolvedRig[];
  considered: number;
  attempts: Attempt[];
  partsLimits: PartsLimit[];
}

/** 좌우 같은 뼈의 길이 차 합격선. */
const SYMMETRY_LIMIT = 0.05;

interface Evaluated { pick: JointPick; report: JointReport }

const ang = (dx: number, dy: number): number => Math.atan2(dy, dx) * 180 / Math.PI;
const r1 = (v: number): number => Math.round(v * 10) / 10;

export class Solver {
  private attempts: Attempt[] = [];
  private cache = new Map<string, JointReport>();
  private pools = new Map<string, Evaluated[]>(); // `${scaleKey}|${joint}`
  constructor(private opt: SolveOptions) {}

  private log(a: Omit<Attempt, 'n'>): void { this.attempts.push({ n: this.attempts.length + 1, ...a }); }

  /** 붙는 관절의 검수 입력을 만든다. */
  rigidInput(joint: string, pick: JointPick, scale: Record<string, number>): RigidInput | null {
    const a = this.opt.analysis, sc = (n: string): number => scale[n] ?? 1;
    const [kind, side] = joint.split('_') as [string, Side | undefined];
    const torso = a.parts.get('torso'), tl = a.torso;
    if (kind === 'neck') {
      const head = a.parts.get('head'), hl = a.head;
      if (!torso || !tl || !head || !hl) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: head.piece, childScale: sc('head'), childRot: 0, pick,
        width: Math.min(hl.neckWidth * sc('head'), tl.neckWidth), childInFront: true, childDir: [0, -1], parentDir: [0, 1], range: [-18, 18],
        widths: { parent: tl.neckWidth, child: hl.neckWidth * sc('head') }, skipContour: true, skin: this.opt.skin,
      };
    }
    if (!side) return null;
    const arm = a.parts.get(`arm_${side}`), al = a.arm[side];
    if (kind === 'shoulder') {
      if (!torso || !arm || !al) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: arm.piece, childScale: sc(`arm_${side}`), childRot: 0, pick,
        width: al.topWidth * sc(`arm_${side}`), childInFront: side === 'R', childDir: [al.profile.ux, al.profile.uy], range: [-100, 45], skin: this.opt.skin,
      };
    }
    if (kind === 'wrist') {
      const hand = a.parts.get(`hand_${side}`), hd = a.hand[side];
      if (!arm || !al || !hand || !hd) return null;
      const rot = ang(al.profile.ux, al.profile.uy) - ang(hd.dir[0], hd.dir[1]);
      const sa = sc(`arm_${side}`), sh = sc(`hand_${side}`);
      return {
        name: joint, parent: arm.piece, parentScale: sa, child: hand.piece, childScale: sh, childRot: rot, pick,
        width: Math.min(hd.wristWidth * sh, al.distalWidth * sa), childInFront: true, childDir: [al.profile.ux, al.profile.uy], parentDir: [-al.profile.ux, -al.profile.uy],
        range: [-35, 35], widths: { parent: al.distalWidth * sa, child: hd.wristWidth * sh }, widthNote: this.handRef() !== null || this.sleeve(side), skipContour: this.sleeve(side), skin: this.opt.skin,
      };
    }
    if (kind === 'hip') {
      const leg = a.parts.get(`leg_${side}`), ll = a.leg[side];
      if (!torso || !leg || !ll) return null;
      return {
        name: joint, parent: torso.piece, parentScale: 1, child: leg.piece, childScale: sc(`leg_${side}`), childRot: 0, pick,
        width: ll.topWidth * sc(`leg_${side}`), childInFront: false, childDir: [ll.profile.ux, ll.profile.uy], range: [-60, 35], skin: this.opt.skin,
      };
    }
    return null;
  }

  private scaleKey(joint: string, scale: Record<string, number>): string {
    const [kind, side] = joint.split('_');
    const names = kind === 'neck' ? ['head'] : kind === 'shoulder' ? [`arm_${side}`] : kind === 'wrist' ? [`arm_${side}`, `hand_${side}`] : [`leg_${side}`];
    return names.map(n => (scale[n] ?? 1).toFixed(4)).join(',');
  }

  private evalRigid(joint: string, pick: JointPick, scale: Record<string, number>, phase: Attempt['phase'], scaleName: string): JointReport | null {
    const key = `${joint}|${this.scaleKey(joint, scale)}|${pick.child[0].toFixed(1)},${pick.child[1].toFixed(1)}|${pick.parent[0].toFixed(1)},${pick.parent[1].toFixed(1)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const inp = this.rigidInput(joint, pick, scale);
    if (!inp) return null;
    const rep = checkRigidJoint(inp);
    this.cache.set(key, rep);
    this.log({ phase, scale: scaleName, joint, child: [r1(pick.child[0]), r1(pick.child[1])], parent: [r1(pick.parent[0]), r1(pick.parent[1])], cue: pick.cue, score: rep.score, fails: rep.fails });
    return rep;
  }

  /** 한 관절의 후보를 모두 검수하고, 합격한 것이 없으면 둘레를 조금씩 옮겨 본다. */
  private pool(joint: string, scale: Record<string, number>, scaleName: string): Evaluated[] {
    const pk = `${this.scaleKey(joint, scale)}|${joint}`;
    const have = this.pools.get(pk);
    if (have) return have;
    const o = jointOptions(this.opt.analysis, scale);
    const [kind, side] = joint.split('_') as [string, Side | undefined];
    const list: JointPick[] = kind === 'neck' ? o.neck : ((o as unknown as Record<string, Partial<Record<Side, JointPick[]>>>)[kind]?.[side!] ?? []);
    const out: Evaluated[] = [];
    for (const pick of list) { const report = this.evalRigid(joint, pick, scale, 'candidate', scaleName); if (report) out.push({ pick, report }); }
    out.sort((x, y) => y.report.score - x.report.score);
    // 재시도: 합격한 후보가 없을 때, 점수가 좋은 두 후보에서 출발해 축점과 소켓을 조금씩 옮긴다.
    if (out.length && !out.some(e => e.report.pass)) {
      let budget = this.opt.maxRefine;
      const starts = out.slice(0, 2);
      for (const st of starts) {
        let cur = st;
        const w = this.rigidInput(joint, st.pick, scale)!.width;
        for (const frac of [0.12, 0.06, 0.03]) {
          let improved = true, stall = 0;
          while (improved && budget > 0 && !cur.report.pass && stall < 3) {
            improved = false;
            let best = cur;
            for (const [who, dx, dy] of [['parent', 1, 0], ['parent', -1, 0], ['parent', 0, 1], ['parent', 0, -1], ['child', 1, 0], ['child', -1, 0], ['child', 0, 1], ['child', 0, -1]] as Array<['parent' | 'child', number, number]>) {
              if (budget-- <= 0) break;
              const d = w * frac;
              const pick: JointPick = {
                child: who === 'child' ? [cur.pick.child[0] + dx * d, cur.pick.child[1] + dy * d] : cur.pick.child,
                parent: who === 'parent' ? [cur.pick.parent[0] + dx * d, cur.pick.parent[1] + dy * d] : cur.pick.parent,
                cue: cur.pick.cue.includes('재시도') ? cur.pick.cue : `${cur.pick.cue} (재시도로 옮김)`, prior: cur.pick.prior * 0.97,
              };
              const report = this.evalRigid(joint, pick, scale, 'refine', scaleName);
              if (report && report.score > best.report.score + 0.05) best = { pick, report };
            }
            if (best !== cur) { cur = best; improved = true; out.push(best); } else stall++;
          }
        }
      }
      out.sort((x, y) => y.report.score - x.report.score);
    }
    this.pools.set(pk, out);
    return out;
  }

  private pickRigid(joint: string, scale: Record<string, number>, scaleName: string, preset: Preset): Evaluated | undefined {
    const pool = this.pool(joint, scale, scaleName);
    if (!pool.length) return undefined;
    const passing = pool.filter(e => e.report.pass);
    if (!passing.length || preset === 'balanced') return pool[0];
    if (preset === 'tight') return [...passing].sort((a, b) => (b.report.depth ?? 0) - (a.report.depth ?? 0) || b.report.score - a.report.score)[0];
    return [...passing].sort((a, b) => b.pick.prior - a.pick.prior || b.report.score - a.report.score)[0];
  }

  /** 좌우 한 쌍의 관절은 같은 종류의 자리(같은 단서)를 쓰게 고른다. 그래야 좌우 뼈 길이가 같아진다. */
  private pickPair(kind: string, scale: Record<string, number>, scaleName: string, preset: Preset): Partial<Record<Side, Evaluated>> {
    const pr = this.pool(`${kind}_R`, scale, scaleName), pl = this.pool(`${kind}_L`, scale, scaleName);
    const solo = (side: Side): Evaluated | undefined => this.pickRigid(`${kind}_${side}`, scale, scaleName, preset);
    if (!pr.length || !pl.length) return { R: solo('R'), L: solo('L') };
    const label = (e: Evaluated): string => e.pick.cue.replace(' (재시도로 옮김)', '');
    const key = (e: Evaluated): number => preset === 'balanced' ? e.report.score
      : preset === 'tight' ? (e.report.pass ? 1000 : 0) + (e.report.depth ?? 0) * 100 + e.report.score / 100
      : (e.report.pass ? 1000 : 0) + e.pick.prior * 100 + e.report.score / 100;
    const best = (pool: Evaluated[], lb: string): Evaluated | undefined => pool.filter(e => label(e) === lb).sort((a, b) => key(b) - key(a))[0];
    let out: Partial<Record<Side, Evaluated>> | null = null, top = -1e9;
    for (const lb of new Set(pr.map(label))) {
      const r = best(pr, lb), l = best(pl, lb);
      if (!r || !l) continue;
      const v = key(r) + key(l);
      if (v > top) { top = v; out = { R: r, L: l }; }
    }
    return out ?? { R: solo('R'), L: solo('L') };
  }

  private pickBend(list: BendPick[] | undefined, preset: Preset): BendPick | undefined {
    if (!list || !list.length) return undefined;
    if (preset === 'balanced') return list[0];
    if (preset === 'cue') return list.find(b => /폭|꺾이는|잘록/.test(b.cue)) ?? list[0];
    return list.find(b => b.cue.startsWith('해부 비율') && !/위|아래/.test(b.cue)) ?? list.find(b => b.cue.includes('해부 비율')) ?? list[0];
  }

  /** 한 가지 조합으로 리그를 만들고 검수한다. */
  private compose(v: Variant, scale: Record<string, number>): SolvedRig | null {
    const a = this.opt.analysis;
    const o = jointOptions(a, scale);
    const choice: RigChoice = { shoulder: {}, wrist: {}, hip: {}, elbow: {}, knee: {}, ankle: {}, scale: { ...scale }, blend: { elbow: 0.55, knee: 0.55, ankle: 0.4, waist: 0.12 } };
    const rigidReports = new Map<string, JointReport>();
    const take = (joint: string): JointPick | undefined => {
      const e = this.pickRigid(joint, scale, v.scale, v.preset);
      if (e) rigidReports.set(joint, e.report);
      return e?.pick;
    };
    choice.neck = take('neck');
    for (const kind of ['shoulder', 'wrist', 'hip'] as const) {
      const pair = this.pickPair(kind, scale, v.scale, v.preset);
      for (const side of SIDES) { const e = pair[side]; if (e) { choice[kind][side] = e.pick; rigidReports.set(`${kind}_${side}`, e.report); } }
    }
    for (const side of SIDES) {
      const el = this.pickBend(o.elbow[side], v.preset); if (el) choice.elbow[side] = el;
      const kn = this.pickBend(o.knee[side], v.preset); if (kn) choice.knee[side] = kn;
      const an = this.pickBend(o.ankle[side], v.preset); if (an) choice.ankle[side] = an;
    }
    this.symmetrise(choice, v.scale);

    // 굽는 관절: 웨이트가 섞이는 폭을 바꿔 가며 찌그러짐과 뒤집힘이 가장 적은 값을 고른다.
    let built: Built = assemble(a, choice, this.opt.placements, this.opt.name);
    let meshReports: JointReport[] = this.meshReports(built);
    for (const kind of ['elbow', 'knee', 'ankle'] as const) {
      const bad = (reps: JointReport[]): number => reps.filter(r => r.joint.startsWith(kind)).reduce((s, r) => s + (r.pass ? 0 : 1) * 10 + r.items.flipped.value + r.items.deform.value, 0);
      if (!meshReports.some(r => r.joint.startsWith(kind) && !r.pass)) continue;
      let bestBlend = choice.blend[kind], bestBad = bad(meshReports);
      for (const f of [0.7, 0.9, 1.15, 1.45, 0.42]) {
        const trial: RigChoice = { ...choice, blend: { ...choice.blend, [kind]: f } };
        const tb = assemble(a, trial, this.opt.placements, this.opt.name);
        const reps = this.meshReports(tb);
        const score = bad(reps);
        for (const r of reps.filter(x => x.joint.startsWith(kind))) this.log({ phase: 'blend', scale: v.scale, joint: r.joint, cue: r.cue, score: r.score, fails: r.fails, note: `웨이트가 섞이는 폭 ${f} (관절 폭 대비)` });
        if (score < bestBad - 1e-6) { bestBad = score; bestBlend = f; }
        if (!reps.some(r => r.joint.startsWith(kind) && !r.pass)) break;
      }
      choice.blend[kind] = bestBlend;
      built = assemble(a, choice, this.opt.placements, this.opt.name);
      meshReports = this.meshReports(built);
    }
    const joints: JointReport[] = built.joints.map(j => (j.kind === 'rigid' ? rigidReports.get(j.name) : meshReports.find(m => m.joint === j.name))).filter((r): r is JointReport => !!r);
    const global = this.globalChecks(built, choice);
    const wsum = joints.reduce((s, j) => s + (j.kind === 'rigid' ? 1 : 0.6), 0) || 1;
    let score = joints.reduce((s, j) => s + j.score * (j.kind === 'rigid' ? 1 : 0.6), 0) / wsum;
    for (const g of global) if (!g.pass && g.kind === 'fail') score -= g.key === 'structure' || g.key === 'mesh' ? 30 : 4;
    const pass = joints.every(j => j.pass) && global.every(g => g.pass || g.kind === 'info');
    return { variant: v, choice, built, joints, global, score: Math.max(0, Math.round(score * 10) / 10), pass, summary: '', diff: '' };
  }

  /** 좌우의 굽는 자리를 같은 비율로 맞춘다. */
  private symmetrise(choice: RigChoice, scaleName: string): void {
    const a = this.opt.analysis;
    const frac = (p: Profile, t: number, t0: number, t1: number): number => (t - t0) / Math.max(1, t1 - t0);
    for (const kind of ['elbow', 'knee'] as const) {
      const info: Array<{ side: Side; p: Profile; t0: number; t1: number; f: number; prior: number }> = [];
      for (const side of SIDES) {
        const bend = choice[kind][side];
        const lm = kind === 'elbow' ? a.arm[side] : a.leg[side];
        const prox = kind === 'elbow' ? choice.shoulder[side] : choice.hip[side];
        if (!bend || !lm || !prox) continue;
        const t0 = profileCoords(lm.profile, prox.child[0], prox.child[1])[0];
        let t1: number;
        if (kind === 'elbow') {
          const wr = choice.wrist[side];
          t1 = (wr ? profileCoords(lm.profile, wr.parent[0], wr.parent[1])[0] : lm.profile.L - 1) + (a.hand[side]?.stubLength ?? 0) * 0.45;
        } else t1 = choice.ankle[side]?.t ?? lm.profile.L * 0.8;
        info.push({ side, p: lm.profile, t0, t1, f: frac(lm.profile, bend.t, t0, t1), prior: bend.prior });
      }
      if (info.length !== 2 || Math.abs(info[0].f - info[1].f) <= 0.03) continue;
      const wsum = info[0].prior + info[1].prior;
      const f = (info[0].f * info[0].prior + info[1].f * info[1].prior) / wsum;
      for (const it of info) {
        const t = it.t0 + f * (it.t1 - it.t0);
        const [x, y] = profilePoint(it.p, t);
        const old = choice[kind][it.side]!;
        choice[kind][it.side] = { t, x, y, cue: `${old.cue} (좌우 같은 비율로 맞춤)`, prior: old.prior };
        this.log({ phase: 'symmetry', scale: scaleName, joint: `${kind}_${it.side}`, cue: old.cue, score: 0, fails: [], note: `굽는 자리를 길이의 ${(it.f * 100).toFixed(0)}%에서 ${(f * 100).toFixed(0)}%로 옮김` });
      }
    }
  }

  private meshReports(built: Built): JointReport[] {
    const player = new RigPlayer(built.rig);
    const out: JointReport[] = [];
    for (const j of built.joints) {
      if (j.kind !== 'mesh') continue;
      const part = built.rig.parts.find(p => p.name === j.childPart);
      if (!part) continue;
      const bent = sampleAngles(j.range, 4).filter(d => Math.abs(d) > 1).map(d => player.skin(part, player.world({ rot: { [j.bone]: d } })));
      out.push(checkMeshJoint(j.name, part.vertices, bent, part.triangles, j.x, j.y, j.width, j.prior, j.cue, built.triFill.get(part.name)));
    }
    return out;
  }

  private globalChecks(built: Built, choice: RigChoice): GlobalItem[] {
    const a = this.opt.analysis, rig = built.rig;
    const items: GlobalItem[] = [];
    // 구조.
    let structOk = true, structDetail = `뼈 ${rig.bones.length}개, 파츠 ${rig.parts.length}개`;
    let player: RigPlayer | null = null;
    try { player = new RigPlayer(rig); } catch (e) { structOk = false; structDetail = (e as Error).message; }
    const roots = rig.bones.filter(b => b.parent === null).length;
    if (roots !== 1) { structOk = false; structDetail = `뿌리 뼈가 ${roots}개예요.`; }
    items.push({ key: 'structure', label: '뼈 구조', value: structOk ? '통과' : '실패', pass: structOk, kind: 'fail', detail: structDetail });
    // 메시.
    let badW = 0, badT = 0;
    for (const p of rig.parts) {
      for (const w of p.weights) { let s = 0; for (let k = 1; k < w.length; k += 2) s += w[k]; if (Math.abs(s - 1) > 0.002) badW++; for (let k = 0; k < w.length; k += 2) if (w[k] < 0 || w[k] >= rig.bones.length) badW++; }
      for (let i = 0; i < p.triangles.length; i += 3) {
        const A = p.triangles[i] * 2, B = p.triangles[i + 1] * 2, C = p.triangles[i + 2] * 2;
        const s = (p.vertices[B] - p.vertices[A]) * (p.vertices[C + 1] - p.vertices[A + 1]) - (p.vertices[C] - p.vertices[A]) * (p.vertices[B + 1] - p.vertices[A + 1]);
        if (Math.abs(s) < 1e-6) badT++;
      }
    }
    items.push({ key: 'mesh', label: '메시와 웨이트', value: badW + badT === 0 ? '통과' : `문제 ${badW + badT}곳`, pass: badW + badT === 0, kind: 'fail', detail: `웨이트 합이 1이 아닌 정점 ${badW}개, 넓이가 없는 삼각형 ${badT}개` });
    if (!player) return items;
    const rest = player.restWorld;
    const len = (b: string): number => rig.bones.find(x => x.name === b)?.len ?? 0;
    // 길이 비율.
    const ratios: string[] = []; let ratioOk = true;
    for (const side of SIDES) {
      if (len(`arm_${side}_up`) && len(`arm_${side}_lo`)) {
        const lo = len(`arm_${side}_lo`) + (a.hand[side]?.stubLength ?? 0) * 0.45 * (choice.scale[`hand_${side}`] ?? 1);
        const r = len(`arm_${side}_up`) / lo; ratios.push(`팔 ${side} ${r.toFixed(2)}`); if (r < 0.7 || r > 1.4) ratioOk = false;
      }
      if (len(`leg_${side}_up`) && len(`leg_${side}_lo`)) {
        const r = len(`leg_${side}_up`) / len(`leg_${side}_lo`); ratios.push(`다리 ${side} ${r.toFixed(2)}`); if (r < 0.75 || r > 1.35) ratioOk = false;
      }
    }
    if (ratios.length) items.push({ key: 'ratio', label: '길이 비율 (위:아래)', value: ratios.join(', '), pass: ratioOk, kind: 'fail', code: 'LENGTH_RATIO', detail: '위팔:아래팔은 0.7~1.4, 허벅지:정강이는 0.75~1.35 안이어야 해요.' });
    // 좌우 대칭.
    const sym: string[] = []; let symOk = true; const art: string[] = [];
    for (const [up, lo, label] of [['arm_R_up', 'arm_L_up', '위팔'], ['arm_R_lo', 'arm_L_lo', '아래팔'], ['leg_R_up', 'leg_L_up', '허벅지'], ['leg_R_lo', 'leg_L_lo', '정강이']] as Array<[string, string, string]>) {
      const x = len(up), y = len(lo);
      if (!x || !y) continue;
      const d = Math.abs(x - y) / Math.max(x, y);
      sym.push(`${label} ${(d * 100).toFixed(1)}%`);
      if (d > SYMMETRY_LIMIT) {
        // 파츠 자체의 길이가 그만큼 다르면 그림에서 온 차이다.
        const limb = label.includes('팔') ? a.arm : a.leg;
        const sR = (choice.scale[`${label.includes('팔') ? 'arm' : 'leg'}_R`] ?? 1), sL = (choice.scale[`${label.includes('팔') ? 'arm' : 'leg'}_L`] ?? 1);
        const pr = (limb.R?.profile.L ?? 0) * sR, pl = (limb.L?.profile.L ?? 0) * sL;
        const drawn = pr && pl ? Math.abs(pr - pl) / Math.max(pr, pl) : 0;
        if (drawn > 0.03 && d < drawn + 0.04) art.push(label); else symOk = false;
      }
    }
    if (sym.length) items.push({
      key: 'symmetry', label: '좌우 뼈 길이 차', value: sym.join(', '), pass: symOk, kind: 'fail', code: 'ASYMMETRY',
      detail: art.length ? `${art.join(', ')}은 파츠 그림의 길이가 좌우로 달라서 생긴 차이예요 (3/4 옆모습의 먼 쪽). 합격선은 5%예요.` : '합격선은 5%예요. 손으로 그린 좌우 파츠는 몇 px씩 달라서 그보다 좁게 잡지 않아요.',
    });
    // 두 발 높이.
    const sR = built.soles.R, sL = built.soles.L;
    if (sR !== undefined && sL !== undefined) {
      const legLen = (len('leg_R_up') + len('leg_R_lo')) || 1;
      const d = Math.abs(sR - sL);
      items.push({ key: 'feet', label: '두 발 높이 차', value: `${d.toFixed(0)}px (다리 길이의 ${(d / legLen * 100).toFixed(1)}%)`, pass: d / legLen <= 0.02, kind: 'info', code: 'FEET_NOT_LEVEL', detail: '3/4 옆모습 그림은 먼 쪽 발이 높게 그려지는 것이 보통이에요. 옆에서 보는 게임이면 발 높이를 맞춘 안을 쓰세요.' });
    }
    // 균형: 무게중심이 두 발 사이에 있는지.
    let mx = 0, m = 0;
    for (const p of rig.parts) { const piece = built.pieces.get(p.name)!, xf = built.xf.get(p.name)!; const [x] = xfApply(xf, piece.cx, piece.cy); const w = piece.area * xf.s * xf.s; mx += x * w; m += w; }
    const feetX: number[] = [];
    for (const side of SIDES) { const ll = a.leg[side], xf = built.xf.get(`leg_${side}`); if (ll?.foot && xf) { feetX.push(xfApply(xf, ll.foot.heel[0], ll.foot.heel[1])[0], xfApply(xf, ll.foot.toe[0], ll.foot.toe[1])[0]); } }
    if (m && feetX.length) {
      const cx = mx / m, lo = Math.min(...feetX), hi = Math.max(...feetX), tol = (hi - lo) * 0.1;
      items.push({ key: 'balance', label: '무게중심', value: `발 범위 ${lo.toFixed(0)}~${hi.toFixed(0)}, 중심 ${cx.toFixed(0)}`, pass: cx >= lo - tol && cx <= hi + tol, kind: 'fail', code: 'OFF_BALANCE', detail: '기본 자세에서 몸의 무게중심이 두 발 사이에 있어야 해요.' });
    }
    // 미리보기 동작이 가동 범위 안인지.
    let viol = 0; const which = new Set<string>();
    for (const clip of previewClips(rig, player)) for (const f of clip.frames) for (const vv of player.limitViolations(f)) { viol++; which.add(vv.bone); }
    items.push({ key: 'limits', label: '가동 범위 위반', value: `${viol}건`, pass: viol === 0, kind: 'fail', code: 'LIMIT_VIOLATION', detail: viol ? `범위를 넘은 뼈: ${[...which].join(', ')}` : '미리보기 동작의 모든 프레임이 범위 안이에요. 손목은 45도, 팔꿈치와 무릎은 반대로 꺾이지 않게 막혀 있어요.' });
    // 몸 비율 (알림).
    const headL = len('head');
    if (headL) {
      const h = -rig.bounds.y0;
      items.push({ key: 'proportion', label: '몸 비율', value: `${(h / headL).toFixed(1)}등신`, pass: h / headL >= 1.8 && h / headL <= 9, kind: 'info', detail: '키를 머리 길이로 나눈 값이에요. 그림체에 따라 달라서 알림만 해요.' });
    }
    // 기준 그림과 닮음.
    if (this.opt.refCentres) {
      const torso = a.parts.get('torso')!;
      const tlen = torso.feats.length;
      const errs: string[] = []; let sum = 0, n = 0;
      const tx = built.xf.get('torso')!;
      const [tcx, tcy] = xfApply(tx, torso.piece.cx, torso.piece.cy);
      for (const [name, c] of Object.entries(this.opt.refCentres)) {
        const xf = built.xf.get(name), piece = built.pieces.get(name);
        if (!xf || !piece || name === 'torso') continue;
        const [x, y] = xfApply(xf, piece.cx, piece.cy);
        const e = Math.hypot((x - tcx) - (c[0] - torso.piece.cx), (y - tcy) - (c[1] - torso.piece.cy)) / tlen;
        errs.push(`${name} ${(e * 100).toFixed(0)}%`); sum += Math.min(1, e / 0.5); n++;
      }
      if (n) {
        const sim = 1 - sum / n;
        items.push({ key: 'reference', label: '기준 그림과 닮음', value: sim.toFixed(2), pass: sim >= 0.8, kind: 'info', detail: `기준 그림에서 찾은 파츠 중심과의 거리 (몸통 길이 대비): ${errs.join(', ')}. 기준 그림은 자세가 달라서 알림만 해요.` });
      }
    }
    // 소품을 붙일 곳: 어림으로 붙였거나 붙이지 못한 소품이 있으면 합격이 아니다.
    const open = [...(this.opt.attachOpen ?? [])];
    // 자리 찾기가 놓쳤더라도, 리그에 들어가지 못한 소품이 있으면 여기서 한 번 더 막는다.
    for (const u of built.unplaced) {
      if (this.opt.analysis.parts.get(u)?.named.role !== 'prop' || (this.opt.dropped ?? []).includes(u) || open.some(o => o.startsWith(`${u}:`))) continue;
      open.push(`${u}: 붙일 곳이 없어 리그에 들어가지 못했어요.`);
    }
    if (open.length) items.push({ key: 'attach', label: '소품을 붙일 곳', value: `확인 안 됨 ${open.length}건`, pass: false, kind: 'fail', code: 'ATTACH_UNSURE', detail: `${open.join(' / ')} answers.json의 attach에 붙는 곳을 적으면 확인됨으로 바뀌어요.` });
    // 사전 검수의 경고: 그림을 보고 답하기 전에는 합격이 아니다.
    const review = this.opt.reviewOpen ?? [];
    if (review.length) items.push({ key: 'review', label: '눈으로 확인할 경고', value: `답 없음 ${review.length}건`, pass: false, kind: 'fail', code: 'REVIEW_NEEDED', detail: `${review.join(' / ')} questions.json의 질문에 답하면 합격을 가릴 수 있어요.` });
    // 눈 확인.
    const eye = this.opt.eye;
    if (eye.failed.length) items.push({ key: 'eye', label: '눈 확인', value: `문제 ${eye.failed.length}건`, pass: false, kind: 'fail', code: 'EYE_CHECK_FAILED', detail: eye.failed.join(' / ') });
    else if (eye.pending) items.push({ key: 'eye', label: '눈 확인', value: `확인 안 됨 ${eye.pending}건`, pass: false, kind: 'info', code: 'EYE_CHECK_PENDING', detail: 'questions.json의 그림을 보고 answers.json의 checks에 답을 적으면 확인됨으로 바뀌어요.' });
    else items.push({ key: 'eye', label: '눈 확인', value: '문제 없음', pass: true, kind: 'info', detail: '비서가 답한 눈 확인 항목에 문제가 없어요.' });
    return items;
  }

  /** 두 발 높이를 맞추도록 짧은 쪽 다리 배율을 키운 배율 묶음. 바꿀 것이 없으면 null. */
  private levelScale(base: SolvedRig): Record<string, number> | null {
    const a = this.opt.analysis, scale = base.choice.scale;
    const sR = base.built.soles.R, sL = base.built.soles.L;
    if (sR === undefined || sL === undefined || Math.abs(sR - sL) < 2) return null;
    const short: Side = sR < sL ? 'R' : 'L'; // 발바닥이 더 위에 있는 쪽
    const ll = a.leg[short], hp = base.choice.hip[short];
    if (!ll?.foot || !hp) return null;
    const s0 = scale[`leg_${short}`] ?? 1;
    const drop = (ll.foot.soleY - hp.child[1]) * s0;
    const s1 = s0 * (drop + Math.abs(sR - sL)) / drop;
    if (s1 / s0 > 1.2) return null;
    return { ...scale, [`leg_${short}`]: Math.round(s1 * 10000) / 10000 };
  }

  /** 기준 그림에서 잰 손의 배율 (몸통이 1). 한 사람의 두 손은 같은 크기라, 둘 다 찾았으면 가운데 값이고 하나만 찾았으면 그 값이다. 못 찾았거나, 두 값이 11% 넘게 달라 엉뚱한 것을 찾은 듯하면 null. */
  private handRef(): number | null {
    const seen = SIDES.map(s => this.opt.refScales?.[`hand_${s}`]).filter((m): m is { score: number; scale: number } => !!m && m.score >= HAND_REF_SCORE);
    if (seen.length === 2 && Math.max(seen[0].scale, seen[1].scale) / Math.min(seen[0].scale, seen[1].scale) > HAND_PAIR_RATIO) return null;
    return seen.length ? seen.reduce((s, m) => s + m.scale, 0) / seen.length : null;
  }

  /**
   * 손 크기를 정한다. 기준 그림에서 손을 찾았으면 그 크기, 못 찾았고 손목 양쪽이 다 살색이면 폭이 같아지게, 소매 끝이면 그려진 그대로.
   * 폭만 보고 맞추면 소매가 넓거나 손목이 가늘게 그려진 손이 몸보다 커진다. 기준 그림을 따른 손의 폭 차이는 적어만 둔다 (다5는 알림).
   */
  private fitWidths(scale: Record<string, number>, scaleName: string): { scale: Record<string, number>; why: string } {
    const a = this.opt.analysis, out = { ...scale }, why = new Set<string>(), ref = this.handRef();
    for (const side of SIDES) {
      const al = a.arm[side], hd = a.hand[side], name = `hand_${side}`;
      if (!al || !hd || a.shared.has(name)) continue;
      const wp = al.distalWidth * (out[`arm_${side}`] ?? 1), s0 = out[name] ?? 1, wc = hd.wristWidth * s0, off = Math.abs(wp - wc) / Math.max(wp, wc);
      const log = (note: string): void => this.log({ phase: 'refine', scale: scaleName, joint: `wrist_${side}`, cue: '손 크기', score: 0, fails: [], note });
      let s1 = s0, because = '';
      if (ref !== null) { s1 = Math.abs(ref / s0 - 1) <= HAND_REF_STEP ? s0 : ref; because = `기준 그림의 손이 몸에 견줘 ${ref.toFixed(2)}배라`; why.add(`손 크기는 기준 그림을 따라 ${s1.toFixed(2)}배`); }
      else if (off <= 0.08) continue;
      else if (this.sleeve(side)) { why.add('소매 끝이라 손 크기는 그려진 그대로'); log(`팔 끝(${wp.toFixed(0)}px)과 손목(${wc.toFixed(0)}px)의 폭이 다르지만 소매라서 손 크기를 바꾸지 않음`); continue; }
      else { s1 = Math.max(s0 * 0.75, Math.min(s0 * 1.3, s0 * wp / wc)); because = `손목 폭 ${wc.toFixed(0)}px와 팔 끝 폭 ${wp.toFixed(0)}px가 달라`; why.add(`손 크기는 손목 폭에 맞춰 ${s1.toFixed(2)}배`); }
      if (Math.abs(s1 - s0) >= 0.005) { out[name] = Math.round(s1 * 1000) / 1000; log(`${because} 손 크기를 ${s0.toFixed(2)}배에서 ${s1.toFixed(2)}배로 바꿈`); }
      const left = Math.abs(wp - hd.wristWidth * s1) / Math.max(wp, hd.wristWidth * s1);
      if (ref !== null && left > 0.08) log(`손목과 팔 끝의 폭이 ${(left * 100).toFixed(0)}% 다름 (알림. 기준 그림의 크기를 따라 그대로 둠)`);
    }
    // 한 장을 양쪽에 같이 쓰는 손은 원본 쪽 배율을 따른다.
    for (const [alias, src] of a.shared) if (/^hand_/.test(alias) && out[src] !== undefined) out[alias] = out[src];
    return { scale: out, why: [...why].join(', ') };
  }

  /** 팔 끝이 소매인지: 살색을 알고, 팔 끝이나 손목 끝의 절반 넘게가 살색이 아니다. */
  private sleeve(side: Side): boolean {
    const a = this.opt.analysis, arm = a.parts.get(`arm_${side}`), hand = a.parts.get(`hand_${side}`), al = a.arm[side], hd = a.hand[side], ref = this.opt.skin;
    if (!ref || !arm || !hand || !al || !hd) return false;
    return endSkin(arm.piece, [al.profile.ux, al.profile.uy], al.distalWidth, ref) < 0.5 || endSkin(hand.piece, [-hd.dir[0], -hd.dir[1]], hd.wristWidth, ref) < 0.5;
  }

  solve(): SolveResult {
    const rigs: SolvedRig[] = [];
    for (const [name, raw] of Object.entries(this.opt.scaleSets)) {
      const { scale, why } = this.fitWidths(raw, name);
      if (why) this.opt.scaleNotes[name] = `${this.opt.scaleNotes[name] ?? name}, ${why}`;
      for (const preset of ['balanced', 'tight', 'cue'] as Preset[]) {
        this.opt.progress?.(`조합 검수: 배율 ${name}, 관절 ${preset}`);
        const r = this.compose({ scale: name, preset, feet: 'drawn' }, scale);
        if (!r) continue;
        rigs.push(r);
        // 두 발 높이를 맞춘 안: 맞을 때까지 두 번까지 다시 맞춘다.
        let lv = this.levelScale(r), leveled: SolvedRig | null = null;
        for (let k = 0; k < 2 && lv; k++) {
          leveled = this.compose({ scale: name, preset, feet: 'level' }, lv);
          if (!leveled) break;
          const d = Math.abs((leveled.built.soles.R ?? 0) - (leveled.built.soles.L ?? 0));
          if (d < 2.5) break;
          lv = this.levelScale(leveled);
        }
        if (leveled) rigs.push(leveled);
      }
    }
    // 서로 충분히 다른 상위 3개.
    rigs.sort((x, y) => (Number(y.pass) - Number(x.pass)) || y.score - x.score);
    const picked: SolvedRig[] = [];
    // 먼저 뚜렷이 다른 것만 고르고, 3안이 안 차면 조금이라도 다른 것으로 채운다.
    for (const minDist of [0.012, 0.004, 0.0005]) {
      for (const r of rigs) {
        if (picked.length >= 3) break;
        if (!picked.includes(r) && picked.every(p => rigDistance(p, r) > minDist)) picked.push(r);
      }
    }
    picked.sort((x, y) => (Number(y.pass) - Number(x.pass)) || y.score - x.score);
    picked.forEach((r, i) => { r.summary = this.describe(r); r.diff = i === 0 ? '' : describeDiff(picked[0], r); });
    return { rigs: picked, considered: rigs.length, attempts: this.attempts, partsLimits: this.partsLimits(picked) };
  }

  private describe(r: SolvedRig): string {
    const scaleNote = this.opt.scaleNotes[r.variant.scale] ?? r.variant.scale;
    const preset = r.variant.preset === 'balanced' ? '검수 점수가 가장 높은 관절 자리' : r.variant.preset === 'tight' ? '합격한 자리 가운데 가장 깊이 겹친 관절 자리' : '합격한 자리 가운데 그림 단서를 가장 따른 관절 자리';
    const feet = r.variant.feet === 'level' ? ', 두 발 높이를 맞춤' : '';
    return `${scaleNote}, ${preset}${feet}`;
  }

  /** 고른 안에서 떨어진 항목이, 그 관절의 모든 시도에서 똑같이 떨어졌다면 그림 한계로 분류한다. */
  private partsLimits(picked: SolvedRig[]): PartsLimit[] {
    const out: PartsLimit[] = [];
    const seen = new Set<string>();
    for (const r of picked) for (const j of r.joints) {
      if (j.kind !== 'rigid' || j.pass) continue;
      const scale = r.choice.scale;
      const pool = this.pools.get(`${this.scaleKey(j.joint, scale)}|${j.joint}`) ?? [];
      for (const [key, it] of Object.entries(j.items)) {
        if (it.pass || it.skipped) continue;
        const all = pool.map(e => e.report.items[key]).filter(x => x && !x.skipped);
        if (!all.length || all.some(x => x.pass)) continue;
        const k = `${j.joint}|${it.code}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ joint: j.joint, code: it.code, item: key, best: Math.min(...all.map(x => x.value)), limit: it.limit, scale: r.variant.scale, attempts: all.length });
      }
      // 항목은 번갈아 떨어졌지만 합격한 시도가 하나도 없는 관절: 가장 크게 넘은 항목으로 분류한다.
      if (!out.some(o => o.joint === j.joint) && pool.length && pool.every(e => !e.report.pass)) {
        const worst = Object.entries(j.items).filter(([, it]) => !it.pass && !it.skipped).sort((x, y) => y[1].value / Math.max(1e-9, y[1].limit) - x[1].value / Math.max(1e-9, x[1].limit))[0];
        if (worst && !seen.has(`${j.joint}|${worst[1].code}`)) {
          seen.add(`${j.joint}|${worst[1].code}`);
          const all = pool.map(e => e.report.items[worst[0]]).filter(x => x && !x.skipped);
          void all;
          out.push({ joint: j.joint, code: worst[1].code, item: worst[0], best: worst[1].value, limit: worst[1].limit, scale: r.variant.scale, attempts: pool.length, mixed: true });
        }
      }
    }
    return out;
  }
}

/** 두 안이 얼마나 다른지: 관절 자리 차이(키 대비)와 배율 차이 가운데 큰 값. */
export function rigDistance(a: SolvedRig, b: SolvedRig): number {
  const h = Math.max(1, -a.built.rig.bounds.y0);
  let d = 0;
  for (const ja of a.built.joints) {
    const jb = b.built.joints.find(j => j.name === ja.name);
    if (!jb) continue;
    d = Math.max(d, Math.hypot(ja.x - jb.x, ja.y - jb.y) / h);
  }
  for (const k of new Set([...Object.keys(a.choice.scale), ...Object.keys(b.choice.scale)])) d = Math.max(d, Math.abs((a.choice.scale[k] ?? 1) - (b.choice.scale[k] ?? 1)));
  return d;
}

const JOINT_KO: Record<string, string> = { neck: '목', shoulder: '어깨', elbow: '팔꿈치', wrist: '손목', hip: '고관절', knee: '무릎', ankle: '발목' };
const PART_KO: Record<string, string> = { head: '머리', arm: '팔', hand: '손', leg: '다리' };
export function jointKo(name: string): string {
  const [k, s] = name.split('_');
  return `${s === 'R' ? '앞쪽 ' : s === 'L' ? '뒤쪽 ' : ''}${JOINT_KO[k] ?? k}`;
}
export function partKo(name: string): string {
  const [k, s] = name.split('_');
  if (name === 'hair_front') return '앞머리';
  if (name === 'hair_back') return '뒷머리';
  if (name === 'torso') return '몸통';
  return `${s === 'R' ? '앞쪽 ' : s === 'L' ? '뒤쪽 ' : ''}${PART_KO[k] ?? name}`;
}

/** 1위 안과 무엇이 다른지 한 줄로. */
export function describeDiff(best: SolvedRig, other: SolvedRig): string {
  const parts: Array<{ w: number; text: string }> = [];
  const h = Math.max(1, -best.built.rig.bounds.y0);
  for (const k of new Set([...Object.keys(best.choice.scale), ...Object.keys(other.choice.scale)])) {
    const a = best.choice.scale[k] ?? 1, b = other.choice.scale[k] ?? 1;
    if (Math.abs(a - b) >= 0.02) parts.push({ w: Math.abs(a - b) * 3, text: `${partKo(k)} 크기가 ${b > a ? '+' : ''}${((b / a - 1) * 100).toFixed(0)}%` });
  }
  // 몸 전체가 같이 옮겨진 것은 빼고, 부모 관절(없으면 몸통)에 대한 상대 이동만 본다.
  const CHAIN: Record<string, string | null> = { neck: null, shoulder: null, hip: null, elbow: 'shoulder', wrist: 'elbow', knee: 'hip', ankle: 'knee' };
  const tb = best.built.xf.get('torso'), to = other.built.xf.get('torso');
  const base: [number, number] = tb && to ? [to.tx - tb.tx, to.ty - tb.ty] : [0, 0];
  const disp = (name: string): [number, number] | null => {
    const jo = other.built.joints.find(j => j.name === name), jb = best.built.joints.find(j => j.name === name);
    return jo && jb ? [jo.x - jb.x, jo.y - jb.y] : null;
  };
  for (const jo of other.built.joints) {
    const d0 = disp(jo.name);
    if (!d0) continue;
    const [kind, side] = jo.name.split('_');
    const parent = CHAIN[kind] ? disp(`${CHAIN[kind]}_${side}`) : null;
    const ref = parent ?? base;
    const dx = d0[0] - ref[0], dy = d0[1] - ref[1], d = Math.hypot(dx, dy);
    if (d / h < 0.012) continue;
    const dir = Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? '아래' : '위') : (dx > 0 ? '오른쪽' : '왼쪽');
    parts.push({ w: d / h, text: `${iGa(jointKo(jo.name))} ${d.toFixed(0)}px ${dir}` });
  }
  const sb = best.joints.reduce((m, j) => Math.min(m, j.score), 100), so = other.joints.reduce((m, j) => Math.min(m, j.score), 100);
  const top = parts.sort((x, y) => y.w - x.w).slice(0, 3).map(p => p.text);
  if (!top.length) return '관절 자리는 거의 같고 웨이트 폭만 달라요.';
  const fails = (r: SolvedRig): number => r.joints.filter(j => !j.pass).length;
  const tail = fails(other) !== fails(best) ? ` 합격 못 한 관절은 ${fails(other)}개(1안 ${fails(best)}개)예요.` : (Math.abs(sb - so) >= 1 ? ` 가장 낮은 관절 점수는 ${so.toFixed(0)}점(1안 ${sb.toFixed(0)}점)이에요.` : '');
  return `1안보다 ${top.join(', ')}.${tail}`;
}
