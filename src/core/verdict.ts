// 검사 결과를 묶어 합격인지 정하는 공통 틀. 리그 검사와 동작 검사가 같이 쓴다. 파일 입출력 없음.
//
// 규칙 (madirig 검사 기준표 3장):
// - 출처 없는 기준은 혼자서 불합격을 내지 못한다. 오류로 적어도 경고로 내려간다.
// - 오류가 있으면 불합격, 경고나 묻기가 남으면 확인 필요, 재지 못한 검사가 있으면 판정 못 함이다.
// - 경고와 묻기는 그림을 보고 "괜찮다"고 답해야 풀리고, "문제가 있다"고 답하면 불합격이다.

/** 오류, 경고, 묻기, 알림. */
export type Grade = 'error' | 'warn' | 'ask' | 'info';
/** 합격, 확인 필요, 불합격, 판정 못 함. */
export type Verdict = 'pass' | 'review' | 'fail' | 'unjudged';

export const GRADE_KO: Record<Grade, string> = { error: '오류', warn: '경고', ask: '묻기', info: '알림' };
export const VERDICT_KO: Record<Verdict, string> = { pass: '합격', review: '확인 필요', fail: '불합격', unjudged: '판정 못 함' };

/**
 * 기준 하나. source가 없으면 임시 기준이다: 재서 알리기만 하고 불합격을 내지 않는다.
 * 뜻으로 정해지는 기준(뒤집힌 삼각형 0개 같은 것)은 source에 '정의'로 시작하는 글을 적는다. basis는 참고했지만 합격선의 출처는 아닌 글.
 */
export interface Limit { value: number; unit: string; about: string; source?: string; basis?: string }
export const isProvisional = (l: Pick<Limit, 'source'>): boolean => !l.source;

/** 검사 결과 한 줄. */
export interface CheckLine {
  /** 기준표의 번호 (예: 다1). */
  id: string;
  label: string;
  grade: Grade;
  /** 기준 안에 있는지. 재지 못했으면 false이고 unjudged에 까닭이 있다. */
  pass: boolean;
  value?: number;
  limit?: number;
  /** 사람이 읽는 잰 값. */
  text: string;
  /** 어느 관절, 파츠, 프레임인지. */
  where?: string;
  /** 출처 없는 기준으로 쟀다. */
  provisional?: true;
  /** 재지 못한 까닭. 합격으로 치지 않는다. */
  unjudged?: string;
  /** 넘었지만 봐준 까닭 (동작 파일에 미리 적어 둔 과장). 결과에 모두 보여 준다. */
  allowed?: string;
  /** 이 줄을 푸는 곳이 따로 있으면 그곳 (소품은 attach, 눈 확인은 제 질문들). 그런 줄은 lookId로 한 답으로 풀리지 않는다. */
  settledAt?: string;
  /** 문제 코드 (madirig explain). */
  code?: string;
  /** 보고 답할 그림. */
  show?: string;
  /** 다른 파츠가 덮어 숫자로는 알 수 없고 눈으로 봐야 아는 것. */
  unseen?: true;
  /** 이 줄이 무엇을 두고 한 말인지 가르는 값 (고른 관절 자리, 그림의 지문). 바뀌면 앞서 한 답은 쓰지 않는다. */
  about?: string;
  /** 질문 이름을 잰 글(text) 대신 이 값에 묶는다: 글의 숫자는 안마다 조금씩 달라도 보고 답할 것은 같을 때 (나16의 손). */
  same?: string;
}

/** 검사 결과 한 줄을 만든다. 기준에 출처가 없으면 오류를 경고로 내린다. */
export function checkLine(l: Omit<CheckLine, 'provisional' | 'limit'> & { limits?: Limit | Limit[] }): CheckLine {
  const { limits, ...rest } = l;
  const list = limits === undefined ? [] : Array.isArray(limits) ? limits : [limits];
  const loose = list.some(isProvisional);
  return {
    ...rest,
    grade: loose && l.grade === 'error' ? 'warn' : l.grade,
    ...(list.length === 1 ? { limit: list[0].value } : {}),
    ...(loose ? { provisional: true as const } : {}),
  };
}

/** 짧은 지문 (FNV-1a 32비트 두 번). 답이 어느 그림을 보고 한 답인지 묶는 데 쓴다. */
export function fingerprint(s: string): string {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b ^ (c + 0x9e), 0x01000193) >>> 0; }
  return a.toString(36).padStart(7, '0') + b.toString(36).padStart(7, '0');
}

/**
 * 보고 답하는 질문의 이름. 본 그림(about)이나 묻는 말의 뜻이 바뀌면 이름도 바뀌어, 옛 답으로 새 리그를 통과시키지 못한다.
 * 글에 적힌 잰 숫자만 다르면 같은 질문이다: 후보 1·2·3안에서 같은 부위·같은 경고가 숫자만 조금씩 달라
 * 후보마다 따로 묻던 것을 한 번만 묻고 답을 후보끼리 나눠 쓴다. 숫자가 달라진 것을 다시 물어야 하는 검사는
 * 그 값을 about이나 same에 적어 둔다 (동작 검사가 그렇게 한다).
 */
