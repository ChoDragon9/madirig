// 게임 재생기: 동작을 잇고, 흔들리는 뼈를 계산하고, 그릴 정점을 낸다. 브라우저와 Node에서 같이 쓴다 (의존성 없음).
import { Rig, RigPart, RigPlayer, RigSpring, rigHeight, Mat, normDeg } from './rig.js';
import { RigClip, clipFrame, clipLength, clipFace, clipPath } from './clip.js';

/** 파일 하나에 담은 캐릭터 (madirig animate가 내는 <이름>.json). */
export interface CharacterData {
  format: 'madirig-character-1';
  name: string;
  /** 파츠를 모은 그림. 이 파일에서 본 상대 경로. */
  image: string;
  imageSize: [number, number];
  /** 선 키 (리그 px). */
  height: number;
  rig: Rig;
  clips: Record<string, RigClip>;
}

const RAD = Math.PI / 180;

/** 그리는 묶음 하나: 파츠 한 장. */
export interface DrawPart {
  name: string;
  face?: string;
  slot: string;
  /** 정점과 삼각형이 전체 배열에서 차지하는 자리. */
  vertexStart: number; vertexCount: number;
  indexStart: number; indexCount: number;
  /** 정점이 모두 뼈 하나에만 붙어 있으면 그 뼈 번호, 아니면 -1. 이런 파츠는 그림째로 돌려 그릴 수 있다. */
  rigidBone: number;
  opacity: number;
}

/** 여러 배우가 같이 쓰는 변하지 않는 자료. */
export class Character {
  readonly data: CharacterData;
  readonly rig: Rig;
  readonly player: RigPlayer;
  readonly parts: DrawPart[] = [];
  readonly vertexCount: number;
  /** 정점마다 그림에서의 자리 (0..1). */
  readonly uvs: Float32Array;
  /** 정점마다 파츠의 불투명도. */
  readonly alphas: Float32Array;
  /** 기본 자세의 정점 자리. */
  readonly rest: Float32Array;
  /** 모든 파츠의 삼각형 (그리는 순서대로, 표정 파츠 포함). */
  readonly triangles: Uint32Array;
  /** 정점마다 붙은 뼈의 시작 (자리는 influence 배열). */
  readonly inflStart: Uint32Array;
  readonly inflBone: Uint16Array;
  readonly inflWeight: Float32Array;
  readonly inflX: Float32Array;
  readonly inflY: Float32Array;
  readonly faces: string[];
  /** 그림. 브라우저에서 load가 채운다. */
  image: unknown = null;

  constructor(data: CharacterData) {
    if (data.format !== 'madirig-character-1') throw new Error(`madirig 캐릭터 파일이 아니에요 (format: ${String(data.format)}).`);
    this.data = data; this.rig = data.rig; this.player = new RigPlayer(data.rig);
    const byName = new Map(data.rig.parts.map(p => [p.name, p]));
    const list: RigPart[] = [];
    for (const s of data.rig.slots) {
      const base = byName.get(s);
      if (base && !base.face) list.push(base);
      for (const p of data.rig.parts) if (p.face && (p.slot ?? p.name) === s) list.push(p);
    }
    let nv = 0, ni = 0, nw = 0;
    for (const p of list) { nv += p.vertices.length / 2; ni += p.triangles.length; for (const w of p.weights) nw += w.length / 2; }
    this.vertexCount = nv;
    this.uvs = new Float32Array(nv * 2); this.rest = new Float32Array(nv * 2); this.alphas = new Float32Array(nv).fill(1);
    this.triangles = new Uint32Array(ni);
    this.inflStart = new Uint32Array(nv + 1); this.inflBone = new Uint16Array(nw); this.inflWeight = new Float32Array(nw);
    this.inflX = new Float32Array(nw); this.inflY = new Float32Array(nw);
    const [iw, ih] = data.imageSize, inv = this.player.restInv;
    let v = 0, t = 0, k = 0;
    for (const p of list) {
      const n = p.vertices.length / 2;
      let rigid = p.weights[0]?.length === 2 ? p.weights[0][0] : -1;
      this.rest.set(p.vertices, v * 2);
      for (let i = 0; i < n; i++) {
        this.uvs[(v + i) * 2] = p.uvs[i * 2] / iw; this.uvs[(v + i) * 2 + 1] = p.uvs[i * 2 + 1] / ih;
        this.alphas[v + i] = p.opacity ?? 1;
        this.inflStart[v + i] = k;
        const w = p.weights[i], x = p.vertices[i * 2], y = p.vertices[i * 2 + 1];
        if (w.length !== 2 || w[0] !== rigid) rigid = -1;
        for (let j = 0; j < w.length; j += 2, k++) {
          const m = inv[w[j]];
          this.inflBone[k] = w[j]; this.inflWeight[k] = w[j + 1];
          this.inflX[k] = m[0] * x + m[2] * y + m[4]; this.inflY[k] = m[1] * x + m[3] * y + m[5];
        }
      }
      for (let i = 0; i < p.triangles.length; i++) this.triangles[t + i] = p.triangles[i] + v;
      this.parts.push({ name: p.name, ...(p.face ? { face: p.face } : {}), slot: p.slot ?? p.name, vertexStart: v, vertexCount: n, indexStart: t, indexCount: p.triangles.length, rigidBone: rigid, opacity: p.opacity ?? 1 });
      v += n; t += p.triangles.length;
    }
    this.inflStart[nv] = k;
    this.faces = [...new Set(list.filter(p => p.face).map(p => p.face!))];
  }

