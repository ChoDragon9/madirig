// 가히리의 동작 파일(rigkit)을 madirig 동작으로 바꾼다. 파일 입출력 없음.
// 뼈마다 적힌 회전값을 그 리그에서 풀어, 화면에서 보이는 방향과 자리로 적는다.
import { Motion, MOTION_FORMAT, Channel, norm, unwrap, despike, roundMotion, SIDES } from './format.js';

export interface RigkitBone { name: string; parent: number; x: number; y: number; rot: number; len: number }
export interface RigkitRig { format: string; name: string; bones: RigkitBone[] }
export interface RigkitClip {
  fps: number; frames: number; loop: boolean;
  tracks: Record<string, Partial<Record<'r' | 'x' | 'y' | 'sx' | 'sy', number[]>>>;
  slots?: Record<string, Array<[number, string]>>;
  events?: Array<{ f: number; name: string }>;
  stride?: number; travel?: number; hold_end?: boolean;
}

export const RIGKIT_TITLES: Record<string, string> = {
  idle: '대기', move: '걷기', dash: '돌진', attack_1: '공격 1', attack_2: '공격 2', attack_3: '마무리 공격', skill_cast: '기술 쓰기', ultimate: '필살기',
  transform: '변신', guard: '막기', hit: '맞기', knockdown: '넘어졌다 일어나기', victory: '승리', defeat: '쓰러짐',
  run: '달리기', jump: '뛰어오르기', fall: '떨어지기', land: '내려서기', jump_attack: '공중 공격',
};

interface W { x: number; y: number; a: number }
const D = Math.PI / 180;

function fk(rig: RigkitRig, clip: RigkitClip | null, f: number): Record<string, W> {
  const w: W[] = [], out: Record<string, W> = {};
  rig.bones.forEach((b, i) => {
    const t = clip?.tracks[b.name];
    const g = (k: 'r' | 'x' | 'y'): number => { const v = t?.[k]; return v && v.length ? v[Math.min(f, v.length - 1)] : 0; };
    const r = b.rot + g('r'), x = b.x + g('x'), y = b.y + g('y');
    if (b.parent < 0) w[i] = { x, y, a: r };
    else { const p = w[b.parent], c = Math.cos(p.a * D), s = Math.sin(p.a * D); w[i] = { x: p.x + c * x - s * y, y: p.y + s * x + c * y, a: p.a + r }; }
    out[b.name] = w[i];
  });
  return out;
}

/** 두 뼈를 잇는 방향 (도). */
const dir = (a: W, b: W): number => Math.atan2(b.y - a.y, b.x - a.x) / D;

export function motionFromRigkit(rig: RigkitRig, name: string, clip: RigkitClip, source?: string): Motion {
  const need = ['hip', 'chest', 'head', ...SIDES.flatMap(s => [`arm_${s}_up`, `arm_${s}_lo`, `hand_${s}`, `leg_${s}_up`, `leg_${s}_lo`, `foot_${s}`])];
  const missing = need.filter(b => !rig.bones.some(q => q.name === b));
  if (missing.length) throw new Error(`사람형 리그가 아니에요. 없는 뼈: ${missing.join(', ')}`);
  const bone = (n: string): RigkitBone | undefined => rig.bones.find(b => b.name === n);
  const bind = fk(rig, null, 0);
  const leg = SIDES.reduce((s, q) => s + bone(`leg_${q}_up`)!.len + bone(`leg_${q}_lo`)!.len, 0) / 2;
  const n = clip.loop ? clip.frames : clip.frames + 1;
  const ch: Partial<Record<Channel, number[]>> = {};
  const put = (c: Channel, v: number): void => { (ch[c] ??= []).push(v); };
  for (let f = 0; f < n; f++) {
    const w = fk(rig, clip, f);
    put('hip.x', (w.hip.x - bind.hip.x) / leg); put('hip.y', (w.hip.y - bind.hip.y) / leg);
    put('hip', w.hip.a - bind.hip.a); put('chest', w.chest.a - bind.chest.a); put('head', w.head.a - bind.head.a);
    for (const s of SIDES) {
      put(`arm_${s}_up`, dir(w[`arm_${s}_up`], w[`arm_${s}_lo`])); put(`arm_${s}_lo`, dir(w[`arm_${s}_lo`], w[`hand_${s}`]));
      put(`hand_${s}`, norm((w[`hand_${s}`].a - w[`arm_${s}_lo`].a) - (bind[`hand_${s}`].a - bind[`arm_${s}_lo`].a)));
      const wb = s === 'R' ? 'weapon_main' : 'weapon_sub';
      if (bone(wb)) put(`weapon_${s}`, w[wb].a);
      put(`ankle_${s}.x`, (w[`foot_${s}`].x - bind[`leg_${s}_up`].x) / leg); put(`ankle_${s}.y`, (w[`foot_${s}`].y - bind[`foot_${s}`].y) / leg);
      put(`foot_${s}`, norm(w[`foot_${s}`].a - bind[`foot_${s}`].a));
    }
  }
  for (const [c, v] of Object.entries(ch) as Array<[Channel, number[]]>) if (!c.includes('.')) {
    const u = c.startsWith('weapon') ? despike(unwrap(v)) : c.startsWith('arm') ? despike(unwrap(v), 50) : unwrap(v); // 첫 값이 (-180, 180] 안에 오게 옮긴다.
    const k = norm(u[0]) - u[0]; ch[c] = u.map(q => q + k);
  }
  // 던졌다 받는 무기는 그동안 손에 없다. 날아가며 도는 각도를 손목이 따라 돌지 않게, 던진 각도에서 받는 각도로 곧장 잇는다.
  const away = clip.events?.find(e => e.name === 'throw'), back = clip.events?.find(e => e.name === 'catch');
  if (away && back && back.f > away.f + 1) for (const s of SIDES) {
    const v = ch[`weapon_${s}`]; if (!v) continue;
    const spin = v.slice(away.f, back.f).reduce((k, q, i, a) => k + (i ? Math.abs(q - a[i - 1]) : 0), 0); if (spin < 180) continue;
    const a = v[away.f], d = norm(v[back.f] - a), rest = a + d - v[back.f];
    for (let f = away.f; f < v.length; f++) v[f] = f <= back.f ? a + d * (f - away.f) / (back.f - away.f) : v[f] + rest;
  }
  const m: Motion = {
    format: MOTION_FORMAT, name, title: RIGKIT_TITLES[name] ?? name, fps: clip.fps, frames: clip.frames, loop: !!clip.loop,
    ...(clip.hold_end ? { hold: true } : {}),
    ...(clip.stride ? { stride: Math.round(clip.stride / leg * 1000) / 1000 } : {}), ...(clip.travel ? { travel: Math.round(clip.travel / leg * 1000) / 1000 } : {}),
    ...(clip.events?.length ? { events: clip.events.map(e => ({ f: e.f, name: e.name })) } : {}),
    ...(clip.slots?.face_expr?.length ? { face: clip.slots.face_expr.map(([f, v]) => [f, v] as [number, string]) } : {}),
    ch, ...(source ? { source } : {}),
  };
  return roundMotion(m);
}
