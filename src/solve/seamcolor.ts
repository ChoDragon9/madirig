// 관절 양쪽 살갗의 색이 이어지는지 잰다 (기준표 다7). 값 하나로 가르지 않고 기준 그림의 같은 자리와 견준다. 파일 입출력 없음.
import { Lab, rgbToLab, deltaE, luma } from '../core/color.js';
import { Raster } from '../core/raster.js';
import { Limit } from '../core/verdict.js';
import { Xf, xfApply } from '../core/assemble.js';

/** 기준 그림의 같은 자리보다 이만큼 넘게 다르면 보고 정하게 한다. */
export const COLOR_LIMIT: Limit = {
  value: 1.8, unit: 'ΔE', about: '관절 양쪽의 색 차이가 기준 그림의 같은 자리보다 더 큰 만큼',
  basis: '색 차이 1.8을 넘으면 절반이 받아들이지 않는다 (치과 색 맞추기, 기준표 [21]). 기준 그림과의 차이에 옮겨 쓴 것이라 임시',
};
/** 살색에서 이보다 벗어난 색은 장갑이나 소매로 보고 견주지 않는다 (ΔE). */
export const SKIN_FAR = 22;
/** 색의 진하기가 그 캐릭터의 살색의 이만큼도 안 되면 살이 아니라 옅은 옷이다 (임시). */
const PALE = 0.6;
/** 외곽선처럼 어두운 점은 빼고 잰다. */
const DARK = 90;

/**
 * 관절에서 dir 쪽 반원 고리의 가운데 색 (칸마다 L, a, b의 중앙값). sample은 관절에서 잰 (vx, vy)의 색을 준다 (없으면 null).
 * 평균이 아니라 중앙값을 쓴다: 외곽선이 번진 점과 곁에 걸친 옷이 섞여도 살갗의 색이 나온다.
 */
export function sideColor(sample: (vx: number, vy: number) => [number, number, number] | null, w: number, dir: [number, number]): Lab | null {
  const v: [number[], number[], number[]] = [[], [], []], step = Math.max(1, w / 40);
  for (let vy = -w * 0.7; vy <= w * 0.7; vy += step) for (let vx = -w * 0.7; vx <= w * 0.7; vx += step) {
    const d = Math.hypot(vx, vy);
    if (d < w * 0.12 || d > w * 0.7 || vx * dir[0] + vy * dir[1] <= 0) continue;
    const c = sample(vx, vy);
    if (!c || luma(c[0], c[1], c[2]) < DARK) continue;
    const lab = rgbToLab(c[0], c[1], c[2]);
    for (let k = 0; k < 3; k++) v[k].push(lab[k]);
  }
  const mid = (q: number[]): number => q.sort((a, b) => a - b)[q.length >> 1];
  return v[0].length >= 12 ? [mid(v[0]), mid(v[1]), mid(v[2])] : null;
}
/**
 * 두 쪽 다 살갗이면 색 차이, 아니면 null (옷과 살이 만나는 곳은 색이 다른 것이 정상).
 * 이것만으로 볼지 말지 정하면 안 된다: 목만 샛노랗게 그려지면 살색에서 멀어서 옷으로 보인다. 기준 그림에서 살갗인 자리면 리그의 색이 멀어도 견준다.
 */
/**
 * 받는 쪽(아래팔, 목)이 맨살인지. 크림색이나 흰 소매는 살색과의 차이는 작아도 색이 옅다. 그늘진 살은 어두워져도 색의 진하기가 남는다.
 * 그늘진 크림색, 베이지색 소매는 색의 진하기만으로는 살과 비슷해서, 붉은 기(a*)도 그 캐릭터 살색의 PALE배는 되어야 살로 본다.
 * 가히리 시트 18벌에서 잰 손목: 맨살은 살색의 0.86배에서 1.11배, 옅은 소매와 금색 소매는 0.62배 아래였다 (임시).
 * 살색 자체에 붉은 기가 없는(a*가 0 이하) 캐릭터는 붉은 기로 가를 수 없어 이 조건을 보지 않는다. 그 캐릭터의 살색과 똑같은 색은 늘 맨살이다.
 */
export const bareSkin = (side: Lab | null, skin: Lab | null | undefined): boolean =>
  !!side && !!skin && nearSkin(side, skin) && Math.hypot(side[1], side[2]) >= PALE * Math.hypot(skin[1], skin[2]) && (skin[1] <= 0 || side[1] >= PALE * skin[1]);

/** 살색에 가까운 색인지. 가까운데 bareSkin이 아니면 옷인지 살인지 확신하지 못하는 곳이라, 알림으로 넘기지 않고 보고 답하게 한다. */
export const nearSkin = (side: Lab | null, skin: Lab | null | undefined): boolean => !!side && !!skin && deltaE(side, skin) < SKIN_FAR;

export function skinDelta(child: Lab | null, parent: Lab | null, skin: Lab | null): number | null {
  return child && parent && skin && deltaE(child, skin) < SKIN_FAR && deltaE(parent, skin) < SKIN_FAR ? deltaE(child, parent) : null;
}

/** 기준 그림의 한 관절: 자식과 부모 파츠의 (시트 → 기준 그림) 변환. 부모를 찾지 못했으면 자식의 변환을 같이 쓴다. */
export interface RefSeam { ref: Raster; child: Xf; parent?: Xf }

/** 기준 그림의 같은 자리에서 관절 양쪽의 색 차이. 가려졌거나 살갗이 아니면 null. width는 자식 시트의 px. */
export function refSkinDelta(s: RefSeam, childAt: [number, number], parentAt: [number, number], width: number, childDir: [number, number], parentDir: [number, number], skin: Lab): number | null {
  const side = (xf: Xf, at: [number, number], dir: [number, number]): Lab | null => sideColor((vx, vy) => {
    const [x, y] = xfApply(xf, at[0] + vx, at[1] + vy), px = Math.floor(x), py = Math.floor(y);
    if (px < 0 || py < 0 || px >= s.ref.w || py >= s.ref.h) return null;
    const o = (py * s.ref.w + px) * 4, D = s.ref.data;
    return D[o + 3] >= 128 ? [D[o], D[o + 1], D[o + 2]] : null;
  }, width, dir);
  return skinDelta(side(s.child, childAt, childDir), s.parent ? side(s.parent, parentAt, parentDir) : side(s.child, childAt, parentDir), skin);
}
