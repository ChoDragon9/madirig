// 테스트가 같이 쓰는 준비물: 가짜 인형을 돌릴 때 "그림을 보고 한 답"을 넣어 준다.
//
// 인형의 팔은 무늬 없는 곧은 팔이라, 기준 그림으로는 좌우 방향을 가릴 수 없다 (검사 기준표 나5: 가리지 못하면 묻는다).
// 다른 것을 시험하는 테스트가 이 질문에서 멈추지 않게, 그림을 보고 "같은 방향"이라고 답한 것으로 넣어 준다.
// 질문 이름에는 넣은 그림들의 지문이 들어가서 그림마다 다르다. 그래서 그림 파일을 쓴 뒤에 이름을 만든다.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256File } from '../../src/io/image.js';
import { hairId, lookAbout, placeId, viewId } from '../../src/cli/run.js';
import { gateLookId, limbsWhere } from '../../src/core/anatomy.js';

/** 키는 '<표 번호>:<어디>', 값은 ok, problem, unsure. 어디는 파츠 이름이고, 두 발끝(나4)은 feet, 시트가 보는 쪽(나7)은 sheet다. */
export type Looks = Record<string, string>;
/**
 * 기준 그림으로 좌우를 가리지 못한 파츠는 모두 "같은 방향"이라고 답한 것으로 친다.
 * 손목(나15)도 답해 둔다: 테스트는 손 인식 모델을 끄고 돌려서, 손목을 맞는 끝에서 찾았는지 견줄 것이 없어 묻는다.
 * 팔다리의 앞뒤(나9)도 답해 둔다: 굽은 팔처럼 두 팔이 서로 다른 인형에서만 묻는다.
 * 손목 질문은 파츠 번호로 묻는다 (hand_<번호>). 인형의 손이 몇 번인지는 시트마다 달라서 있을 만한 번호를 모두 넣어 둔다.
 */
export const LOOKS_OK: Looks = {
  ...Object.fromEntries(['torso', 'head', 'hair_front', 'hair_back', 'arm_R', 'arm_L', 'leg_R', 'leg_L'].map(p => [`나5:${p}`, 'ok'])),
  '나9:limbs': 'ok',
  ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`나15:hand_${i + 1}`, 'ok'])),
  // 기준 그림에서 못 찾은 파츠(인형의 뒷머리는 거의 가려져 있다), 손 그림이 온전한지, 부위가 섞이지 않았는지, 기준 그림 자체가 맞는지.
  // 기준 그림에 틀려 보이는 곳이 있을 때의 질문(가13:ref_wrong)은 넣지 않는다: 그 질문이 뜻밖에 나오면 테스트가 멈춰야 한다.
  '가6:match': 'ok', '가11:hands': 'ok', '가12:parts': 'ok', '가13:ref': 'ok',
  // 손 크기(나16)는 잰 값에 묶인 질문이라 seeScale()이 답한다. 손 크기를 시험하는 테스트는 이 줄을 빼고 돌린다.
  '나16': 'ok',
  // 기준 그림과 견준 다리와 팔의 자리(나18)도 잰 값에 묶인 질문이다. 인형의 기준 그림은 팔이 어깨 밖에 붙어 있어서 팔이 3%쯤 짧게 재진다. 나18을 시험하는 테스트는 이 줄을 빼고 돌린다.
  '나18': 'ok',
};

/** 시트와 기준 그림 파일에서 질문 이름을 만든다 (run이 만드는 이름과 같다). */
export async function lookNames(looks: Looks, sheet: string, refPath: string | null): Promise<Record<string, string>> {
  const about = lookAbout([await sha256File(sheet)], refPath ? await sha256File(refPath) : '');
  // 답은 조각 번호에 묶인다. 인형의 파츠가 몇 번인지는 시트마다 달라서, 있을 만한 번호(1~24)를 모두 넣어 둔다:
  // 파츠 하나를 묻는 질문은 번호 하나, 두 발끝(feet)과 보는 쪽(sheet)은 두 다리의 번호 쌍. 번호가 이름에 들어 있는 질문(hand_<번호> 등)은 그대로.
  const ids = Array.from({ length: 24 }, (_, i) => i + 1);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(looks)) {
    const [table, where] = k.split(':'); if (!where) continue;
    if (where === 'limbs') {
      // 인형 시트에서는 R과 L이 늘 이웃한 번호이고, 두 팔이 두 다리보다 앞 번호다.
      const pair = (r: number): { idR: number; idL: number } => ({ idR: r, idL: r + 1 });
      for (const a of ids) { out[gateLookId(table, limbsWhere([pair(a)]), about)] = v; for (const b of ids) if (a + 1 < b) out[gateLookId(table, limbsWhere([pair(a), pair(b)]), about)] = v; }
    } else if (where === 'parts' || where === 'ref') out[gateLookId(table, where, about)] = v;
    // 손 질문은 손 조각들(하나나 둘)에, 못 찾은 파츠 질문은 그 조각들(셋까지)에 묶인다.
    else if (where === 'hands' || where === 'match') {
      for (const a of ids) { out[gateLookId(table, where, about, [a])] = v; for (const b of ids) if (a < b) { out[gateLookId(table, where, about, [a, b])] = v; if (where === 'match') for (const c of ids) if (b < c && c <= 14) out[gateLookId(table, where, about, [a, b, c])] = v; } }
    } else if (/_\d+$/.test(where)) out[gateLookId(table, where, about)] = v;
    else if (where === 'feet' || where === 'sheet') { for (const a of ids) for (const b of ids) if (a < b) out[gateLookId(table, where, about, [a, b])] = v; }
    else for (const id of ids) out[gateLookId(table, where, about, [id])] = v;
  }
  return out;
}

