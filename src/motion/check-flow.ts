// 아. 균형과 점프, 자. 매끄러움과 이어짐, 마3. 먼 길로 도는 키. 파일 입출력 없음.
import { normDeg } from '../player/rig.js';
import { SIDES } from './format.js';
import { contacts, isRun, runs } from './check-gait.js';
import { Lines, pct } from './lines.js';
import { CheckContext, JOINTS, Probe, SEGMENTS } from './probe.js';
import { MOTION_LIMITS as L, MOTION_MEASURES as Q } from './rules.js';

/** 프레임마다 쓰러졌는지 (누웠거나 주저앉았는지). */
export function fallen(cx: CheckContext, p: Probe): boolean[] {
  const rest = cx.player.bonePoint('hip', cx.player.restWorld)[1], sub = p.fine.sub;
  return p.frames.low.map((_, f) => Math.abs(normDeg(p.fine.turns[f * sub].hip ?? 0)) >= Q.standLean.value || p.fine.joints[f * sub].hip[1] >= rest * Q.standHip.value);
}
/** 프레임마다 멈춘 자세인지: 관절이 모두 느린 때가 stillTime 넘게 이어진 곳. */
export function stillFrames(p: Probe): boolean[] {
  const { fine, H, clip } = p, m = fine.joints.length, names = JOINTS.filter(j => fine.joints[0][j]), slow = fine.joints.map((a, i) => { const j = i + 1 < m ? i + 1 : clip.loop ? 0 : i, b = fine.joints[j]; return names.every(k => Math.hypot(b[k][0] - a[k][0], b[k][1] - a[k][1]) / H * fine.rate < Q.still.value); });
  const ok = new Array(m).fill(false) as boolean[]; for (const [i0, k] of runs(slow, clip.loop)) if (k / fine.rate >= Q.stillTime.value) for (let i = 0; i < k; i++) ok[(i0 + i) % m] = true;
  return p.frames.low.map((_, f) => ok[f * fine.sub]);
}

export function checkBalance(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, fine, frames, H } = p, down = fallen(cx, p), still = stillFrames(p), loco = !!clip.speed && clip.loop;
  // 아1: 멈춘 자세에서 무게중심이 디딘 곳 위에 있는지. 바닥에 닿은 몸이면 어디든 디딘 곳으로 친다.
  let lean = -1e9, at = 0, n = 0; frames.com.forEach((x, f) => { const t = frames.touch[f]; if (!still[f] || !t) return; n++; const d = Math.max(t[0] - x, x - t[1]) / H; if (d > lean) { lean = d; at = f; } });
  if (n) out.put('아1', lean <= L.lean.value, 'warn', Math.max(0, lean), lean <= 0 ? `멈춘 자세에서 무게중심이 디딘 곳의 안쪽 (끝까지 키의 ${pct(-lean)})` : `멈춘 자세에서 무게중심이 디딘 곳 밖으로 키의 ${pct(lean)} 나감`, [], lean > 0 ? `${at}프레임` : ''); else out.note('아1', '재지 않음: 멈춘 자세가 없음');
  // 아3: 걷기와 달리기가 아닌데 두 발이 떠 있고, 몸의 다른 곳도 바닥에 닿지 않은 시간.
  if (!loco || !isRun(cx, clip)) {
    const c = contacts(cx, p), up = c.high.R.map((v, i) => Math.min(v, c.high.L[i]) > L.float.value && !frames.touch[Math.min(frames.touch.length - 1, Math.round(i / fine.sub))]), air = runs(up, clip.loop).reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]), t = air[1] / fine.rate, high = air[1] ? Math.max(...Array.from({ length: air[1] }, (_, i) => { const q = (air[0] + i) % up.length; return Math.min(c.high.R[q], c.high.L[q]); })) : 0;
    out.put('아3', t < L.floatTime.value, 'warn', t, t ? `바닥에 닿은 곳 없이 떠 있은 가장 긴 시간 ${t.toFixed(2)}초, 가장 높을 때 키의 ${pct(high)}` : '바닥에서 떨어지지 않음', ['float', 'floatTime'], t >= L.floatTime.value ? `${Math.round(air[0] / fine.sub)}프레임부터` : '');
  }
  // 아4: 쓰러져 멈춘 몸이 바닥에 닿아 있는지. 팔은 세지 않고, 누운 몸이면 발도 세지 않는다.
  if (!down.some(Boolean)) { if (clip.hold) out.note('아4', '재지 않음: 끝까지 누운 때가 없음'); return; }
  // 누운 것이 아니라 발로 딛고 쪼그려 앉은 자세는 발이 닿아 있으면 된다.
  let gap = -1e9, when = 0, seen = 0; down.forEach((q, f) => { if (!q || !(still[f] || (!clip.loop && f === down.length - 1))) return; seen++; const lying = Math.abs(normDeg(fine.turns[f * fine.sub].hip ?? 0)) >= Q.standLean.value, d = -(lying ? frames.low[f].body.d : Math.max(frames.low[f].body.d, frames.low[f].foot.d)); if (d > gap) { gap = d; when = f; } });
  const again = clip.loop && down.some(q => !q);
  if (!seen && !again) out.note('아4', '재지 않음: 쓰러져 멈춘 때가 없음');
  else out.put('아4', !again && gap <= L.lieGap.value, 'warn', Math.max(0, gap), again ? '쓰러졌다가 되풀이하면서 저절로 다시 일어섬' : `쓰러져 멈춘 몸과 바닥 사이가 키의 ${pct(Math.max(0, gap))}`, again ? [] : ['lieGap'], again ? '' : gap > L.lieGap.value ? `${when}프레임` : '');
}

