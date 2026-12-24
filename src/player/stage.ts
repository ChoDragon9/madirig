// 게임이 쓰는 입구: 캔버스 하나에 배우들을 그린다. WebGL을 못 쓰면 2D 캔버스로 바꾼다. 브라우저 전용.
import { Actor, Character, CharacterData } from './actor.js';
import { Camera, Painter, WebGLPainter } from './webgl.js';
import { CanvasPainter } from './canvas.js';

export interface StageOptions {
  /** auto는 WebGL을 먼저 쓰고, 안 되면 2D 캔버스. */
  renderer?: 'auto' | 'webgl' | 'canvas';
  /** 배경색 [빨강, 초록, 파랑, 불투명도] (0..1). null이면 지우지 않아, 게임이 먼저 그린 배경 위에 얹는다. */
  background?: [number, number, number, number] | null;
  /** 화면 픽셀 배율. 기본은 기기에 맞추되 2까지. */
  pixelRatio?: number;
}

/** 캐릭터 파일을 읽는다: 자료(JSON)와, 그 옆의 그림. */
export async function load(url: string): Promise<Character> {
  const r = await fetch(url); if (!r.ok) throw new Error(`캐릭터 파일을 읽지 못했어요 (${r.status}): ${url}`);
  const data = await r.json() as CharacterData;
  return fromData(data, new URL(data.image, new URL(url, location.href)).href);
}
/** 이미 가진 자료와 그림 주소(data: 주소도 된다)로 캐릭터를 만든다. */
export async function fromData(data: CharacterData, imageUrl: string): Promise<Character> {
  const ch = new Character(data), img = new Image();
  if (!imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:')) img.crossOrigin = 'anonymous';
  await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error(`캐릭터 그림을 읽지 못했어요: ${imageUrl.slice(0, 120)}`)); img.src = imageUrl; });
  ch.image = img; return ch;
}

export class Stage {
  readonly canvas: HTMLCanvasElement;
  readonly painter: Painter;
  /** 화면을 보는 자리. 게임이 바꾼다. */
  readonly camera: Camera = { x: 0, y: 0, zoom: 1, originX: 0, originY: 0 };
  background: [number, number, number, number] | null;
  /** 여기 넣은 배우는 update와 render가 알아서 움직이고 그린다. 뒤에 있는 배우부터 앞으로. */
  readonly actors: Actor[] = [];
  private ratio: number;
  private raf = 0;
  private last = 0;

  constructor(canvas: HTMLCanvasElement, o: StageOptions = {}) {
    this.canvas = canvas; this.background = o.background === undefined ? [0, 0, 0, 0] : o.background;
    this.ratio = o.pixelRatio ?? Math.min(2, globalThis.devicePixelRatio || 1);
    const want = o.renderer ?? 'auto';
    const p = (want !== 'canvas' ? WebGLPainter.create(canvas) : null) ?? (want !== 'webgl' ? CanvasPainter.create(canvas) : null);
    if (!p) throw new Error(want === 'webgl' ? '이 브라우저에서는 WebGL을 쓸 수 없어요.' : '이 캔버스에는 그릴 수 없어요. 이미 다른 방식으로 쓰고 있는지 확인해 주세요.');
    this.painter = p;
  }

  /** 지금 무엇으로 그리는지. */
  get renderer(): 'webgl' | 'canvas' { return this.painter.kind; }
  get width(): number { return this.canvas.clientWidth || this.canvas.width / this.ratio; }
  get height(): number { return this.canvas.clientHeight || this.canvas.height / this.ratio; }

  add(ch: Character | Actor): Actor { const a = ch instanceof Actor ? ch : ch.actor(); this.actors.push(a); return a; }
  remove(a: Actor): void { const i = this.actors.indexOf(a); if (i >= 0) this.actors.splice(i, 1); }

  /** 배우들의 시간을 dt초 흘려보낸다. */
  update(dt: number): void { for (const a of this.actors) a.update(dt); }

  /** 배우들을 그린다. 화면 크기가 바뀌었으면 캔버스도 맞춘다. */
  render(): void {
    const w = this.width, h = this.height, pw = Math.max(1, Math.round(w * this.ratio)), ph = Math.max(1, Math.round(h * this.ratio));
    if (this.canvas.width !== pw || this.canvas.height !== ph) { this.canvas.width = pw; this.canvas.height = ph; }
    this.painter.begin(w, h, this.ratio, this.camera, this.background);
    for (const a of this.actors) this.painter.draw(a);
    this.painter.end();
  }

  /** 스스로 매 프레임 돈다. each에서 게임의 할 일을 한다. 게임에 이미 도는 고리가 있으면 update와 render만 부르면 된다. */
  start(each?: (dt: number, stage: Stage) => void): void {
    this.stop(); this.last = 0;
    const tick = (now: number): void => {
      // 탭을 떠났다 돌아왔을 때 한꺼번에 흐르지 않게 0.1초까지만 센다.
      const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0; this.last = now;
      this.raf = requestAnimationFrame(tick);
      each?.(dt, this); this.update(dt); this.render();
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop(): void { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  dispose(): void { this.stop(); this.painter.dispose(); this.actors.length = 0; }
}

export const createStage = (canvas: HTMLCanvasElement, o: StageOptions = {}): Stage => new Stage(canvas, o);