  get name(): string { return this.data.name; }
  get height(): number { return this.data.height; }
  get clipNames(): string[] { return Object.keys(this.data.clips); }
  /** 이 캐릭터로 움직이는 배우를 만든다. 같은 캐릭터로 여럿 만들어도 그림과 메시는 한 벌만 쓴다. */
  actor(): Actor { return new Actor(this); }
}

export interface PlayOptions {
  /** 앞 동작에서 넘어오는 시간 (초). 기본 0.12. */
  fade?: number;
  /** 빠르기 (1이 보통). */
  speed?: number;
  loop?: boolean;
  /** 이 프레임부터 시작한다. */
  from?: number;
  /** 끝나면 이어서 할 동작. 없으면 끝난 자세로 멈춘다. */
  then?: string;
  onEnd?: (clip: string) => void;
}

/** 끝이 바닥 아래로 내려가면 바닥에 눕힌 각도, 아니면 그대로. 흔들림의 폭은 절반까지만 더 넘긴다: 더 넘기면 넓은 천의 한쪽만 꺾여 접힌다. */
function onFloor(s: RigSpring, len: number, y: number, th: number, goal: number): number {
  if (s.hang || Math.sin(th * RAD) <= 0 || y + len * Math.sin(th * RAD) <= 0) return th;
  const a = Math.asin(Math.max(0, Math.min(1, -y / len))) / RAD, side = Math.cos(th * RAD) >= 0 ? a : 180 - a;
  return Math.max(goal - s.limit * 1.5, Math.min(goal + s.limit * 1.5, th + normDeg(side - th)));
}

interface Track { clip: RigClip; time: number; speed: number; loop: boolean; ended: boolean; then?: string; onEnd?: (clip: string) => void }

export class Actor {
  readonly character: Character;
  /** 화면에서 두 발 사이 바닥의 자리. */
  x = 0; y = 0;
  /** 리그 px에 곱하는 배율. height로도 정할 수 있다. */
  scale = 1;
  /** 왼쪽을 보게 뒤집는다. */
  flip = false;
  alpha = 1;
  /** 시간이 흐르는 빠르기. 느린 화면이나 멈춤(0)에 쓴다. */
  timeScale = 1;
  /** 앞으로 나아가는 만큼 스스로 x를 옮긴다 (걷기, 달리기, 돌진). */
  rootMotion = false;
  /** 때리는 순간 같은 이벤트를 받는다. */
  onEvent: ((name: string, clip: string, actor: Actor) => void) | null = null;
  /** 게임이 정한 표정. 비우면 동작에 적힌 표정을 쓴다. */
  face: string | null = null;
  /** 정점 자리 [x0, y0, ...] (화면 좌표: x, y, scale, flip을 적용한 값). update가 채운다. */
  readonly positions: Float32Array;
  /** 지금 그릴 삼각형 (그리는 순서대로). 표정이 바뀌면 배열과 indexVersion이 바뀐다. */
  indices: Uint32Array;
  indexVersion = 0;
  /** 지금 그리는 파츠들. */
  visible: DrawPart[] = [];

