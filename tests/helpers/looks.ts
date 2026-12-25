// 테스트가 같이 쓰는 준비물: 가짜 인형을 돌릴 때 "그림을 보고 한 답"을 넣어 준다.
//
// 인형의 팔은 무늬 없는 곧은 팔이라, 기준 그림으로는 좌우 방향을 가릴 수 없다 (검사 기준표 나5: 가리지 못하면 묻는다).
// 다른 것을 시험하는 테스트가 이 질문에서 멈추지 않게, 그림을 보고 "같은 방향"이라고 답한 것으로 넣어 준다.
// 질문 이름에는 넣은 그림들의 지문이 들어가서 그림마다 다르다. 그래서 그림 파일을 쓴 뒤에 이름을 만든다.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256File } from '../../src/io/image.js';
import { lookAbout } from '../../src/cli/run.js';
import { gateLookId } from '../../src/core/anatomy.js';

/** 키는 '<표 번호>:<어디>', 값은 ok, problem, unsure. 어디는 파츠 이름이고, 두 발끝(나4)은 feet, 시트가 보는 쪽(나7)은 sheet다. */
export type Looks = Record<string, string>;
/** 기준 그림으로 좌우를 가리지 못한 파츠는 모두 "같은 방향"이라고 답한 것으로 친다. */
export const LOOKS_OK: Looks = Object.fromEntries(['torso', 'head', 'hair_front', 'hair_back', 'arm_R', 'arm_L', 'leg_R', 'leg_L'].map(p => [`나5:${p}`, 'ok']));

/** 시트와 기준 그림 파일에서 질문 이름을 만든다 (run이 만드는 이름과 같다). */
export async function lookNames(looks: Looks, sheet: string, refPath: string | null): Promise<Record<string, string>> {
  const about = lookAbout([await sha256File(sheet)], refPath ? await sha256File(refPath) : '');
  return Object.fromEntries(Object.entries(looks).map(([k, v]) => { const [table, where] = k.split(':'); return [gateLookId(table, where, about), v]; }));
}

/** 답 파일을 dir에 쓰고 그 경로를 돌려준다. --answers로 넘긴다. more는 이름을 아는 질문(눈 확인)의 답이다. */
export async function writeLookAnswers(dir: string, sheet: string, refPath: string | null, looks: Looks = LOOKS_OK, more: Record<string, string> = {}): Promise<string> {
  const file = join(dir, 'look-answers.json');
  await writeFile(file, JSON.stringify({ checks: { ...(await lookNames(looks, sheet, refPath)), ...more } }));
  return file;
}
