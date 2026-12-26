// 리그 데이터 형식과 자세 계산. 브라우저와 Node에서 같이 쓴다 (의존성 없음, 파일 입출력 없음).

export interface RigBone {
  name: string;
  parent: string | null;
  /** 부모 뼈 좌표계에서의 위치. */
  x: number; y: number;
  /** 부모 뼈에 대한 회전(도). 화면 기준 시계 방향이 +. */
  rot: number;
  len: number;
  /**
   * 다른 뼈의 자세 회전을 따라 도는 몫. 자기 회전 = rot + 자세[name] + Σ mix × 자세[bone].
   * 팔꿈치와 무릎을 두 번에 나눠 굽히는 도움 뼈에 쓴다 (한 번에 꺾으면 안쪽이 조인다).
   */
  follow?: Array<{ bone: string; mix: number }>;
}

export interface RigPart {
  name: string;
  /** rig.json 기준 상대 경로의 파츠 그림. */
  image: string;
  size: [number, number];
  /** 주로 붙는 뼈. */
  bone: string;
  /** 기본 자세에서의 정점 위치 [x0, y0, x1, y1, ...]. */
  vertices: number[];
  /** 그림 픽셀 좌표 [u0, v0, ...]. */
  uvs: number[];
  triangles: number[];
  /** 정점마다 [뼈 번호, 무게, 뼈 번호, 무게, ...]. 무게 합은 1. */
  weights: number[][];
  opacity?: number;
  /** 파츠를 놓은 자리: 그림의 점 (u, v) → 기본 자세 [a, b, c, d, e, f] (x = a u + c v + e, y = b u + d v + f). 가만히 세운 그림이 이것과 같아야 한다. */
  place?: [number, number, number, number, number, number];
  /**
   * 게임 자료에만 있다: 파츠 그림이 모은 그림의 어디에 어떤 배율로 들어갔는지. 모은 그림의 px X = x + (u - u0) * scale, Y = y + (v - v0) * scale
   * (u, v는 parts/<이름>.png의 px). 가로와 세로의 배율은 늘 같다. w, h는 차지한 칸이고 칸끼리는 겹치지 않는다. 같은 그림을 쓰는 파츠는 한 칸을 같이 쓴다.
   */
  atlas?: { x: number; y: number; w: number; h: number; u0: number; v0: number; scale: number };
  /** 사슬 밖의 뼈를 일부러 따르면 여기 적는다 (두 다리를 함께 따르는 긴 치마). 적지 않은 것은 잘못으로 본다. */
  follows?: string[];
  /** 이 표정일 때만 그리는 파츠. 같은 slot의 기본 파츠를 대신한다. */
  face?: string;
  /** 그리는 순서에서 자리를 빌려 쓰는 파츠 이름 (표정 파츠에서 쓴다). */
  slot?: string;
}

/** 흔들리는 뼈 줄 (머리카락, 망토, 리본, 매달린 등불). 재생할 때 계산한다. */
export interface RigSpring {
  name: string;
  /** 뿌리에서 끝으로 이어지는 뼈들. */
  bones: string[];
  /** 제자리로 돌아오는 빠르기 (Hz). 클수록 뻣뻣하다. */
  freq: number;
  /** 멈추는 정도. 1이면 넘치지 않고 멈춘다. */
  damp: number;
  /** 움직일 때 바람에 밀리는 정도. */
  drag: number;
  /** 제자리에서 벗어날 수 있는 각도 (도). */
  limit: number;
  /** 늘 아래로 늘어진다 (등불처럼 매달린 것). */
  hang?: boolean;
  /** 다리가 치마를 미는 것처럼, 이 뼈들이 돈 만큼 같이 민다. dir이 -1이면 앞으로 나간 다리, 1이면 뒤로 나간 다리. */
  push?: { bones: string[]; share: number; dir: 1 | -1 };
}

