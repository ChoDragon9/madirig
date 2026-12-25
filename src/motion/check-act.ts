// 차. 연출과 전투. 파일 입출력 없음.
import { invert, apply } from '../player/rig.js';
import { SIDES } from './format.js';
import { Lines, pct } from './lines.js';
import { alphaAt, CheckContext, insidePart, Probe } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';
import { normDeg } from '../player/rig.js';

export function checkAct(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, frames, H, n } = p, { rig, player } = cx;
  // 차1: 던지는 동작은 날아가 맞는 때가 아니라 손을 떠나는 때를 본다.
  const hit = clip.events?.find(e => e.name === 'throw') ?? clip.events?.find(e => e.name === 'hit');
  if (hit && !clip.loop && hit.f >= 2) {
    // 때리는 순간 크게 움직이는 손이나 무기 끝마다, 때리는 쪽 반대로 물러났던 거리를 잰다.
    const h = Math.round(hit.f), strike = frames.world.map(w => { const c = player.bonePoint('hip', w); return [...(rig.weapons ?? []).map(q => player.bonePoint(q.bone, w, q.reach)), ...SIDES.filter(s => player.index.has(`hand_${s}`)).map(s => player.bonePoint(`hand_${s}`, w))].map(q => [q[0] - c[0], q[1] - c[1]]); }); let back = 0, at = 0;
    for (let q = 0; q < strike[0].length; q++) {
      const p1 = strike[h][q], p0 = strike[Math.max(0, h - 3)][q], vx = p1[0] - p0[0], vy = p1[1] - p0[1], l = Math.hypot(vx, vy); if (l < H * Q.strikeMove.value) continue;
      for (let f = 0; f < h; f++) { const b = ((strike[0][q][0] - strike[f][q][0]) * vx + (strike[0][q][1] - strike[f][q][1]) * vy) / l / H; if (b > back) { back = b; at = f; } }
    }
    out.put('차1', back >= L.windup.value, 'warn', back, `때리는 쪽 반대로 키의 ${pct(back)} 물러남, 때리는 순간 ${(hit.f / clip.fps).toFixed(2)}초`, ['windup'], back < L.windup.value ? `${at}프레임` : '');
  }
  // 차2: 얼굴을 이어서 가린 시간. 도는 동작은 두 바퀴를 이어 본다.
  if (cx.face?.n) {
    const fc = clip.loop ? [...frames.face, ...frames.face] : frames.face; let run = 0, best = 0, from = 0; fc.forEach((s, f) => { if (s >= Q.faceShare.value) { run++; if (run > best) { best = run; from = f - run + 1; } } else run = 0; });
    const t = Math.min(best, n) / clip.fps; out.put('차2', t <= L.face.value + 1e-6, 'warn', t, `얼굴의 절반 넘게 가린 채 이어진 시간 ${t.toFixed(2)}초`, ['face'], t > L.face.value + 1e-6 ? `${from % n}프레임부터` : '');
  }
  // 차4: 움직이는 동안의 앞뒤는 숫자로 재지 못한다. 팔이나 무기가 몸과 가장 많이 겹치는 순간을 골라, 그 그림을 보고 답하게 한다.
  const most = frames.cross.reduce((b, v, f) => (v > frames.cross[b] ? f : b), 0);
  out.put('차4', false, 'ask', frames.cross[most], frames.cross[most] > 0 ? `팔이나 무기가 머리와 몸통의 ${pct(frames.cross[most])}와 겹치는 순간. 무엇이 앞이고 무엇이 뒤인지 맞는지 overlaps.webp에서 봐 주세요` : '팔과 무기가 몸과 겹치지 않는 동작. 머리카락과 옷의 앞뒤가 맞는지 overlaps.webp에서 봐 주세요', [], `${most}프레임`);
  // 차3: 손잡이가 손 그림 안에 있고, 움직이는 동안 손안의 같은 자리에 있는지.
  const px = H / Q.view.value;
  // 손이 아니라 팔 뼈에 붙은 무기는 손목을 꺾는 순간 손에서 벗어난다. setup.json의 weapons에 적지 않고 place로 붙였을 때 생긴다.
  for (const q of rig.parts) if (/^arm_[RL]_(up|lo)$/.test(q.bone) && !/^arm_[RL]$/.test(q.name) && WEAPON_NAME.test(q.name)) out.put('차3', false, 'warn', 0, `${q.name}가 손이 아니라 ${q.bone} 뼈를 따라 움직임. 손에 쥔 무기면 setup.json의 weapons에 적어 주세요`, ['grip'], q.name);
  for (const w of rig.weapons ?? []) {
    const hand = rig.parts.find(q => q.name === `hand_${w.hand}`), hi = player.index.get(`hand_${w.hand}`), im = images(cx, `hand_${w.hand}`); if (!hand || hi === undefined || !im) { out.note('차3', `재지 못함: ${w.part}을 쥔 손 그림이 없음`); continue; }
    const own = rig.parts.find(q => q.name === w.part), oi = images(cx, w.part), g = player.bonePoint(w.bone, player.restWorld), bare = own && oi ? nearInk(own, oi, g, px * 6) / px : 0, out1 = nearInk(hand, im, g, px * 6) / px, off = Math.max(out1, bare), first = apply(invert(player.restWorld[hi]), g[0], g[1]);
    let slip = 0, at = 0; frames.world.forEach((m, f) => { const q = player.bonePoint(w.bone, m), v = apply(invert(m[hi]), q[0], q[1]), d = Math.hypot(v[0] - first[0], v[1] - first[1]) / px; if (d > slip) { slip = d; at = f; } });
    const v = Math.max(off, slip); out.put('차3', v <= L.grip.value, 'warn', v, off > L.grip.value ? `${bare > out1 ? `쥔 자리가 ${w.part}의 그림에서` : `${w.part}의 손잡이가 손 그림에서`} ${off >= 6 ? '6px 넘게' : `${off.toFixed(1)}px`} 벗어남` : `${w.part}의 손잡이가 손안에서 ${slip.toFixed(1)}px 옮겨감`, ['grip'], v > L.grip.value ? (off > L.grip.value ? w.part : `${w.part} ${at}프레임`) : '');
    // 주먹 안에서 돈 각도는 근거를 찾지 못해 숫자만 적는다.
    let spin = 0, sat = 0; (clip.rot[w.bone] ?? []).forEach((q, f) => { if (Math.abs(normDeg(q)) > spin) { spin = Math.abs(normDeg(q)); sat = f; } }); if (spin > 0.5) out.note('차3', `${w.part}가 쥔 손 안에서 기본 자세보다 가장 크게 ${spin.toFixed(0)}도 돎 (기준 없음, 잰 값만)`, spin, false, `${w.bone} ${sat}프레임`);
  }
}
/** 이름으로 알 수 있는 무기. */
const WEAPON_NAME = /sword|blade|spear|lance|staff|rod|wand|hammer|mace|axe|bow|dagger|knife|gun|shield|fan|weapon|whip|scythe|katana|칼|검|창|지팡이|망치|도끼|활|방패|부채|무기/i;
const images = (cx: CheckContext, n: string) => cx.images.get(n);
/** 점에서 파츠의 그려진 부분까지의 거리 (리그 px). far보다 멀면 far. */
function nearInk(part: CheckContext['rig']['parts'][number], im: Parameters<typeof alphaAt>[0], g: [number, number], far: number): number {
  const on = (x: number, y: number): boolean => insidePart(part, { vertexStart: 0 }, part.vertices, im, x, y); if (on(g[0], g[1])) return 0;
  for (let r = far / 24; r < far; r += far / 24) for (let k = 0; k < 24; k++) if (on(g[0] + r * Math.cos(k * Math.PI / 12), g[1] + r * Math.sin(k * Math.PI / 12))) return r;
  return far;
}