  private readonly n: number;
  private readonly pose: Float32Array;
  private readonly fromPose: Float32Array;
  private readonly wm: Float64Array;
  private readonly wa: Float64Array;
  private readonly theta: Float64Array;
  private readonly omega: Float64Array;
  /** 앞 화면에서 흔들리는 뼈가 향하던 제자리 각도. */
  private readonly aim: Float64Array;
  /** 이번 화면 동안 동작이 실제로 나아간 빠르기 (리그 px/초). 모르면 null. */
  private went: number | null = null;
  private readonly springOf: Int16Array;
  private readonly springs: RigSpring[];
  private readonly restLocal: Float64Array;
  private readonly followIdx: Array<Array<[number, number]> | null>;
  private readonly pushIdx: number[][];
  private track: Track | null = null;
  private fade = 0;
  private fadeDur = 0;
  private springReady = false;
  private lastX = 0; private lastY = 0;
  private shownFace: string | undefined | null = null;
  /** 섞는 동안 발이 바닥을 뚫지 않게 보는 값: 발마다 [뼈 번호, 그 뼈에서 본 발바닥 두 점, 디디는 높이]. */
  private readonly feet: Array<{ i: number; points: number[]; ground: number }>;
  private readonly hipIdx: number;
  private fromSink = 0;
  private readonly trackIdx = new Map<RigClip, { rot: Array<[number, number[]]>; move: Array<[number, number[], number[]]> }>();

  constructor(ch: Character) {
    this.character = ch;
    const bones = ch.rig.bones, n = this.n = bones.length, index = ch.player.index;
    this.pose = new Float32Array(n * 3); this.fromPose = new Float32Array(n * 3);
    this.wm = new Float64Array(n * 6); this.wa = new Float64Array(n);
    this.theta = new Float64Array(n); this.omega = new Float64Array(n); this.aim = new Float64Array(n);
    this.springOf = new Int16Array(n).fill(-1);
    this.springs = (ch.rig.springs ?? []).filter(s => s.bones.every(b => index.has(b)));
    this.springs.forEach((s, k) => s.bones.forEach(b => { this.springOf[index.get(b)!] = k; }));
    this.pushIdx = this.springs.map(s => (s.push?.bones ?? []).map(b => index.get(b) ?? -1).filter(i => i >= 0));
    this.restLocal = Float64Array.from(bones.map(b => b.rot));
    this.followIdx = bones.map(b => b.follow ? b.follow.map(f => [index.get(f.bone) ?? -1, f.mix] as [number, number]).filter(f => f[0] >= 0) : null);
    this.positions = new Float32Array(ch.vertexCount * 2);
    this.indices = new Uint32Array(0);
    this.hipIdx = index.get('hip') ?? -1;
    this.feet = (ch.rig.feet ?? []).filter(f => index.has(f.bone)).map(f => { const i = index.get(f.bone)!, m = ch.player.restInv[i], at = (p: [number, number]): number[] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; return { i, points: [...at(f.heel), ...at(f.toe)], ground: f.ground }; });
    this.solve(0);
    this.showFace(undefined);
    this.skin();
  }

