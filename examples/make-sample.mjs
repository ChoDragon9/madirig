// 실제 그림 없이도 도구를 돌려 볼 수 있게, 테스트용 가짜 파츠 시트를 그려서 저장한다.
// 쓰는 법: npm run build && node examples/make-sample.mjs [cutArmTop] [thinWrist] [offColorHand] [prop]
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { drawPuppetSheet } from '../dist/tests/helpers/puppet.js';
import { writePng } from '../dist/src/io/image.js';

const here = dirname(fileURLToPath(import.meta.url));
const opts = {};
for (const f of process.argv.slice(2)) opts[f] = true;
const name = Object.keys(opts).length ? `puppet_${Object.keys(opts).join('_')}` : 'puppet';
const file = join(here, 'puppet', `${name}_parts.png`);
await writePng(file, drawPuppetSheet(opts));
console.log(file);