export function checkFlow(cx: CheckContext, p: Probe, out: Lines): void {
  const { clip, fine, frames, H, n } = p, sub = fine.sub, m = fine.joints.length;
  // 마3: 이웃한 키가 180도 넘게 벌어졌거나, 재생기가 키 사이에서 180도 넘게 도는 곳.
  let turn = 0, turnAt = ''; for (const [b, v] of Object.entries(clip.rot)) for (let f = 1; f < v.length; f++) { const d = Math.abs(v[f] - v[f - 1]); if (d > turn) { turn = d; turnAt = `${b} ${f}프레임`; } }
  for (const b of Object.keys(fine.turns[0])) for (let f = 0; f + 1 < n + (clip.loop ? 1 : 0); f++) { let s = 0; for (let i = 0; i < sub; i++) s += normDeg(fine.turns[(f * sub + i + 1) % m][b] - fine.turns[(f * sub + i) % m][b]); if (Math.abs(s) > turn + 0.01) { turn = Math.abs(s); turnAt = `${b} ${(f + 1) % n}프레임`; } }
  out.put('마3', turn <= L.turn.value, 'warn', turn, `한 키에서 다음 키까지 가장 크게 ${turn.toFixed(0)}도 돎`, ['turn'], turn > L.turn.value ? turnAt : '');
  // 자1: 뼈마디의 길이.
  let len = 0, lenAt = ''; const rest = (b: string): [number, number] => cx.player.bonePoint(b, cx.player.restWorld);
  for (const [name, a, b] of SEGMENTS) { if (!fine.joints[0][a] || !fine.joints[0][b]) continue; const p0 = rest(a), q0 = rest(b), l0 = Math.hypot(q0[0] - p0[0], q0[1] - p0[1]); if (l0 < H * 0.01) continue; fine.joints.forEach((j, i) => { const v = Math.hypot(j[b][0] - j[a][0], j[b][1] - j[a][1]) / l0 - 1; if (Math.abs(v) > Math.abs(len)) { len = v; lenAt = `${name} ${Math.round(i / sub)}프레임`; } }); }
  const bad = len > L.stretchBad.value || -len > L.shrinkBad.value, warn = Math.abs(len) > L.lengthWarn.value;
  out.put('자1', !bad && !warn, bad ? 'error' : 'warn', Math.abs(len), Math.abs(len) < 0.0005 ? '뼈 길이가 변하지 않음' : `뼈가 가장 크게 ${pct(Math.abs(len))} ${len > 0 ? '늘어남' : '줄어듦'}`, ['lengthWarn', 'stretchBad', 'shrinkBad'], warn || bad ? lenAt : '');
  // 자2: 한 프레임 만에 튀었다 돌아온 각도, 한쪽으로 뚝 돈 각도, 골반이 옮겨진 거리.
  const bones = cx.rig.bones.map((b, i) => [b.name, i] as [string, number]).filter(([b]) => !(cx.rig.springs ?? []).some(s => s.bones.includes(b)) && !/_(el|kn)$/.test(b)), ang = frames.world.map(w => bones.map(([, i]) => Math.atan2(w[i][1], w[i][0]) * 180 / Math.PI)), pairs = clip.loop ? n : n - 1, d = (i: number, k: number): number => normDeg(ang[(i + 1) % n][k] - ang[i % n][k]);
  let jump = 0, jumpAt = '', snap = 0, snapAt = '', slip = 0, slipAt = '';
  bones.forEach(([b], k) => { for (let f = 0; f < pairs; f++) {
    const x = d(f, k), y = clip.loop || f + 1 < pairs ? d(f + 1, k) : 0;
    // 봐 주는 폭이 다른 뼈를 한 값으로 견주게, 기준에 대한 비로 잰다.
    if (/^(hip|chest|head|arm_._up|leg_._up)$/.test(b)) { const q = Math.abs(x) * clip.fps / 30 / (/^arm/.test(b) ? L.snapArm.value : L.snap.value); if (q > snap) { snap = q; snapAt = `${b} ${(f + 1) % n}프레임`; } }
    const v = (x * y < 0 ? Math.min(Math.abs(x), Math.abs(y)) : 0) / (/^(weapon_|arm_._lo|hand_|leg_._lo|foot_)/.test(b) ? L.jumpFast.value : L.jump.value); if (v > jump) { jump = v; jumpAt = `${b} ${(f + 1) % n}프레임`; }
  } });
  for (let f = 0; f < pairs; f++) { const a = fine.joints[f * sub].hip, b = fine.joints[((f + 1) * sub) % m].hip, v = Math.hypot(b[0] - a[0], b[1] - a[1]) / H * clip.fps / 30; if (v > slip) { slip = v; slipAt = `hip ${(f + 1) % n}프레임`; } }
  const deg = (r: number, w: string, fast: number, slow: number, re: RegExp): string => (r * (re.test(w) ? fast : slow)).toFixed(0), far = slip / L.snapMove.value, worst = Math.max(jump, snap, far);
  out.put('자2', worst <= 1, 'warn', worst, `튀었다 돌아온 각도 ${deg(jump, jumpAt, L.jumpFast.value, L.jump.value, /^(weapon_|arm_._lo|hand_|leg_._lo|foot_)/)}도, 1/30초 만에 돈 각도 ${deg(snap, snapAt, L.snapArm.value, L.snap.value, /^arm/)}도, 옮겨간 거리 키의 ${pct(slip)}`, ['jump', 'jumpFast', 'snap', 'snapArm', 'snapMove'], worst <= 1 ? '' : worst === jump ? jumpAt : worst === snap ? snapAt : slipAt);
  // 자3: 이음매의 한 걸음을 안쪽의 가장 큰 한 걸음과 견준다. 관절과 무기 끝이 옮겨간 거리로 잰다.
  if (clip.loop) {
    // 관절과 무기 끝마다 따로 견준다. 한꺼번에 가장 큰 걸음과 견주면, 빨리 옮기는 발 하나가 다른 곳의 덜컥임을 가린다. 거의 안 움직이는 곳은 뺀다.
    const names = JOINTS.filter(j => fine.joints[0][j]), arms = cx.rig.weapons ?? [], spot = frames.world.map((w, f) => [...names.map(j => fine.joints[f * sub][j]), ...arms.map(q => cx.player.bonePoint(q.bone, w, q.reach))]), label = [...names, ...arms.map(q => q.bone)];
    const step = (i: number, f: number): number => { const A = spot[f][i], B = spot[(f + 1) % n][i]; return Math.hypot(B[0] - A[0], B[1] - A[1]); };
    let r = 0, who = ''; label.forEach((b, i) => { let most = 0; for (let f = 0; f < n - 1; f++) most = Math.max(most, step(i, f)); const v = step(i, n - 1) / Math.max(most, H * Q.seamMove.value); if (v > r) { r = v; who = b; } });
    out.put('자3', r <= L.seam.value, 'warn', r, `이음매의 한 걸음이 같은 곳의 가장 큰 한 걸음의 ${r.toFixed(2)}배`, ['seam'], r > L.seam.value ? `${who} 이음매` : '');
  }
  // 라2: 뒤집힌 삼각형. 몸의 관절 밖에는 하나도 없어야 한다 (오류). 관절 안쪽은 바르게 굽혀도 조금 겹치고 천은 접히므로, 넓이로 보고 알리기만 한다.
  const most = (k: 'body' | 'soft') => frames.fold.map((q, f) => ({ ...q[k], f })).reduce((x, y) => (y.share > x.share ? y : x)), out1 = frames.fold.map((q, f) => ({ ...q.away, f })).reduce((x, y) => (y.count > x.count ? y : x)), fb = most('body'), fs = most('soft'), w = fb.share > fs.share ? fb : fs, hard = out1.count > L.foldBody.value;
  out.put('라2', !hard && w.share <= L.fold.value, hard ? 'error' : 'warn', hard ? out1.count : w.share, `관절 밖에서 뒤집힌 몸의 삼각형 ${out1.count}개, 관절 안쪽은 넓이의 ${pct(fb.share)}, 천과 무기는 ${pct(fs.share)}`, hard ? ['foldBody'] : ['fold'], hard ? `${out1.part} ${out1.f}프레임` : w.share > L.fold.value ? `${w.part} ${w.f}프레임` : '');
}
export { SIDES };