/** 천이 뚫으면 안 되는 몸 모양: 원, 또는 두 점을 잇는 캡슐. 자리는 기본 자세의 좌표이고 bone을 따라 움직인다. 검사(천8)에만 쓰고 재생기는 막지 않는다. */
export interface RigBody { bone: string; from: [number, number]; to?: [number, number]; r: number; /** 막을 줄의 이름 (springs의 name). 없으면 모든 줄. */ springs?: string[] }

/** 손에 쥔 무기. */
export interface RigWeapon { part: string; bone: string; hand: 'R' | 'L'; /** 쥔 자리에서 끝까지의 길이. */ reach: number }

export interface RigIK {
  name: string;
  /** [위 뼈, 아래 뼈]. */
  bones: [string, string];
  /** 끝 뼈 (손, 발). 이 뼈의 시작점이 목표에 닿는다. */
  end: string;
  /** 굽는 쪽: +1이면 아래 뼈가 시계 방향으로 굽는다. */
  bend: 1 | -1;
}

export interface RigJoint {
  name: string;
  /** 이 관절에서 도는 뼈. */
  bone: string;
  /** 기본 자세에서의 위치. */
  x: number; y: number;
  kind: 'rigid' | 'mesh';
  parentPart: string;
  childPart: string;
  width: number;
}

export interface Rig {
  format: 'madirig-rig-1';
  name: string;
  facing: 'right';
  unit: 'px';
  /** 기본 자세의 테두리 상자. 원점은 두 발 사이 바닥. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** 키: 바닥에서 정수리까지. 무기나 망토를 더하면 테두리 상자가 키보다 커지므로 따로 적는다. */
  height?: number;
  bones: RigBone[];
  /** 그리는 순서 (뒤에서 앞으로). */
  slots: string[];
  parts: RigPart[];
  ik: RigIK[];
  /** 뼈마다 기본 자세에서 돌 수 있는 범위(도). */
  limits: Record<string, [number, number]>;
  joints: RigJoint[];
  springs?: RigSpring[];
  bodies?: RigBody[];
  weapons?: RigWeapon[];
  /** 갈아 끼울 수 있는 표정 이름. */
  faces?: string[];
  /** 대사에 쓰는 입 그림(mouth_A 등)이 따르는 입 모양 표. two는 여닫는 두 장(A, D)만 쓴다. 검사만 읽는다. */
  mouths?: 'rhubarb' | 'toonboom' | 'two';
  /** 발바닥의 두 끝(기본 자세의 자리)과 디디는 높이. 재생기가 동작을 섞는 동안 발이 바닥을 뚫지 않게 하는 데 쓴다. */
  feet?: Array<{ bone: string; heel: [number, number]; toe: [number, number]; ground: number }>;
  source?: { image: string; sha256: string; size: [number, number]; reference?: string };
  meta?: Record<string, unknown>;
}

export interface Pose {
  /** 뼈마다 기본 자세에 더하는 회전(도). */
  rot?: Record<string, number>;
  /** 뼈마다 기본 자세에 더하는 이동 (부모 좌표계). */
  move?: Record<string, [number, number]>;
  /** IK 이름마다 끝이 닿을 목표 (리그 좌표). */
  ik?: Record<string, [number, number]>;
}

/** 2차원 아핀: x' = a x + c y + e, y' = b x + d y + f */
export type Mat = [number, number, number, number, number, number];

export const IDENT: Mat = [1, 0, 0, 1, 0, 0];
export const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
export const invert = (m: Mat): Mat => {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
};
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const trs = (x: number, y: number, deg: number, s = 1): Mat => {
  const r = deg * Math.PI / 180, c = Math.cos(r) * s, sn = Math.sin(r) * s;
  return [c, sn, -sn, c, x, y];
};

export const normDeg = (deg: number): number => { let d = deg % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };

/** 바닥에서 정수리까지의 키 (리그 px). */
export const rigHeight = (rig: Rig): number => rig.height ?? -rig.bounds.y0;

