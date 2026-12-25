// 실제 그림 없이도 도구를 돌려 볼 수 있게, 테스트용 가짜 파츠 시트와 그 기준 그림(조립된 모습)을 그려서 저장한다.
// 쓰는 법: npm run build && node examples/make-sample.mjs [cutArmTop] [thinWrist] [offColorHand] [prop] [hat] [marks]
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { drawPuppetSheet, drawPuppetReference } from '../dist/tests/helpers/puppet.js';
import { writePng } from '../dist/src/io/image.js';

const here = dirname(fileURLToPath(import.meta.url));
const opts = {};
for (const f of process.argv.slice(2)) opts[f] = true;
const name = Object.keys(opts).length ? `puppet_${Object.keys(opts).join('_')}` : 'puppet';
const file = join(here, 'puppet', `${name}_parts.png`);
await writePng(file, drawPuppetSheet(opts));
console.log(file);
// 기준 그림은 파츠 시트 옆에 <이름>_ref.png로 둔다. run이 알아서 찾는다.
const ref = join(here, 'puppet', `${name}_ref.png`);
await writePng(ref, drawPuppetReference(opts));
console.log(ref);