  /** 화면에서의 키 (px). */
  get height(): number { return this.character.height * this.scale; }
  set height(px: number) { this.scale = px / this.character.height; }
  /** 지금 하는 동작 이름. */
  get clip(): string | null { return this.track?.clip.name ?? null; }
  /** 지금 프레임 (소수). */
  get frame(): number { return this.track ? this.trackFrame(this.track) : 0; }
  /** 다 끝나서 멈춰 있는지. */
  get ended(): boolean { return this.track?.ended ?? true; }
  /** 지금 나아가야 하는 빠르기 (화면 px/초, 보는 쪽이 +). 걷기, 달리기, 돌진에서 발이 미끄러지지 않는 빠르기. */
  get speed(): number { return this.track ? this.pace(this.track) * this.scale : 0; }
  /** 동작이 나아가는 빠르기 (리그 px/초). */
  private pace(t: Track): number {
    if (t.ended) return 0;
    if (t.clip.speed) return t.clip.speed * t.speed;
    if (!t.clip.path) return 0;
    const f = this.trackFrame(t), i = Math.min(t.clip.frames - 1, Math.floor(f));
    return (clipPath(t.clip, i + 1) - clipPath(t.clip, i)) * t.clip.fps * t.speed;
  }

  /** 동작을 시작한다. 이미 하고 있는 도는 동작이면 그대로 둔다. */
  play(name: string, o: PlayOptions = {}): this {
    const clip = this.character.data.clips[name];
    if (!clip) throw new Error(`동작 ${name}이 없어요. 있는 동작: ${this.character.clipNames.join(', ')}`);
    // 끝난 뒤에 이어 할 동작이 없으면, 끝날 때가 아니라 부를 때 알려 준다.
    if (o.then !== undefined && !this.character.data.clips[o.then]) throw new Error(`이어서 할 동작 ${o.then}이 없어요. 있는 동작: ${this.character.clipNames.join(', ')}`);
    const loop = o.loop ?? clip.loop;
    if (this.track && this.track.clip === clip && this.track.loop && loop && o.from === undefined) { this.track.speed = o.speed ?? 1; return this; }
    const fade = o.fade ?? 0.12;
    this.fromPose.set(this.pose); this.fromSink = this.sink();
    this.fade = this.fadeDur = this.track && fade > 0 ? fade : 0;
    // 처음 시작하는 동작이면 천을 그 동작의 첫 자세에서 시작한다. 기본 자세에 두면 몸이 가만히 있어도 천이 저절로 흔들린다.
    if (!this.track) this.springReady = false;
    this.track = { clip, time: (o.from ?? 0) / clip.fps, speed: o.speed ?? 1, loop, ended: false, then: o.then, onEnd: o.onEnd };
    this.fire(this.track, (o.from ?? 0) - 1e-6, o.from ?? 0);
    this.refresh(0);
    return this;
  }

  /**
   * 시간을 dt초 흘려보내고 정점을 다시 계산한다. 흔들리는 뼈가 있으면 1/60초 몫으로 나눠 흘려, 초당 30장 화면에서도 60장 화면과 같게 흔들린다.
   * 게임이 밖에서 옮긴 만큼(x, y)은 몫마다 고르게 나눈다. 한 몫에 몰면 그 몫만 세게 흔들린다.
   */
  update(dt: number): this {
    dt = dt >= 0 ? dt * Math.max(0, this.timeScale) : 0;
    // 0.25: 1/60초를 조금 넘는 간격(반올림)이 두 몫이 되지 않게 두는 여유. 12: 오래 멈췄다 돌아와도 계산이 끝없이 늘지 않게 하는 한도.
    const n = this.springs.length ? Math.min(12, Math.max(1, Math.ceil(dt * 60 - 0.25))) : 1;
    const ex = n > 1 && this.springReady ? this.x - this.lastX : 0, ey = n > 1 && this.springReady ? this.y - this.lastY : 0;
    this.x -= ex; this.y -= ey;
    for (let i = 0; i < n; i++) { this.x += ex / n; this.y += ey / n; this.advance(dt / n, i === n - 1); }
    return this;
  }