export class RigPlayer {
  readonly rig: Rig;
  readonly index: Map<string, number>;
  readonly order: number[];
  readonly restWorld: Mat[];
  readonly restInv: Mat[];
  /** 기본 자세에서 뼈의 세계 각도(도). */
  readonly restAngle: number[];

  constructor(rig: Rig) {
    this.rig = rig;
    this.index = new Map(rig.bones.map((b, i) => [b.name, i]));
    // 부모가 먼저 오도록 순서를 정한다.
    const order: number[] = [], seen = new Set<number>();
    const visit = (i: number) => {
      if (seen.has(i)) return;
      const p = rig.bones[i].parent;
      if (p !== null) { const pi = this.index.get(p); if (pi === undefined) throw new Error(`뼈 ${rig.bones[i].name}의 부모 ${p}가 없어요.`); visit(pi); }
      seen.add(i); order.push(i);
    };
    rig.bones.forEach((_, i) => visit(i));
    this.order = order;
    this.restWorld = this.world({});
    this.restInv = this.restWorld.map(invert);
    this.restAngle = this.restWorld.map(m => Math.atan2(m[1], m[0]) * 180 / Math.PI);
  }

  /** 자세를 적용한 뼈들의 세계 행렬. IK가 있으면 먼저 푼다. */
  world(pose: Pose): Mat[] {
    const p = pose.ik && Object.keys(pose.ik).length ? this.solveIK(pose) : pose;
    return this.fk(p);
  }

  private fk(pose: Pose): Mat[] {
    const out: Mat[] = new Array(this.rig.bones.length);
    for (const i of this.order) {
      const b = this.rig.bones[i];
      const mv = pose.move?.[b.name];
      let rot = b.rot + (pose.rot?.[b.name] ?? 0);
      if (b.follow) for (const f of b.follow) rot += f.mix * (pose.rot?.[f.bone] ?? 0);
      const local = trs(b.x + (mv ? mv[0] : 0), b.y + (mv ? mv[1] : 0), rot);
      out[i] = b.parent === null ? local : mul(out[this.index.get(b.parent)!], local);
    }
    return out;
  }