export function lookId(l: CheckLine): string {
  const said = l.same ?? l.text.replace(/#[0-9a-fA-F]{3,8}\b/g, '#').replace(/\d[\d,]*(?:\.\d+)?/g, '#');
  return `look_${l.id}${l.where ? `_${l.where.replace(/[^\w가-힣]+/g, '-')}` : ''}_${fingerprint([l.id, l.where ?? '', said, l.about ?? ''].join('|')).slice(0, 8)}`;
}

/** 답: 괜찮음, 문제 있음, 모르겠음. */
export type LookAnswer = 'ok' | 'problem' | 'unsure';
export const LOOK_OPTIONS: LookAnswer[] = ['ok', 'problem', 'unsure'];

export interface Judged {
  verdict: Verdict;
  /** 불합격을 낸 오류. */
  errors: CheckLine[];
  /** 그림을 보고 문제가 있다고 답한 경고와 묻기. */
  rejected: CheckLine[];
  /** 아직 답이 없는 경고와 묻기. */
  open: CheckLine[];
  /** 보고 괜찮다고 답한 경고와 묻기. */
  cleared: CheckLine[];
  /** 재지 못한 검사. */
  unjudged: CheckLine[];
  /** 적어 둔 까닭으로 봐준 것. */
  allowed: CheckLine[];
}

/**
 * 까닭을 적으면 봐줄 수 있는 검사 (기준표에 일부러 한 것을 봐준다고 적힌 번호). 다른 번호에 달린 allowed는 받지 않는다.
 * 동작 규칙표(motion/rules*.ts)에서 allow가 있는 번호와 같아야 한다. 규칙에 allow를 더하거나 빼면 여기도 같이 고친다 (tests/verdict.test.ts가 견준다).
 */
export const EXCUSABLE: readonly string[] = ['마3', '바4', '사1', '사8', '사9', '사10', '사12', '아3', '아5', '자1', '자6', '자7', '차1', '차2', '차3', '표13', '천7'];

/**
 * 검사 결과를 모아 합격, 확인 필요, 불합격, 판정 못 함 가운데 하나로 정한다. answers는 질문 이름(lookId) → 답.
 * need는 꼭 있어야 하는 검사의 번호다. 줄이 통째로 빠진 검사는 통과한 것이 아니라 재지 못한 것이다. 줄이 하나도 없어도 마찬가지다.
 */
export function judge(lines: CheckLine[], answers: Record<string, string | undefined> = {}, need: readonly string[] = []): Judged {
  const j: Judged = { verdict: 'pass', errors: [], rejected: [], open: [], cleared: [], unjudged: [], allowed: [] };
  for (const id of need) if (!lines.some(l => l.id === id)) j.unjudged.push({ id, label: '빠진 검사', grade: 'error', pass: false, text: `${id} 검사의 결과가 없어요`, unjudged: '검사할 것이 없었거나 검사가 돌지 않았어요' });
  if (!lines.length && !need.length) j.unjudged.push({ id: '-', label: '빠진 검사', grade: 'error', pass: false, text: '검사 결과가 하나도 없어요', unjudged: '아무것도 검사하지 않았어요' });
  for (const l of lines) {
    if (l.grade === 'info') continue;
    if (l.unjudged) { j.unjudged.push(l); continue; }
    if (l.pass) continue;
    if (l.allowed && EXCUSABLE.includes(l.id)) { j.allowed.push(l); continue; }
    // 출처 없는 기준은 오류로 적혀 있어도 경고로만 센다.
    if (l.grade === 'error' && !l.provisional) { j.errors.push(l); continue; }
    const a = l.settledAt ? undefined : answers[lookId(l)];
    if (a === 'problem') j.rejected.push(l); else if (a === 'ok') j.cleared.push(l); else j.open.push(l);
  }
  // 묻기는 답이 없다는 것 자체가 막힌 까닭이라, 재지 못한 것보다 먼저 묻지 않고 판정 못 함을 앞세운다: 답해도 합격이 되지 않기 때문이다.
  j.verdict = j.errors.length || j.rejected.length ? 'fail' : j.unjudged.length ? 'unjudged' : j.open.length ? 'review' : 'pass';
  return j;
}

/** 한 안에서 사람이 볼 것의 수: 오류(문제가 있다고 답한 것 포함), 답할 것, 재지 못한 것. 보고서와 한눈에 보기가 같이 쓴다. */
export function countLines(checks: ReadonlyArray<CheckLine & { look?: { state: string } }>): { errors: number; open: number; unjudged: number } {
  const on = checks.filter(l => !l.pass && l.grade !== 'info');
  return {
    errors: on.filter(l => !l.unjudged && !(l.allowed && EXCUSABLE.includes(l.id)) && (l.look ? l.look.state === 'rejected' : l.grade === 'error')).length,
    open: on.filter(l => !l.unjudged && l.look?.state === 'open').length,
    unjudged: on.filter(l => l.unjudged).length,
  };
}

/** 좋은 결과가 앞에 오게 견주는 값. */
export const verdictRank = (v: Verdict): number => ({ pass: 0, review: 1, unjudged: 2, fail: 3 })[v];