  private advance(dt: number, draw: boolean): void {
    const t = this.track;
    if (t) {
      const c = t.clip, dur = clipLength(c), before = t.time;
      t.time += dt * t.speed;
      if (dt > 0 && c.path && !c.speed && !t.loop) this.went = (clipPath(c, Math.min(dur, t.time) * c.fps) - clipPath(c, before * c.fps)) / dt;
      if (this.rootMotion && !t.ended) { const go = c.speed ? c.speed * t.speed * dt : clipPath(c, Math.min(dur, t.time) * c.fps) - clipPath(c, before * c.fps); this.x += go * this.scale * (this.flip ? -1 : 1); }
      if (t.loop) {
        // 여러 바퀴를 건너뛰어도 이벤트가 빠지지 않게 한 바퀴씩 센다.
        let a = before, left = t.time - before;
        while (left > 0) { const end = (Math.floor(a / dur + 1e-9) + 1) * dur, step = Math.min(left, end - a); const f0 = (a % dur) * c.fps; this.fire(t, f0 >= c.frames - 1e-6 ? 0 : f0, f0 >= c.frames - 1e-6 ? step * c.fps : f0 + step * c.fps, a + step >= end - 1e-9); a += step; left -= step; if (this.track !== t) break; }
        if (this.track === t) t.time = ((t.time % dur) + dur) % dur;
      } else if (!t.ended) {
        this.fire(t, before * c.fps, Math.min(t.time, dur) * c.fps);
        if (this.track === t && t.time >= dur) {
          t.time = dur; t.ended = true;
          t.onEnd?.(c.name);
          if (this.track === t && t.then) this.play(t.then);
        }
      } else t.time = dur;
    }
    if (this.fade > 0) this.fade = Math.max(0, this.fade - dt);
    this.refresh(dt, draw); this.went = null;
  }

  /** 시간을 흘리지 않고 정해진 프레임의 자세를 잡는다. 흔들리는 뼈는 settle초만큼 미리 흔들어 자리 잡게 한다. */
  seek(name: string, frame: number, settle = 0): this {
    this.play(name, { fade: 0, from: frame, loop: false });
    this.springReady = false;
    this.refresh(0);
    for (let s = 0; s < settle; s += 1 / 60) this.refresh(1 / 60);
    return this;
  }

  /** 뼈가 있는 화면 자리와 방향(도). 효과를 붙이거나 맞았는지 볼 때 쓴다. along은 뼈를 따라 나간 거리 (리그 px). */
  bone(name: string, along = 0): { x: number; y: number; angle: number } {
    const i = this.character.player.index.get(name);
    if (i === undefined) throw new Error(`뼈 ${name}가 없어요.`);
    const o = i * 6, W = this.wm, s = this.scale, d = this.flip ? -1 : 1;
    const a = this.wa[i];
    return { x: this.x + (W[o] * along + W[o + 4]) * s * d, y: this.y + (W[o + 1] * along + W[o + 5]) * s, angle: this.flip ? normDeg(180 - a) : normDeg(a) };
  }
  /** 흔들리는 뼈의 지금 각도(도)와 도는 빠르기(도/초). 천이 멈췄는지 볼 때 쓴다. */
  swing(name: string): { angle: number; speed: number } {
    const i = this.character.player.index.get(name);
    if (i === undefined) throw new Error(`뼈 ${name}가 없어요.`);
    return { angle: this.theta[i], speed: this.omega[i] };
  }
  /** 무기 끝의 화면 자리. */
  weaponTip(hand: 'R' | 'L' = 'R'): { x: number; y: number; angle: number } | null {
    const w = (this.character.rig.weapons ?? []).find(q => q.hand === hand);
    return w ? this.bone(w.bone, w.reach) : null;
  }

  private trackFrame(t: Track): number { return Math.min(t.clip.frames, t.time * t.clip.fps); }

  private fire(t: Track, f0: number, f1: number, closing = false): void {
    const c = t.clip;
    if (!c.events || !this.onEvent) return;
    // 한 바퀴의 끝이면 0번 프레임의 이벤트는 다음 바퀴의 시작이므로, 이번 바퀴의 나머지를 모두 알린 뒤에 알린다.
    const due = c.events.filter(e => e.f > f0 && e.f <= f1 && !(t.loop && e.f >= c.frames)).sort((a, b) => a.f - b.f);
    if (closing && t.loop) due.push(...c.events.filter(e => e.f === 0 || e.f >= c.frames));
    for (const e of due) { this.onEvent?.(e.name, c.name, this); if (this.track !== t) return; }
  }

