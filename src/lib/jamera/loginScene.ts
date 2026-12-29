import { redrawOnReturn } from '../pageBack';
import { orderAt, type Cut, type LoginPerson, type LoginSceneFile } from './loginSceneFile';

/** One way of the camera, slower at its ends; then it goes back. */
const CAMERA_MS = 90_000;
/** People move a game pixel at a time, so more pictures a second would look the same. */
const FRAME_MS = 33;
/** Two tiles to a stride, like a calm walker in the game. */
const TILES_PER_STRIDE = 2;
const TILE = 32;

export interface LoginScene {
  /** Stands still from now on and costs nothing; its last picture stays. */
  stop(): void;
  /** Puts the selected character on its place, or takes it away. */
  stand(figure: HTMLCanvasElement | null): void;
}

interface Sprite { from?: HTMLCanvasElement; cut: Cut; x: number; y: number; width: number; height: number; order: number }

/** Where someone is after `ms`: to the end of the way, a rest, back, a rest. */
export function personAt(person: LoginPerson, ms: number): Sprite {
  const { path, stepMs, restMs, poses, width, height, dx, dy } = person;
  const last = path.length - 1, walk = last * stepMs;
  /** The two tiles the walker is between, how far, and how many tiles since the last rest. */
  let from = path[0], to = path[0], part = 0, walked = 0, moving = false;
  if (last > 0) {
    let at = (ms + person.startMs) % (2 * (walk + restMs));
    const back = at >= walk + restMs;
    if (back) at -= walk + restMs;
    moving = at < walk;
    walked = Math.min(at / stepMs, last);
    const step = Math.min(Math.floor(walked), last - 1);
    [from, to] = back ? [path[last - step], path[last - step - 1]] : [path[step], path[step + 1]];
    part = walked - step;
  }
  const direction = to[1] < from[1] ? 0 : to[0] > from[0] ? 1 : to[1] > from[1] ? 2 : to[0] < from[0] ? 3 : person.face;
  const strides = poses[direction].length - 1;
  return {
    cut: poses[direction][moving && strides > 0 ? 1 + Math.floor(walked / TILES_PER_STRIDE * strides) % strides : 0],
    x: Math.round((from[0] + (to[0] - from[0]) * part) * TILE) + dx, y: Math.round((from[1] + (to[1] - from[1]) * part) * TILE) + dy,
    width, height,
    // Between two tiles the game draws a walker with the later one.
    order: Math.max(orderAt(from[0], from[1]), orderAt(to[0], to[1])),
  };
}

async function loadPicture(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/**
 * Shows the living town in `host`. Null where its private files are not
 * available, for example on the public page: the plain background stays.
 * One still picture, in which only the places where something moves are drawn
 * again.
 */
export async function startLoginScene(host: HTMLElement, url: string, wanted: () => boolean): Promise<LoginScene | null> {
  let scene: LoginSceneFile, pictures: HTMLImageElement[];
  try {
    const answer = await fetch(url);
    if (!answer.ok) return null;
    scene = await answer.json() as LoginSceneFile;
    if (scene.format !== 'otc-web-login-1' || !wanted()) return null;
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    pictures = await Promise.all([scene.ground, scene.roof, scene.light, scene.sprites].map(name => loadPicture(base + name)));
  } catch { return null; }
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || !wanted()) return null;
  const { width, height, view, props, people, stage } = scene, [ground, roof, light, sprites] = pictures;
  canvas.width = width;
  canvas.height = height;

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startedAt = performance.now();
  let standing: Sprite | null = null;
  const things = (ms: number): Sprite[] => [
    ...props.map(prop => ({ ...prop, cut: prop.frames[Math.floor(ms / prop.frameMs) % prop.frames.length] })),
    ...people.map(person => personAt(person, ms)),
    ...standing ? [standing] : [],
  ];
  function paint(all: readonly Sprite[], x: number, y: number, w: number, h: number): void {
    const c = context as CanvasRenderingContext2D;
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.drawImage(ground, x, y, w, h, x, y, w, h);
    for (const s of all) {
      if (s.x < x + w && x < s.x + s.width && s.y < y + h && y < s.y + s.height) c.drawImage(s.from ?? sprites, s.cut[0], s.cut[1], s.width, s.height, s.x, s.y, s.width, s.height);
    }
    c.drawImage(roof, x, y, w, h, x, y, w, h);
    c.globalCompositeOperation = 'multiply';
    c.drawImage(light, 0, 0, width, height);
    c.restore();
  }
  let shown = things(0), frame = 0, drawnAt = startedAt;
  const inOrder = (all: Sprite[]) => [...all].sort((a, b) => a.order - b.order);
  const draw = (): void => paint(inOrder(shown), 0, 0, width, height);
  redrawOnReturn(canvas, draw);
  draw();
  function tick(now: number): void {
    frame = requestAnimationFrame(tick);
    if (now - drawnAt < FRAME_MS) return;
    drawnAt = now;
    aim(now - startedAt);
    const next = things(now - startedAt), order = inOrder(next);
    next.forEach((s, i) => {
      const old = shown[i];
      if (s.cut === old.cut && s.x === old.x && s.y === old.y) return;
      const x = Math.min(s.x, old.x), y = Math.min(s.y, old.y);
      paint(order, x, y, Math.max(s.x, old.x) + s.width - x, Math.max(s.y, old.y) + s.height - y);
    });
    shown = next;
  }

  let scale = 1, aside = 0, below = 0, placed = '';
  function fit(): void {
    scale = Math.max(innerWidth / view.width, innerHeight / view.height);
    // A narrow page shows the middle of the view.
    aside = Math.max(0, view.width - innerWidth / scale) / 2;
    below = Math.max(0, view.height - innerHeight / scale) / 2;
    aim(still ? CAMERA_MS / 2 : performance.now() - startedAt);
  }
  /**
   * Moves the camera when it reaches the next pixel of the screen, a few times
   * a second. A CSS animation would have the whole page composed 60 times a
   * second for the same, which piled up on a slow machine until the login hung.
   */
  function aim(ms: number): void {
    const way = (1 - Math.cos(ms / CAMERA_MS * Math.PI)) / 2;
    const at = (axis: 0 | 1, extra: number) => -Math.round((view.from[axis] + (view.to[axis] - view.from[axis]) * way + extra) * scale);
    const next = `translate(${at(0, aside)}px, ${at(1, below)}px) scale(${scale})`;
    if (next !== placed) canvas.style.transform = placed = next;
  }
  fit();
  window.addEventListener('resize', fit);
  host.appendChild(canvas);
  requestAnimationFrame(() => { canvas.classList.add('shown'); });
  if (!still) frame = requestAnimationFrame(tick);

  return {
    stand(figure) {
      if (!stage) return;
      const before = standing;
      standing = figure && { from: figure, cut: [0, 0], x: Math.round(stage.x - figure.width / 2), y: stage.y - figure.height, width: figure.width, height: figure.height, order: stage.order };
      shown = things(still ? 0 : drawnAt - startedAt);
      const order = inOrder(shown);
      for (const s of [before, standing]) if (s) paint(order, s.x, s.y, s.width, s.height);
    },
    stop() {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', fit);
    },
  };
}
