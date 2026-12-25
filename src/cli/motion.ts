// motion: 기본 동작 목록을 보이고, 밖에서 받은 동작 파일을 madirig 동작으로 바꾼다.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { FACES, STYLES } from '../motion/library.js';
import { motionFromSkeleton, matchJoints, ProjectOptions } from '../motion/skeleton.js';
import { sampleCount } from '../motion/format.js';
import { styleMotions } from './animate.js';
import { openForeign } from './motionfile.js';
import { EXIT, out } from './main.js';

export interface MotionImportOptions extends Omit<ProjectOptions, 'map'> { file: string; out?: string; /** 파일에 동작이 여럿일 때 하나를 고른다 (이름이나 번호). */ clip?: string; map?: string }

export async function cmdMotionList(style?: string): Promise<number> {
  if (!style) { out({ status: 'ok', styles: STYLES, faces: FACES, usage: 'madirig motion list <묶음>으로 그 묶음의 동작을 봐요' }); return EXIT.OK; }
  const list = await styleMotions(style);
  out({ status: 'ok', style, title: STYLES[style], motions: list.map(m => ({ name: m.name, title: m.title, seconds: Math.round(m.frames / m.fps * 100) / 100, loop: m.loop, events: (m.events ?? []).map(e => ({ name: e.name, at: Math.round(e.f / m.fps * 100) / 100 })), faces: [...new Set((m.face ?? []).map(f => f[1]))] })) });
  return EXIT.OK;
}

export async function cmdMotionImport(o: MotionImportOptions): Promise<number> {
  if (o.name !== undefined && !/^[\w가-힣-]+$/.test(o.name)) throw new Error(`이름은 글자, 숫자, _, -만 쓸 수 있어요: ${o.name}`);
  if (o.fps !== undefined && !(o.fps >= 1 && o.fps <= 240)) throw new Error(`--fps는 1에서 240 사이여야 해요 (${o.fps}).`);
  if (o.from !== undefined && o.from < 0 || o.to !== undefined && o.to <= (o.from ?? 0)) throw new Error(`--from과 --to의 구간이 이상해요 (${o.from ?? 0}~${o.to}).`);
  if (o.hit !== undefined && o.loop) throw new Error('--hit은 도는 동작(--loop)에 쓸 수 없어요. 때리는 순간이 있는 동작은 --no-loop로 가져와 주세요.');
  const clips = await openForeign(o.file);
  const pick = o.clip === undefined ? (clips.length === 1 ? clips : []) : clips.filter((c, i) => c.name === o.clip || String(i + 1) === o.clip);
  if (!pick.length) {
    out({ status: 'needs_input', reason: 'CLIP_CHOICE', message: o.clip === undefined ? '파일에 동작이 여럿이에요. --clip으로 하나를 골라 주세요.' : `${o.clip} 동작이 없어요.`, clips: clips.map((c, i) => ({ number: i + 1, name: c.name, seconds: Math.round(c.duration * 100) / 100 })) });
    return EXIT.NEEDS_INPUT;
  }
  const c = pick[0], map = o.map ? JSON.parse(await readFile(o.map, 'utf8')) as Record<string, string> : undefined, found = matchJoints(c.joints, map);
  if (found.missing.length) {
    out({ status: 'needs_input', reason: 'JOINTS_UNKNOWN', message: `사람 관절을 다 찾지 못했어요: ${found.missing.join(', ')}. {"역할": "관절 이름"} 파일을 만들어 --map으로 주세요.`, found: Object.fromEntries(Object.entries(found.at).map(([r, i]) => [r, c.joints[i].name])), joints: c.joints.map(j => j.name) });
    return EXIT.NEEDS_INPUT;
  }
  const { file, out: to, clip: _clip, map: _map, ...rest } = o;
  void _clip; void _map;
  const m = motionFromSkeleton(c, { ...rest, map, source: file.replace(/^.*[\\/]/, '') }), path = to ?? `${m.name}.motion.json`;
  await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(m));
  out({ status: 'ok', out: path, name: m.name, seconds: Math.round(m.frames / m.fps * 100) / 100, frames: sampleCount(m), loop: m.loop, stride: m.stride ?? null, travel: m.travel ?? null, events: m.events ?? [], notes: m.notes ?? [], use: `madirig animate <리그> --motions ${path}` });
  return EXIT.OK;
}
