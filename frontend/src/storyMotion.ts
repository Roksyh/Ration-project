const TRANSITIONS = [[.37, .49], [.58, .72], [.80, .94]] as const;
const STOPS = [0, ...TRANSITIONS.map(([, end]) => end)];
const CHAPTER_EDGES = [0, ...TRANSITIONS.map(([start, end]) => (start + end) / 2), 1];
const ASPECT = 1448 / 1086;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => n * n * (3 - 2 * n);
const mix = (start: number, end: number, t: number) => start + (end - start) * t;

// Ingredients begin outside the composition, invisible until their own arrival.
const arrivals = [
  { name: 'grain', start: .008, end: .125, dx: 20, dy: -45, angle: -15, scale: .76 },
  { name: 'carrot', start: .095, end: .205, dx: -37, dy: -52, angle: -25, scale: .78 },
  { name: 'chicken', start: .17, end: .29, dx: -19, dy: -55, angle: 19, scale: .78 },
  { name: 'salad', start: .255, end: .365, dx: 35, dy: -42, angle: 17, scale: .76 },
];

type Rect = { cx: number; cy: number; width: number; height: number };
type Span = readonly [number, number];
type MotionValues = { transform?: string; opacity?: number };
type NativeTimelineConstructor = new (options: { subject: Element; axis: 'block' }) => AnimationTimeline;
type ScrollAnimationOptions = KeyframeAnimationOptions & { timeline: AnimationTimeline; rangeStart: string; rangeEnd: string; duration: 'auto' };

function fit(slot: HTMLElement): Rect {
  const width = Math.min(slot.offsetWidth, slot.offsetHeight * ASPECT);
  return { cx: slot.offsetLeft + slot.offsetWidth / 2, cy: slot.offsetTop + slot.offsetHeight / 2, width, height: width / ASPECT };
}

const spanProgress = (progress: number, [start, end]: Span) => clamp((progress - start) / (end - start));
const sectionEdges = (progress: number) => TRANSITIONS.map(span => smooth(spanProgress(progress, span)));
const sceneAt = (edges: number[], threshold: number) => edges.reduce((index, edge, i) => edge > threshold ? i + 1 : index, 0);

// Sample the same motion functions for the browser's compositor and the older-
// browser fallback. Holds are represented by their endpoints, not extra frames.
function trackFrames(spans: readonly Span[], at: (p: number) => MotionValues): Keyframe[] {
  const offsets = new Set([0, 1]);
  for (const [start, end] of spans) {
    for (let i = 0; i <= 16; i++) offsets.add(mix(start, end, i / 16));
  }
  return Array.from(offsets).sort((a, b) => a - b).map(offset => ({ offset, ...at(offset) }));
}