  /** 두 뼈 IK를 풀어 회전값으로 바꾼 자세를 돌려준다. */
  solveIK(pose: Pose): Pose {
    const rot: Record<string, number> = { ...(pose.rot ?? {}) };
    const base: Pose = { rot, move: pose.move };
    for (const ik of this.rig.ik) {
      const target = pose.ik?.[ik.name];
      if (!target) continue;
      const iu = this.index.get(ik.bones[0]), il = this.index.get(ik.bones[1]), ie = this.index.get(ik.end);
      if (iu === undefined || il === undefined || ie === undefined) continue;
      const w = this.fk(base);
      const o = apply(w[iu], 0, 0);
      // 길이와 기본 각도는 기본 자세의 세계 좌표에서 잰다 (사이에 도움 뼈가 끼어 있어도 되게).
      const O0 = apply(this.restWorld[iu], 0, 0), K0 = apply(this.restWorld[il], 0, 0), A0 = apply(this.restWorld[ie], 0, 0);
      const l1 = Math.hypot(K0[0] - O0[0], K0[1] - O0[1]), l2 = Math.hypot(A0[0] - K0[0], A0[1] - K0[1]);
      const dx = target[0] - o[0], dy = target[1] - o[1];
      const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-3, Math.hypot(dx, dy)));
      const aim = Math.atan2(dy, dx);
      const a1 = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
      const a2 = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2))));
      // 위 뼈가 향할 세계 각도와, 아래 뼈가 위 뼈에 대해 꺾이는 각도.
      const upper = (aim - ik.bend * a1) * 180 / Math.PI;
      const lowerRel = ik.bend * (180 - a2 * 180 / Math.PI);
      const kneeRest = Math.atan2(K0[1] - O0[1], K0[0] - O0[0]) * 180 / Math.PI - this.restAngle[iu]; // 위 뼈 방향에서 본 무릎 방향
      const restBend = normDeg(Math.atan2(A0[1] - K0[1], A0[0] - K0[0]) * 180 / Math.PI - Math.atan2(K0[1] - O0[1], K0[0] - O0[0]) * 180 / Math.PI); // 기본 자세에서의 꺾임
      const curUpper = Math.atan2(w[iu][1], w[iu][0]) * 180 / Math.PI;
      rot[ik.bones[0]] = (rot[ik.bones[0]] ?? 0) + normDeg(upper - (curUpper + kneeRest));
      rot[ik.bones[1]] = normDeg(lowerRel - restBend);
    }
    return base;
  }

  /** 자세를 적용한 파츠 정점 위치. */
  skin(part: RigPart, world: Mat[]): Float32Array {
    const n = part.vertices.length / 2;
    const out = new Float32Array(n * 2);
    const skinM = new Map<number, Mat>();
    const get = (bi: number): Mat => { let m = skinM.get(bi); if (!m) { m = mul(world[bi], this.restInv[bi]); skinM.set(bi, m); } return m; };
    for (let i = 0; i < n; i++) {
      const x = part.vertices[i * 2], y = part.vertices[i * 2 + 1];
      const w = part.weights[i];
      let ox = 0, oy = 0;
      for (let k = 0; k < w.length; k += 2) {
        const m = get(w[k]), wt = w[k + 1];
        ox += (m[0] * x + m[2] * y + m[4]) * wt; oy += (m[1] * x + m[3] * y + m[5]) * wt;
      }
      out[i * 2] = ox; out[i * 2 + 1] = oy;
    }
    return out;
  }

  /** 뼈 시작점의 세계 좌표. */
  bonePoint(name: string, world: Mat[], along = 0): [number, number] {
    const i = this.index.get(name);
    if (i === undefined) throw new Error(`뼈 ${name}가 없어요.`);
    return apply(world[i], along, 0);
  }

  /** 범위를 벗어난 회전을 찾는다. */
  limitViolations(pose: Pose): Array<{ bone: string; value: number; limit: [number, number] }> {
    const p = pose.ik ? this.solveIK(pose) : pose;
    const out: Array<{ bone: string; value: number; limit: [number, number] }> = [];
    for (const [bone, lim] of Object.entries(this.rig.limits)) {
      const v = normDeg(p.rot?.[bone] ?? 0);
      if (v < lim[0] - 0.5 || v > lim[1] + 0.5) out.push({ bone, value: v, limit: lim });
    }
    return out;
  }
}

/** 세계 좌표의 뼈 정보를 부모 기준 값으로 바꿔 RigBone 목록을 만든다. */
export function bonesFromWorld(list: Array<{ name: string; parent: string | null; x: number; y: number; angle: number; len: number; follow?: Array<{ bone: string; mix: number }> }>): RigBone[] {
  const world = new Map<string, Mat>();
  const out: RigBone[] = [];
  for (const b of list) {
    const m = trs(b.x, b.y, b.angle);
    world.set(b.name, m);
    if (b.parent === null) { out.push({ name: b.name, parent: null, x: r3(b.x), y: r3(b.y), rot: r3(b.angle), len: r3(b.len) }); continue; }
    const pm = world.get(b.parent);
    if (!pm) throw new Error(`뼈 ${b.name}보다 부모 ${b.parent}가 먼저 와야 해요.`);
    const [lx, ly] = apply(invert(pm), b.x, b.y);
    const pa = Math.atan2(pm[1], pm[0]) * 180 / Math.PI;
    out.push({ name: b.name, parent: b.parent, x: r3(lx), y: r3(ly), rot: r3(normDeg(b.angle - pa)), len: r3(b.len), ...(b.follow ? { follow: b.follow } : {}) });
  }
  return out;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