/**
 * 인형은 주먹의 손목이 팔보다 가늘어서 madirig가 손을 1.35배로 키우고, 파츠 배율(가9)을 보고 답하라고 한다.
 * 그 주먹은 손 인식 모델이 알아보지 못하고 키운 뒤에는 어른의 1.5배라서, 손 크기(나16)도 보고 답하라고 한다.
 * 결과에 남은 것이 이 질문들과 눈 확인(차9)뿐이면, 이 질문들에만 "괜찮다"고 답을 더하고 true를 준다 (그러면 한 번 더 돌린다).
 * 기준 그림과 견준 자리(나18)도 같다. looks에 나16이나 나18이 없으면 그것에는 답하지 않는다. 다른 것이 하나라도 남아 있으면 건드리지 않는다. 두 질문은 잰 값에 묶여 있어서 돌리기 전에는 이름을 알 수 없다.
 */
export async function seeScale(dir: string, answers: string, looks: Looks = LOOKS_OK): Promise<boolean> {
  type Lines = Array<{ id: string; where?: string; look?: { id: string; state: string } }>;
  const size = (l: Lines[number]): boolean => l.id === '나16' && l.where === '손';
  const report = await readFile(join(dir, 'report.json'), 'utf8').then(s => JSON.parse(s) as { candidates?: Array<{ checks: Lines }> }).catch(() => null);
  const open = (v: Lines): Lines => v.filter(l => l.look?.state === 'open');
  if (!report?.candidates?.length || !open(report.candidates[0].checks).every(l => l.id === '가9' || l.id === '차9' || l.id === '나18' || size(l))) return false;
  const ids = report.candidates.flatMap(c => open(c.checks)).filter(l => l.id === '가9' || looks['나16'] === 'ok' && size(l) || looks['나18'] === 'ok' && l.id === '나18').map(l => l.look!.id);
  if (!ids.length) return false;
  const given = JSON.parse(await readFile(answers, 'utf8')) as { checks?: Record<string, string> };
  await writeFile(answers, JSON.stringify({ ...given, checks: { ...(given.checks ?? {}), ...Object.fromEntries(ids.map(i => [i, 'ok'])) } }));
  return true;
}

/**
 * 눈 확인의 짧은 이름(hair, view, place_<파츠>)을 이 그림을 본 답의 이름으로 바꾼다. 다른 이름은 그대로 둔다.
 * run은 이 답을 본 그림과 조각 번호에 묶는다. 인형의 조각 번호는 시트마다 달라서 있을 만한 번호(1~24)를 모두 넣는다. 옮긴 자리(nudge)의 답은 넣지 않는다.
 */
export async function eyeNames(checks: Record<string, string>, sheet: string, refPath: string | null): Promise<Record<string, string>> {
  const about = lookAbout([await sha256File(sheet)], refPath ? await sha256File(refPath) : ''), ids = Array.from({ length: 24 }, (_, i) => i + 1), out: Record<string, string> = {};
  for (const [k, v] of Object.entries(checks)) {
    if (k === 'view') out[viewId(about)] = v;
    else if (k === 'hair') { for (const a of ids) for (const b of ids) out[hairId(about, a, b)] = v; }
    else if (/^place_/.test(k) && !/_[0-9a-z]{8}$/.test(k)) { // 이미 바꾼 이름은 그대로 둔다 (같은 답 파일을 여러 번 쓰는 테스트)
      for (const a of ids) for (const b of ids) out[placeId(about, k.slice(6), a, b)] = v;
    } else out[k] = v;
  }
  return out;
}

/** 답 파일을 dir에 쓰고 그 경로를 돌려준다. --answers로 넘긴다. more는 이름을 아는 질문(눈 확인)의 답이다. */
export async function writeLookAnswers(dir: string, sheet: string, refPath: string | null, looks: Looks = LOOKS_OK, more: Record<string, string> = {}): Promise<string> {
  const file = join(dir, 'look-answers.json');
  await writeFile(file, JSON.stringify({ checks: { ...(await lookNames(looks, sheet, refPath)), ...(await eyeNames(more, sheet, refPath)) } }));
  return file;
}
