// 파일에 적어 남기는 경로.
import { sep } from 'node:path';

/** JSON에 적는 상대 경로. Windows의 \ 를 / 로 바꾼다. 다른 곳에서 \ 는 이름의 글자라 그대로 둔다. */
export const jsonPath = (path: string, separator: string = sep): string => (separator === '\\' ? path.replace(/\\/g, '/') : path);