  private refresh(dt: number, draw = true): void {
    const t = this.track;
    this.samplePose();
    if (this.fade > 0 && this.feet.length && this.hipIdx >= 0) this.keepFeet();
    this.solve(dt);
    this.showFace(this.face ?? (t ? clipFace(t.clip, this.trackFrame(t)) : undefined));
    if (draw) this.skin();
  }

  private tracksOf(c: RigClip): { rot: Array<[number, number[]]>; move: Array<[number, number[], number[]]> } {
    let r = this.trackIdx.get(c);
    if (!r) {
      const ix = this.character.player.index;
      r = { rot: [], move: [] };
      for (const [b, v] of Object.entries(c.rot)) { const i = ix.get(b); if (i !== undefined) r.rot.push([i, v]); }
      for (const [b, [x, y]] of Object.entries(c.move ?? {})) { const i = ix.get(b); if (i !== undefined) r.move.push([i, x, y]); }
      this.trackIdx.set(c, r);
    }
    return r;
  }

  private samplePose(): void {
    const P = this.pose; P.fill(0);
    const t = this.track;
    if (t) {
      const [i0, i1, k] = clipFrame(t.clip, t.loop ? t.time * t.clip.fps : this.trackFrame(t));
      const tr = this.tracksOf(t.clip);
      for (const [b, v] of tr.rot) P[b * 3] = v[i0] + (Math.abs(v[i1] - v[i0]) > 180 ? normDeg(v[i1] - v[i0]) : v[i1] - v[i0]) * k;
      for (const [b, x, y] of tr.move) { P[b * 3 + 1] = x[i0] + (x[i1] - x[i0]) * k; P[b * 3 + 2] = y[i0] + (y[i1] - y[i0]) * k; }
    }
    if (this.fade > 0 && this.fadeDur > 0) {
      let k = this.fade / this.fadeDur; k = k * k * (3 - 2 * k);
      const F = this.fromPose;
      for (let i = 0; i < P.length; i += 3) {
        // 회전은 가까운 쪽으로 돈다.
        P[i] += normDeg(F[i] - P[i]) * k;
        P[i + 1] += (F[i + 1] - P[i + 1]) * k; P[i + 2] += (F[i + 2] - P[i + 2]) * k;
      }
    }
  }

  /** 지금 잡힌 뼈 자리에서 발바닥이 바닥 아래로 내려간 깊이 (리그 px). */
  private sink(): number {
    const W = this.wm; let d = 0;
    for (const f of this.feet) for (let k = 0; k < 4; k += 2) { const o = f.i * 6; d = Math.max(d, W[o + 1] * f.points[k] + W[o + 3] * f.points[k + 1] + W[o + 5] - f.ground); }
    return d;
  }
  /**
   * 두 자세를 각도로 섞으면 가운데에서 발이 바닥을 뚫을 수 있다. 뚫은 만큼 몸을 올린다.
   * 앞뒤 동작이 원래 내려가 있던 깊이(무릎 꿇은 발끝)는 그대로 두어, 섞기가 끝날 때 툭 튀지 않는다.
   */
  private keepFeet(): void {
    const P = this.pose, mixed = P.slice(), x = this.lastX, y = this.lastY, ready = this.springReady, k0 = this.fade / this.fadeDur, k = k0 * k0 * (3 - 2 * k0), fade = this.fade;
    this.fade = 0; this.samplePose(); this.solve(0); const own = this.sink(); this.fade = fade;
    P.set(mixed); this.solve(0); const lift = this.sink() - (own + (this.fromSink - own) * k);
    if (lift > 0) P[this.hipIdx * 3 + 2] -= lift;
    this.lastX = x; this.lastY = y; this.springReady = ready;
  }