export function scrollToChapter(story: HTMLElement, stage: HTMLElement, index: number) {
  const top = story.getBoundingClientRect().top + window.scrollY;
  const distance = story.offsetHeight - stage.offsetHeight;
  window.scrollTo({ top: top + distance * STOPS[index], behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

export function startStoryMotion(story: HTMLElement, stage: HTMLElement, onChapter: (index: number) => void) {
  const scenes = Array.from(stage.querySelectorAll<HTMLElement>('.scene')).map(element => ({ element, index: Number(element.dataset.scene), foreground: element.classList.contains('scene-foreground'), transform: '', opacity: -1 }));
  const plate = stage.querySelector<HTMLElement>('.shared-plate')!;
  const heroSlot = stage.querySelector<HTMLElement>('.plate-slot-hero')!;
  const goalSlot = stage.querySelector<HTMLElement>('.plate-slot-goals')!;
  const nav = stage.querySelector<HTMLElement>('.story-nav')!;
  const footer = stage.querySelector<HTMLElement>('.story-bottom')!;
  const pieces = arrivals.map(arrival => ({ ...arrival, element: plate.querySelector<HTMLElement>(`[data-piece="${arrival.name}"]`)!, transform: '', opacity: -1 }));
  const progressBars = Array.from(stage.querySelectorAll<HTMLElement>('.progress-fill'));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const ViewTimeline = (window as unknown as { ViewTimeline?: NativeTimelineConstructor }).ViewTimeline;
  const supportsNative = Boolean(ViewTimeline && CSS.supports('animation-range: contain 0% contain 100%'));
  let hero = fit(heroSlot), goal = fit(goalSlot);
  let top = 0, distance = 1, height = 1, navEdge = 0, footerEdge = 0;
  let frame = 0, active = -1, lastProgress = -1;
  let native = false;
  let animations: Animation[] = [];
  let dimensions = '';
  let plateTransform = '', plateOpacity = -1;
  const themes = ['dark', 'split', 'light', 'light'];

  function updateNavigation(progress: number) {
    const edges = sectionEdges(progress);
    const chapter = sceneAt(edges, .5);
    const navTheme = themes[reduced.matches ? chapter : sceneAt(edges, navEdge)];
    const footerTheme = themes[reduced.matches ? chapter : sceneAt(edges, footerEdge)];
    if (stage.dataset.navTheme !== navTheme) stage.dataset.navTheme = navTheme;
    if (stage.dataset.footerTheme !== footerTheme) stage.dataset.footerTheme = footerTheme;
    if (active !== chapter) { active = chapter; onChapter(chapter); }
    return chapter;
  }

  function sceneValues(index: number, progress: number, foreground: boolean, chapter?: number): MotionValues {
    const edges = sectionEdges(progress);
    const incoming = index === 0 ? 1 : edges[index - 1];
    const outgoing = index === 3 ? 0 : edges[index];
    const y = chapter === undefined ? (1 - incoming - outgoing) * 100 : index === chapter ? 0 : 100;
    const transform = `translate3d(0,${y.toFixed(3)}%,0)`;
    if (!foreground) return { transform };
    const opacity = chapter === undefined ? clamp(incoming * 1.65) * clamp(1 - outgoing * 1.35) : Number(index === chapter);
    return { transform, opacity };
  }

  function plateValues(progress: number, chapter?: number): MotionValues {
    const edges = sectionEdges(progress);
    const position = chapter === undefined ? edges[0] : Number(chapter >= 1);
    const exit = chapter === undefined ? edges[1] : Number(chapter >= 2);
    const scale = mix(1, goal.width / hero.width, position);
    const x = mix(hero.cx, goal.cx, position) - hero.width / 2;
    const y = mix(hero.cy, goal.cy, position) - hero.height / 2 - height * .32 * exit;
    return { transform: `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) scale(${scale.toFixed(5)}) rotate(${(-12 * position).toFixed(2)}deg)`, opacity: 1 - exit };
  }

  function pieceValues(piece: typeof arrivals[number], progress: number): MotionValues {
    const t = spanProgress(progress, [piece.start, piece.end]);
    const landed = smooth(t);
    const arc = Math.sin(Math.PI * t);
    const spread = hero.width < 520 ? .65 : 1;
    const dx = piece.dx * (1 - landed) * spread;
    const dy = (piece.dy * (1 - landed) - arc * 11) * spread;
    const size = mix(piece.scale, 1, landed) + arc * .06;
    return { transform: `translate3d(${dx.toFixed(3)}%,${dy.toFixed(3)}%,0) rotate(${(piece.angle * (1 - landed)).toFixed(2)}deg) scale(${size.toFixed(4)})`, opacity: smooth(clamp(t / .35)) };
  }

  function progressValues(index: number, progress: number): MotionValues {
    return { transform: `scaleX(${spanProgress(progress, [CHAPTER_EDGES[index], CHAPTER_EDGES[index + 1]])})` };
  }

  function stopAnimations() {
    for (const animation of animations) animation.cancel();
    animations = [];
    native = false;
  }

  function startNative() {
    if (!supportsNative || !ViewTimeline || reduced.matches) return;
    try {
      const timeline = new ViewTimeline({ subject: story, axis: 'block' });
      const options: ScrollAnimationOptions = { timeline, rangeStart: 'contain 0%', rangeEnd: 'contain 100%', duration: 'auto', fill: 'both' };
      function animate(element: HTMLElement, spans: readonly Span[], values: (p: number) => MotionValues) {
        element.style.removeProperty('transform');
        element.style.removeProperty('opacity');
        const animation = element.animate(trackFrames(spans, values), options);
        animations.push(animation);
      }
      for (const scene of scenes) {
        const spans = TRANSITIONS.filter((_, index) => index === scene.index || index === scene.index - 1);
        animate(scene.element, spans, progress => sceneValues(scene.index, progress, scene.foreground));
      }
      animate(plate, TRANSITIONS.slice(0, 2), plateValues);
      for (const piece of pieces) animate(piece.element, [[piece.start, piece.end]], progress => pieceValues(piece, progress));
      progressBars.forEach((element, index) => animate(element, [[CHAPTER_EDGES[index], CHAPTER_EDGES[index + 1]]], progress => progressValues(index, progress)));
      native = true;
    } catch {
      stopAnimations();
    }
  }

  // Used when the browser doesn't have compositor-driven scroll timelines.
  // Read the latest scroll position once per frame without a delayed playhead.
  function paintFallback(progress: number, chapter: number) {
    for (const scene of scenes) {
      const { transform, opacity } = sceneValues(scene.index, progress, scene.foreground, reduced.matches ? chapter : undefined);
      if (transform && scene.transform !== transform) { scene.element.style.transform = transform; scene.transform = transform; }
      if (opacity !== undefined && opacity !== scene.opacity) { scene.element.style.opacity = String(opacity); scene.opacity = opacity; }
    }
    const plateMotion = plateValues(progress, reduced.matches ? chapter : undefined);
    if (plateTransform !== plateMotion.transform) { plate.style.transform = plateMotion.transform!; plateTransform = plateMotion.transform!; }
    if (plateOpacity !== plateMotion.opacity) { plate.style.opacity = String(plateMotion.opacity); plateOpacity = plateMotion.opacity!; }
    for (const piece of pieces) {
      const values = reduced.matches
        ? { transform: 'none', opacity: Number(progress >= piece.end) }
        : pieceValues(piece, progress);
      if (piece.transform !== values.transform) { piece.element.style.transform = values.transform!; piece.transform = values.transform!; }
      if (piece.opacity !== values.opacity) { piece.element.style.opacity = String(values.opacity); piece.opacity = values.opacity!; }
    }
    progressBars.forEach((element, index) => { element.style.transform = progressValues(index, progress).transform!; });
  }

  function update() {
    frame = 0;
    const progress = clamp((window.scrollY - top) / distance);
    if (progress === lastProgress) return;
    lastProgress = progress;
    const chapter = updateNavigation(progress);
    if (!native) paintFallback(progress, chapter);
  }
  function onScroll() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  function layout() {
    top = story.getBoundingClientRect().top + window.scrollY;
    height = stage.offsetHeight;
    distance = Math.max(1, story.offsetHeight - height);
    navEdge = 1 - nav.offsetHeight / (2 * height);
    footerEdge = footer.offsetHeight / (2 * height);
    hero = fit(heroSlot);
    goal = fit(goalSlot);
    const nextDimensions = [hero.cx, hero.cy, hero.width, goal.cx, goal.cy, goal.width, height, reduced.matches].join(',');
    if (dimensions !== nextDimensions) {
      dimensions = nextDimensions;
      stopAnimations();
      plate.style.width = `${hero.width}px`;
      plate.style.height = `${hero.height}px`;
      for (const scene of scenes) { scene.transform = ''; scene.opacity = -1; }
      for (const piece of pieces) { piece.transform = ''; piece.opacity = -1; }
      plateTransform = ''; plateOpacity = -1;
      startNative();
      stage.dataset.motion = native ? 'native' : 'fallback';
    }
    lastProgress = -1;
    update();
  }
  const observer = new ResizeObserver(layout);
  observer.observe(stage);
  layout();
  window.addEventListener('scroll', onScroll, { passive: true });
  reduced.addEventListener('change', layout);
  return () => {
    observer.disconnect();
    window.removeEventListener('scroll', onScroll);
    reduced.removeEventListener('change', layout);
    stopAnimations();
    if (frame) cancelAnimationFrame(frame);
  };
}
