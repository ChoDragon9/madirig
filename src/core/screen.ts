// 눈에 보이는지는 관절의 몇 %가 아니라 화면에서 몇 px인지로 잰다. 그 화면 크기를 한곳에 둔다.

/** 캐릭터가 화면에서 가장 크게 보일 때의 키 (px). 만드는 사람이 정하는 값이다: 크게 잡을수록 이음매 기준이 엄해진다. */
export const MAX_SCREEN_HEIGHT = 520;

/** 화면 1px이 리그 좌표로 얼마인지. rigHeight는 기본 자세의 키(리그 좌표). */
export const unitsPerScreenPx = (rigHeight: number, screenHeight = MAX_SCREEN_HEIGHT): number => Math.max(1e-6, rigHeight) / screenHeight;
/** 리그 좌표의 길이가 화면에서 몇 px인지. */
export const toScreenPx = (length: number, rigHeight: number, screenHeight = MAX_SCREEN_HEIGHT): number => length / unitsPerScreenPx(rigHeight, screenHeight);

/** 눈에 보이는 가장 작은 크기 (화면 px). 보인다는 근거이지 얼마나 거슬리는지를 잰 값은 아니다. */
export const VISIBLE_PX = {
  value: 1, unit: '화면 px', about: '캐릭터가 가장 크게 보일 때 눈에 보이는 가장 작은 크기',
  source: 'W3C CSS Values 4: 기준 화소 하나는 팔 길이에서 1.28분각. 보통 시력은 1분각까지 가려내고, 어긋난 선은 그보다 훨씬 작아도 알아챈다 (Westheimer 1979 등, 기준표 [18][19])',
} as const;