  private setBone(i: number, p: number, lx: number, ly: number, deg: number): void {
    const W = this.wm, o = i * 6, c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
    if (p < 0) { W[o] = c; W[o + 1] = s; W[o + 2] = -s; W[o + 3] = c; W[o + 4] = lx; W[o + 5] = ly; this.wa[i] = deg; return; }
    const q = p * 6;
    W[o] = W[q] * c + W[q + 2] * s; W[o + 1] = W[q + 1] * c + W[q + 3] * s;
    W[o + 2] = W[q + 2] * c - W[q] * s; W[o + 3] = W[q + 3] * c - W[q + 1] * s;
    W[o + 4] = W[q] * lx + W[q + 2] * ly + W[q + 4]; W[o + 5] = W[q + 1] * lx + W[q + 3] * ly + W[q + 5];
    this.wa[i] = this.wa[p] + deg;
  }

  /** 뼈의 세계 행렬을 계산한다. 흔들리는 뼈는 dt만큼 앞으로 흔든다. */
  private solve(dt: number): void {
    const { rig, player } = this.character, bones = rig.bones, P = this.pose, W = this.wm;
    // 몸이 나아가는 빠르기 (리그 px/초, 보는 쪽이 +). 제자리 걷기도 나아가는 것으로 친다.
    let vx = 0, vy = 0;
    if (dt > 0) {
      const dir = this.flip ? -1 : 1;
      vx = (this.x - this.lastX) / dt / this.scale * dir; vy = (this.y - this.lastY) / dt / this.scale;
      const lim = rigHeight(rig) * 6; // 순간 이동은 바람으로 치지 않는다.
      if (Math.abs(vx) > lim || Math.abs(vy) > lim) { vx = 0; vy = 0; }
      const t = this.track;
      if (Math.abs(vx) < 1 && t) vx = this.went ?? this.pace(t);
    }
    this.lastX = this.x; this.lastY = this.y;
    const settle = !this.springReady;
    for (const i of player.order) {
      const b = bones[i], p = b.parent === null ? -1 : player.index.get(b.parent)!, k = this.springOf[i];
      const lx = b.x + P[i * 3 + 1], ly = b.y + P[i * 3 + 2];
      let rot = b.rot + P[i * 3];
      const fl = this.followIdx[i];
      if (fl) for (const [fi, mix] of fl) rot += mix * P[fi * 3];
      if (k < 0) { this.setBone(i, p, lx, ly, rot); continue; }
      // 흔들리는 뼈: 머리의 자리는 부모를 따라가고, 각도는 스프링으로 뒤따른다.
      const s = this.springs[k], pa = p < 0 ? 0 : this.wa[p];
      let goal = pa + rot;
      if (s.hang) goal = 90;
      if (s.push && s.bones[0] === b.name) {
        let e = 0;
        for (const q of this.pushIdx[k]) { const v = normDeg(P[q * 3]); e = s.push.dir < 0 ? Math.min(e, v) : Math.max(e, v); }
        goal += e * s.push.share;
      }
      const o = i * 6, q = p * 6;
      const hx = p < 0 ? lx : W[q] * lx + W[q + 2] * ly + W[q + 4], hy = p < 0 ? ly : W[q + 1] * lx + W[q + 3] * ly + W[q + 5];
      if (settle) { this.aim[i] = goal; this.theta[i] = onFloor(s, b.len, hy, goal, goal); this.omega[i] = 0; }
      else if (dt > 0) {
        const L = Math.max(8, b.len), pvx = (hx - W[o + 4]) / dt + vx, pvy = (hy - W[o + 5]) / dt + vy;
        const w = 2 * Math.PI * s.freq, w2 = w * w, c = 2 * s.damp * w;
        // 각도는 goal 가까이로 펴 둔다.
        let th = goal + normDeg(this.theta[i] - goal), om = this.omega[i];
        const steps = Math.min(12, Math.max(1, Math.ceil(dt * 120 - 1e-6))), h = Math.min(dt, 0.1) / steps, turn = normDeg(goal - this.aim[i]);
        for (let j = 0; j < steps; j++) {
          // 몸이 돈 만큼을 화면 사이에 고르게 나눠 따라간다. 한 번에 넘기면 화면이 느릴수록 천이 앞서 나가, 30fps와 60fps가 다르게 흔들린다.
          const r = th * RAD, g = goal - turn * (1 - (j + 1) / steps);
          // 앞으로 가면 뒤로 밀린다: 맞바람을 뼈에 직각인 쪽으로만 받는다.
          const wind = s.drag * (Math.cos(r) * -pvy - Math.sin(r) * -pvx) / L / RAD;
          om += (w2 * (g - th) - c * om + wind * w) * h;
          th += om * h;
          const low = g - s.limit, high = g + s.limit;
          if (th < low) { th = low; if (om < 0) om = 0; } else if (th > high) { th = high; if (om > 0) om = 0; }
          const laid = onFloor(s, b.len, hy + (W[o + 5] - hy) * (1 - (j + 1) / steps), th, g);
          if (laid !== th) { th = laid; om = 0; }
        }
        this.aim[i] = goal;
        this.theta[i] = th; this.omega[i] = om;
      }
      this.setBone(i, p, lx, ly, this.theta[i] - pa);
    }
    this.springReady = true;
  }

