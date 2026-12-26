// npm run review가 바뀐 줄에만 쓴다 (알림). 모양과 서식은 보지 않는다.
// 끄거나 줄인 규칙은 2026-12-26에 저장소 전체를 돌려, 고칠 것이 없는 지적만 내던 것이다.
import tseslint from 'typescript-eslint';

const ANY = ['no-explicit-any', 'no-unsafe-argument', 'no-unsafe-assignment', 'no-unsafe-call', 'no-unsafe-member-access', 'no-unsafe-return'];
export default tseslint.config(
  { ignores: ['dist/', 'out/'] },
  {
    files: ['**/*.ts'],
    extends: tseslint.configs.recommendedTypeChecked,
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      // node:test의 test()는 기다리지 않아도 실행기가 기다린다 (555건 모두 이것).
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', name: ['test', 'it', 'describe'], package: 'node:test' }] }],
      // 쓰지 않는다는 표시(_)를 붙인 이름과, 나머지를 고르려고 꺼낸 이름은 봐준다.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_', ignoreRestSiblings: true }],
      'prefer-const': ['error', { destructuring: 'all' }],
      // 없어도 되는 `!`와 `as`: 동작이 같고 모양만의 지적이다 (74건).
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      // 글에 배열이나 null을 끼우는 것은 이 저장소가 일부러 쓰는 방식이다 (31건).
      '@typescript-eslint/restrict-template-expressions': 'off',
      // `new Array(n)`과 `new Map()`이 any라서 나오는 지적뿐이었다 (4건). 진짜 any를 부르거나 여는 것은 no-unsafe-call과 no-unsafe-member-access가 잡는다.
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      // `'elbow' | string`은 읽는 사람에게 보기를 알려 주려고 쓴다 (3건).
      '@typescript-eslint/no-redundant-type-constituents': 'off',
    },
  },
  // 테스트는 결과 JSON을 any로 읽어 견준다. 틀리면 견줌에서 떨어진다 (any 관련 지적 대부분).
  // require-await: 약속을 돌려주는 가짜 함수를 적느라 나온 지적뿐이었다 (알림 13건 가운데 5건).
  { files: ['tests/**/*.ts'], rules: Object.fromEntries([...ANY, 'require-await'].map(r => [`@typescript-eslint/${r}`, 'off'])) },
);