  private showFace(face: string | undefined): void {
    const ch = this.character;
    const f = face !== undefined && ch.faces.includes(face) ? face : undefined;
    if (this.shownFace === f) return;
    this.shownFace = f;
    const swapped = new Set(f === undefined ? [] : ch.parts.filter(p => p.face === f).map(p => p.slot));
    this.visible = ch.parts.filter(p => p.face ? p.face === f : !swapped.has(p.slot));
    let n = 0; for (const p of this.visible) n += p.indexCount;
    const out = new Uint32Array(n); let o = 0;
    for (const p of this.visible) { out.set(ch.triangles.subarray(p.indexStart, p.indexStart + p.indexCount), o); o += p.indexCount; }
    this.indices = out; this.indexVersion++;
  }

  private skin(): void {
    const c = this.character, S = c.inflStart, B = c.inflBone, G = c.inflWeight, X = c.inflX, Y = c.inflY, W = this.wm, out = this.positions;
    const sx = this.scale * (this.flip ? -1 : 1), sy = this.scale, ox = this.x, oy = this.y;
    for (const part of this.visible) for (let v = part.vertexStart, e = v + part.vertexCount; v < e; v++) {
      let x = 0, y = 0;
      for (let k = S[v]; k < S[v + 1]; k++) {
        const o = B[k] * 6, w = G[k], a = X[k], b = Y[k];
        x += (W[o] * a + W[o + 2] * b + W[o + 4]) * w; y += (W[o + 1] * a + W[o + 3] * b + W[o + 5]) * w;
      }
      out[v * 2] = ox + x * sx; out[v * 2 + 1] = oy + y * sy;
    }
  }

  /** 뼈 i의 화면 변환 (리그의 기본 자세 좌표 → 화면). 한 뼈에만 붙은 파츠를 그림째로 그릴 때 쓴다. */
  boneTransform(i: number): Mat {
    const W = this.wm, o = i * 6, m = this.character.player.restInv[i], d = this.flip ? -1 : 1, s = this.scale;
    const a = W[o] * m[0] + W[o + 2] * m[1], b = W[o + 1] * m[0] + W[o + 3] * m[1], c = W[o] * m[2] + W[o + 2] * m[3], e = W[o + 1] * m[2] + W[o + 3] * m[3];
    const tx = W[o] * m[4] + W[o + 2] * m[5] + W[o + 4], ty = W[o + 1] * m[4] + W[o + 3] * m[5] + W[o + 5];
    return [a * s * d, b * s, c * s * d, e * s, tx * s * d + this.x, ty * s + this.y];
  }

  /** 지금 자세에서 뼈들의 세계 행렬 (리그 좌표). 검사와 다른 그리기 코드에서 쓴다. */
  worldMatrices(): Mat[] {
    const W = this.wm, out: Mat[] = [];
    for (let i = 0; i < this.n; i++) { const o = i * 6; out.push([W[o], W[o + 1], W[o + 2], W[o + 3], W[o + 4], W[o + 5]]); }
    return out;
  }
}
