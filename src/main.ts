import './style.css';
import { Matrix3, Matrix4, Quaternion, type ShaderMaterial, Vector2, Vector3 } from 'three';
import { Engine } from './core/Engine';
import { TimeSystem } from './core/TimeSystem';
import { Universe, catalogIndexOf, type Landmark, type StarId } from './core/Universe';
import { exoBodyId } from './gen/RealSystem';
import type { StarSystem } from './core/StarSystem';
import { CelestialBody } from './core/CelestialBody';
import { StarCatalog } from './data/StarCatalog';
import { ExoplanetCatalog } from './data/Exoplanets';
import { deepSkyLandmarks, loadDeepSky, type DeepSkyData } from './data/DeepSky';
import { TYPE_BY_CODE, loadSurveyGalaxies, type SurveyGalaxies } from './galaxy/galaxies';
import { nucleusMass } from './data/blackholes';
import { loadBrownDwarfs, type BrownDwarfData } from './data/BrownDwarfs';
import { loadBinaries, type BinaryData } from './data/Binaries';
import { BodyRenderer, type BodyView } from './render/BodyRenderer';
import { fitToShape, generateGround, geodetic, groundRingSizes, groundSite, landable, warmGround } from './render/GroundGen';
import { warmBake } from './render/PlanetBake';
import { BodyPoints } from './render/BodyPoints';
import { OrbitLines } from './render/OrbitLines';
import { StarPoints } from './render/StarPoints';
import { ProcStarPoints } from './render/ProcStarPoints';
import { GalaxySprites } from './render/GalaxySprites';
import { LandmarkSprites } from './render/LandmarkSprites';
import { NebulaBackdrop } from './render/NebulaBackdrop';
import { NEBULA_BACKDROP_CREDIT } from './data/landmarkImages';
import { ProcClouds } from './render/ProcClouds';
import { Volumes } from './render/Volumes';
import { ClusterStarPoints } from './render/ClusterStarPoints';
import { hashStr, isMemberId } from './galaxy/ClusterStars';
import { Rng } from './gen/SystemGenerator';
import type { BodyData } from './data/types';
import { LANDMARK_KIND_LABEL, LANDMARKS, type LandmarkKind } from './data/landmarks';
import type { DiscoveryEntry } from './ui/UI';
import { NebulaClouds } from './render/NebulaClouds';
import { GalaxyCloud } from './render/GalaxyCloud';
import { FarUniverse, localFade, UNIVERSE_RADIUS_PC } from './galaxy/FarUniverse';
import { LensFlare } from './render/LensFlare';
import { STAR_SHARED_UNIFORMS, StarTrail } from './render/starTrail';
import { better, type PickHit } from './render/pickHit';
import { ADOPT_RATIO, FarCluster, RESOLVE_RATIO, farKey, farKindLabel, nearestFarPoint, type FarRef } from './galaxy/FarClusters';
import { Belts, type BeltParticle } from './render/Belts';
import { CometTails } from './render/CometTails';
import { SkyGrid } from './render/SkyGrid';
import { Overlay, type StarSelectionScreen, type SunMarkerScreen } from './render/Overlay';
import type { NamedStarScreen } from './render/StarPoints';
import { Input } from './input/Input';
import { CameraController, type SurfaceStand, type ZoomSnap } from './camera/CameraController';
import { UI, type UIHost } from './ui/UI';
import { GRAPHICS_PRESETS, finishGraphicsProbe, graphicsProbePending, loadSettings, saveSettings, type Settings } from './ui/Settings';
import { AU_KM, CAMERA_FAR_KM, DAY_S, DEG, J2000_JD, PARSEC_KM } from './core/constants';
import { starLightColor } from './astro/stellar';
import { fmtDuration, fmtLightYears, fmtScaleDistance } from './ui/format';
import { viewSpanKm } from './ui/viewScale';
import { _, applyDom, fixed, initI18n } from './i18n';
import { Missions, type ActiveMission } from './core/Missions';
import { TrajectoryLines } from './render/TrajectoryLines';
import { EphemerisLines } from './render/EphemerisLines';
import { ephemeris } from './core/Ephemeris';
import { SOLAR_BELTS, SOLAR_SYSTEM } from './data/solarSystem';
import { SmallBodyCatalog } from './data/SmallBodies';
import { parseLaunch, type LaunchParams } from './app/share';
import { FramePacer, paceFps, STILL_PX_PER_S } from './app/framePacing';
import { Welcome } from './ui/Welcome';
import { LoadProgress } from './ui/LoadProgress';
import type { MissionPlan } from './astro/mission';

const IDENTITY = new Matrix3();

/** Something selectable on the sky at a screen point (see App.hitSky) */
type SkyHit = { kind: 'star' | 'blackhole'; id: string } | { kind: 'landmark' | 'galaxy'; index: number } | { kind: 'far'; ref: FarRef };

/** Render settings a composed shot (the welcome) forces while it plays */
interface SceneOverrides {
  clouds?: boolean;
  orbits?: boolean;
  moonOrbits?: boolean;
  eclipticGrid?: boolean;
  equatorialGrid?: boolean;
  /** field of view, degrees */
  fov?: number;
  /** tone-mapping exposure (the welcome shows every first visit the same picture) */
  exposure?: number;
  /** false: no night-side work light even when close */
  fill?: boolean;
}


/** short kind labels for the discovery list (source strings) */
const DISCOVERY_KIND: Partial<Record<LandmarkKind, string>> = {
  nebula: 'Nebula', remnant: 'Remnant', cluster: 'Open cluster', globular: 'Globular cluster', planetary: 'Planetary nebula', star: 'Star', pulsar: 'Magnetar',
};
/** Flight time of a tour cue's hop (overview and back): a slow, even glide rather than a snap */
const TOUR_HOP_S = 2.8;
/** Closer than this many body radii, the night side is lit (see `updateFill`) */
const NEAR_LIGHT_RADII = 9;
/** night-side light of a world circling two suns (the companion's share; see `updateFill`) */
const CIRCUMBINARY_FILL = 0.55;
/** auto-orbit speed (rad/s) of the opening backdrop */
const BACKDROP_ORBIT = 0.03;
/** camera distance from the Sun (pc, ≈ 200 AU: beyond the planets) from which the Sun is marked with its distance */
const SUN_MARKER_PC = 0.001;
/** longest a warm-up step behind the loader waits for programs still compiling before it moves on */
const SETTLE_COMPILE_MS = 120_000;
/** after the loader lifts, when the landing programs start compiling in the background */
const GROUND_WARM_DELAY_MS = 10_000;
/** scratch */
const _dir = new Vector3(), _up = new Vector3(), _zero = new Vector3(), _v2 = new Vector3(), _v3 = new Vector3();
const _m4 = new Matrix4();
const smooth01 = (x: number): number => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

class App implements UIHost {
  readonly universe: Universe;
  readonly time = new TimeSystem();
  readonly settings: Settings = loadSettings();
  readonly engine: Engine;
  readonly starPoints: StarPoints;
  readonly procPoints: ProcStarPoints;
  readonly galaxySprites: GalaxySprites;
  readonly farUniverse: FarUniverse;
  readonly farSprites: GalaxySprites[];
  readonly clouds = new Map<number, GalaxyCloud>();
  readonly bodies: BodyRenderer;
  private readonly lensFlare: LensFlare;
  private readonly flareNdc = new Vector2();
  readonly points: BodyPoints;
  readonly orbits: OrbitLines;
  readonly belts: Belts;
  readonly cometTails: CometTails;
  readonly grid: SkyGrid;
  readonly overlay: Overlay;
  readonly input: Input;
  readonly camera: CameraController;
  readonly ui: UI;
  /** first-visit introduction over live shots */
  readonly welcome: Welcome;
  selected: CelestialBody | null = null;
  selectedStar: StarId | null = null;
  selectedGalaxy: number | null = null;
  /** selected far-universe knot / member galaxy when nothing else is selected */
  selectedFar: FarRef | null = null;
  /** the far-universe knot the camera is close to, resolved into its member galaxies */
  private farCluster: FarCluster | null = null;
  private farClusterSprites: GalaxySprites | null = null;
  private farCheckAcc = 1;
  /** guest slot of the galaxy index → the member of the resolved cluster adopted there */
  private readonly guestMember = new Map<number, number>();
  /** clusters built for info panels of selected-but-unresolved knots */
  private readonly farCache = new Map<string, FarCluster>();
  /** selected deep-sky landmark (index into universe.landmarks) when nothing else is selected */
  selectedLandmark: number | null = null;
  readonly landmarkSprites: LandmarkSprites;
  private readonly nebulaBackdrop: NebulaBackdrop;
  /** the nebula the stood-on world lies in, re-checked now and then (the walk is over every landmark) */
  private nebulaHome: { at: number; body: CelestialBody | null; l: Landmark | null } = { at: -Infinity, body: null, l: null };
  readonly nebulaClouds: NebulaClouds;
  readonly procClouds: ProcClouds;
  readonly volumes: Volumes;
  readonly clusterPoints: ClusterStarPoints;
  readonly missions: Missions;
  readonly trajectories: TrajectoryLines;
  readonly ephemLines: EphemerisLines;
  private persistSettings = true;
  /** render settings forced by a composed shot (empty when none) */
  private tourOverrides: SceneOverrides = {};
  private readonly sunScreen: SunMarkerScreen = { dir: new Vector3(), label: '', selected: false };
  /** camera offset from the followed vehicle, kept across frame switches */
  private readonly followOffset = new Vector3();
  private followOffsetValid = false;
  uiVisible = true;
  private wantScreenshot = false;
  /** frame grabs waiting for the next render (the drawing buffer is only readable right after it) */
  private captures: Array<{ maxW: number; resolve: (b: Blob | null) => void }> = [];
  private last = performance.now();
  private readonly camPosTmp = new Vector3();
  private readonly camPc = new Vector3();
  /** motion blur of the stars: at speed they stretch into streaks */
  private readonly starTrail = new StarTrail();
  private readonly pivotPc = new Vector3();
  private readonly pivotKm = new Vector3();
  /** the object size hint has been shown on entering free roam this session */
  private objectSizeHinted = false;
  private readonly camForward = new Vector3();
  private readonly sunColor = new Vector3(1, 1, 1);
  private starLuminosity = 1;
  /** the current system has more than one star (per-body host lighting) */
  private multiple = false;
  /** stars in extreme ultraviolet (X): the target, and the 0..1 cross-fade the shaders see */
  euv = false;
  private euvMix = 0;

  /** Luminosity (solar units) of a star body of the current system */
  private hostLuminosity(star: CelestialBody): number {
    if (star === this.universe.star) return this.starLuminosity;
    const a = star.data.appearance;
    const T = a.kind === 'star' ? a.temperature : 5772;
    return Math.pow(star.radius / 695_700, 2) * Math.pow(T / 5772, 4);
  }
  private frameCheckAcc = 0;
  private galaxyCheckAcc = 1;
  private galaxyBoost = 0;
  private readonly maxPointPx: number;
  private readonly starSel: StarSelectionScreen = { name: '', dir: new Vector3() };

  constructor(catalog: StarCatalog, exoplanets: ExoplanetCatalog, deepSky: DeepSkyData | null, surveyGalaxies: SurveyGalaxies | null, brownDwarfs: BrownDwarfData | null, binaries: BinaryData | null) {
    const sceneCanvas = document.getElementById('scene') as HTMLCanvasElement;
    const overlayCanvas = document.getElementById('overlay') as HTMLCanvasElement;
    this.engine = new Engine(sceneCanvas);
    const scene = this.engine.scene;
    const gl = this.engine.renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | number[];
    this.maxPointPx = Math.max(32, Math.min(256, (range?.[1] ?? 64) / this.engine.pixelRatio));

    this.universe = new Universe(catalog, exoplanets, deepSky ? deepSkyLandmarks(deepSky, LANDMARKS) : [], surveyGalaxies, brownDwarfs, binaries);
    // Evaluate once so orbital elements exist before building renderers
    this.universe.update(this.time.jd, this.time.t);

    this.galaxySprites = new GalaxySprites(this.universe.galaxies, scene, this.maxPointPx);
    this.landmarkSprites = new LandmarkSprites(this.universe.landmarks, scene);
    this.nebulaBackdrop = new NebulaBackdrop(scene);
    this.nebulaClouds = new NebulaClouds(this.universe.landmarks, scene, this.maxPointPx);
    this.nebulaClouds.onReady = () => this.landmarkSprites.setCloudHandover(true);
    this.volumes = new Volumes(scene);
    // ?nebshadow=0: nebulae without shadowed starlight (comparison)
    this.volumes.shadows = new URLSearchParams(location.search).get('nebshadow') !== '0';
    this.volumes.warm(this.engine.renderer);
    this.procClouds = new ProcClouds(this.universe.landmarks, scene, this.maxPointPx, this.volumes);
    this.clusterPoints = new ClusterStarPoints(this.universe.landmarks, this.universe.clusterStars, scene);
    this.landmarkSprites.discoveries = this.discoveries;
    this.farUniverse = new FarUniverse();
    this.farSprites = this.farUniverse.tiers.map((t) => {
      const s = new GalaxySprites(t, scene, this.maxPointPx, t.spec.boostMag);
      s.setFade(0);
      return s;
    });
    this.starPoints = new StarPoints(catalog, scene);
    // the deep tiers drop their arrays once uploaded: a restored context needs them back
    this.engine.renderer.domElement.addEventListener('webglcontextlost', () => this.starPoints.contextLost());
    // any touch, click, wheel or key ends a still view at once (frame pacing), before the camera reacts
    const moved = (): void => { this.stillFor = 0; };
    for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown']) window.addEventListener(type, moved, { capture: true, passive: true });
    catalog.onTier(() => this.updateRealCoverage());
    this.procPoints = new ProcStarPoints(this.universe.procStars, scene);
    this.grid = new SkyGrid(scene);
    this.belts = new Belts(scene);
    SmallBodyCatalog.load(import.meta.env.BASE_URL).then((sb) => this.useSmallBodies(sb)).catch((e) => console.warn('small bodies', e));
    this.cometTails = new CometTails(scene);
    this.orbits = new OrbitLines(scene);
    this.bodies = new BodyRenderer(scene, this.engine.renderer.capabilities.getMaxAnisotropy(), this.engine.renderer);
    this.lensFlare = new LensFlare(scene);
    this.points = new BodyPoints(scene);
    this.overlay = new Overlay(overlayCanvas);
    this.input = new Input(sceneCanvas);
    this.camera = new CameraController(this.universe);
    this.trajectories = new TrajectoryLines(scene);
    this.ephemLines = new EphemerisLines(scene);
    this.missions = new Missions(this.universe, {
      spawned: (m, b) => this.onMissionSpawned(m, b),
      despawned: (m, b) => this.onMissionDespawned(m, b),
      frameSwitch: (m, systemId) => this.onMissionFrameSwitch(m, systemId),
      arrived: (m) => this.onMissionArrived(m),
    });
    this.ui = new UI(this);
    this.welcome = new Welcome(this);

    this.loadSystemRenderables(this.universe.current);
    this.universe.onSystemChange((sys) => this.loadSystemRenderables(sys));

    this.resizeOverlay();
    window.addEventListener('resize', () => this.resizeOverlay());
    window.visualViewport?.addEventListener('resize', () => { this.engine.resize(); this.resizeOverlay(); });

    // Opening view: the planetary system as a slowly circling backdrop until the visitor picks a
    // destination (and again after a tour has finished)
    this.showBackdrop(false);

    this.input.onClick = (x, y, dbl) => this.onClick(x, y, dbl);
    this.input.onZoomStart = (x, y) => this.onZoomStart(x, y);
    this.input.onKey = (code, e) => this.onKey(code, e);
    this.input.onLockChange = (locked) => this.onLockChange(locked);
    let hoverAt = 0;
    sceneCanvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || this.input.dragging || this.input.locked) { this.overlay.hoverId = null; return; }
      // every layer is scanned (hundreds of thousands of points): a few checks a second suffice
      const now = performance.now();
      if (now - hoverAt < 60) return;
      hoverAt = now;
      const b = this.overlay.pick(e.clientX, e.clientY, 16);
      this.overlay.hoverId = b?.id ?? null;
      // stars, landmarks and galaxies have no hover ring, but the pointer tells which dots can be clicked
      sceneCanvas.style.cursor = b || this.overlay.hitSun(e.clientX, e.clientY) || this.hitSky(e.clientX, e.clientY)
        || this.belts.pick(e.clientX, e.clientY, this.engine.camera, this.engine.width, this.engine.height, 9) ? 'pointer' : 'default';
    });

    // Galaxy-scale state for the first frame
    this.universe.toParsecs(this.camera.position, this.camPc);
    this.updateGalaxyScale(true);

    this.applySettings();
    requestAnimationFrame(this.frame);
  }

  /** Lift the loading screen (boot calls it once everything that should happen behind it has) */
  ready(): void {
    this.warmingUp = false;
    document.getElementById('loader')?.classList.add('done');
    void warmBake(this.engine.renderer);
    // the landing programs link in the background a little after the start, while nothing else does
    window.setTimeout(() => this.warmLanding(), GROUND_WARM_DELAY_MS);
  }

  /** Start linking the landing programs in the background (once; a tour's land cue cannot wait for them, so tours start it too) */
  private warmLanding(): void {
    void warmGround(this.engine.renderer).then(() => { this.groundReady = true; });
  }

  /** behind the loader a frame only draws once every program the scene needs has linked (shadersReady) */
  private warmingUp = true;
  /** the last frame skipped its draw: programs were still compiling */
  private shadersPending = false;

  /**
   * Hand every material of the scene to the driver and report whether all of their programs have
   * linked. With KHR_parallel_shader_compile the linking runs in the background; the first draw
   * would instead wait for it on the main thread — on D3D (ANGLE) a cold cache takes tens of
   * seconds for the planet shaders, with the whole page frozen.
   */
  private shadersReady(): boolean {
    const eng = this.engine, r = eng.renderer;
    const prev = r.getRenderTarget();
    // same target type as the RenderPass: the program cache key depends on it
    r.setRenderTarget(eng.composer.readBuffer);
    const mats = r.compile(eng.scene, eng.camera);
    r.setRenderTarget(prev);
    for (const m of mats) {
      const p = (r.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      if (p && !p.isReady()) return false;
    }
    return true;
  }

  /**
   * Resolve after `n` rendered frames, or sooner once nothing is being baked any more (at least
   * `min` frames): the warm-up behind the loader waits like this at each of the welcome's shots.
   * Frames that skipped their draw for compiling programs don't count, up to SETTLE_COMPILE_MS.
   */
  settle(n: number, min = 4): Promise<void> {
    const giveUp = performance.now() + SETTLE_COMPILE_MS;
    return new Promise((resolve) => {
      let k = 0;
      const tick = (): void => {
        if (!this.shadersPending || performance.now() > giveUp) k++;
        if (k >= n || (k >= min && !this.bodies.baking)) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /**
   * The planetary system out to Jupiter from ~40° above the ecliptic, leaning to Earth's side so the
   * inner planets sit in the foreground, slowly circling the Sun. Orbit lines are forced on while
   * it shows (the backdrop is meaningless without them). `fly` eases there instead of cutting.
   */
  showBackdrop(fly: boolean): void {
    const pose = this.backdropPose();
    if (!pose) return;
    const { sun, dir, dist } = pose;
    this.select(null);
    this.selectedStar = null; this.selectedGalaxy = null; this.selectedLandmark = null; this.selectedFar = null;
    if (fly) {
      this.camera.goToVantage(sun, dir, dist, 4);
      this.backdropPending = true;
    } else {
      this.camera.placeAt(sun, dir.multiplyScalar(dist));
      this.camera.autoOrbit = BACKDROP_ORBIT;
      this.backdrop = true;
    }
  }

  /** Where the backdrop's camera stands: `dist` km from the Sun along `dir` (null outside the home system) */
  private backdropPose(): { sun: CelestialBody; dir: Vector3; dist: number; north: Vector3 } | null {
    const u = this.universe;
    if (u.current.catalogIndex !== 0) return null; // only meaningful in the home system
    const sun = u.star;
    const earth = u.get('earth');
    if (!earth) return null;
    const outer = u.get('jupiter') ?? earth;
    const span = outer.resolved?.a ?? outer.localPosition.length();
    const north = earth.orbitNormal.lengthSq() > 1e-6 ? earth.orbitNormal : sun.pole;
    const toEarth = new Vector3().copy(earth.position).sub(sun.position).normalize();
    const dir = north.clone().addScaledVector(toEarth, 0.85).normalize();
    return { sun, dir, dist: span * 2.5, north };
  }

  /** the backdrop is on screen (cleared by any new flight, which also stops the auto-orbit) */
  private backdrop = false;
  private backdropPending = false;

  /** The 2D overlay always draws at device resolution (crisp text), whatever the 3D render scale. */
  private resizeOverlay(): void {
    this.overlay.resize(this.engine.width, this.engine.height, Math.min(window.devicePixelRatio || 1, 2));
  }

  private systemsLoaded = 0;
  /** (Re)build every per-system renderable when the current frame changes. */
  private loadSystemRenderables(sys: StarSystem): void {
    // the first system is built whole (the page opens on it); later ones, reached in flight,
    // fill in over a few frames (see BodyRenderer.setSystem)
    this.bodies.setSystem(sys, !this.systemsLoaded++);
    this.bodies.onViewsAdded ??= () => this.points.setViews(this.bodies.views);
    this.orbits.setSystem(sys);
    this.points.setViews(this.bodies.views);
    this.ephemLines.track(sys.bodies);
    this.belts.setSystem(sys.belts, (s) => (s.centerId && sys.get(s.centerId)) || sys.star, (c) => (sys.catalogIndex === 0 ? IDENTITY : c.poleBasis));
    this.restoreAsteroids(sys);
    if (sys.catalogIndex === 0) for (const k of this.smallSpawned) this.spawnSmallBody(k);
    const [r, g, b] = starLightColor(sys.starTemperature, sys.star.data.appearance.kind === 'star' ? sys.star.data.appearance.tint : undefined);
    this.sunColor.set(r, g, b);
    this.starLuminosity = sys.catalogIndex === 0 ? 1 : this.universe.starInfo(sys.starId).luminosity;
    this.multiple = sys.bodies.some((b) => b.data.type === 'barycenter');
    this.noteSystemDiscoveries(sys);
  }

  /* ---------------- UIHost ---------------- */
  select(b: CelestialBody | null): void {
    this.selected = b;
    if (b) { this.selectedStar = null; this.selectedGalaxy = null; this.selectedLandmark = null; this.selectedFar = null; }
  }

  selectStar(id: StarId | null): void {
    this.selectedStar = id;
    if (id !== null) { this.selected = null; this.selectedGalaxy = null; this.selectedLandmark = null; this.selectedFar = null; }
  }

  selectGalaxy(i: number | null): void {
    this.selectedGalaxy = i;
    if (i !== null) { this.selected = null; this.selectedStar = null; this.selectedLandmark = null; this.selectedFar = null; }
  }

  selectLandmark(i: number | null): void {
    // star-type landmarks are real systems: select them as stars
    const sysId = i !== null ? this.universe.landmarks[i].systemId : null;
    if (sysId !== null) { this.selectStar(sysId); return; }
    this.selectedLandmark = i;
    if (i !== null) { this.selected = null; this.selectedStar = null; this.selectedGalaxy = null; this.selectedFar = null; }
  }

  /* ---------------- Far universe: clusters and their member galaxies ---------------- */
  selectFar(ref: FarRef | null): void {
    this.selectedFar = ref;
    if (ref) { this.selected = null; this.selectedStar = null; this.selectedGalaxy = null; this.selectedLandmark = null; }
  }

  /** The resolved cluster for a far reference (the live one, or a cached build for the info panel) */
  farClusterOf(ref: FarRef): FarCluster {
    const live = this.farCluster;
    if (live && live.tierIndex === ref.tier && live.index === ref.index) return live;
    const key = `${ref.tier}:${ref.index}`;
    let c = this.farCache.get(key);
    if (!c) {
      c = new FarCluster(this.farUniverse.tiers[ref.tier], ref.index, ref.tier);
      if (this.farCache.size > 6) this.farCache.delete(this.farCache.keys().next().value!);
      this.farCache.set(key, c);
    }
    return c;
  }

  /** Position (pc, scene frame) of a far knot or member galaxy */
  farPositionPc(ref: FarRef, out = new Vector3()): Vector3 {
    if (ref.member >= 0) {
      const c = this.farClusterOf(ref);
      const p = c.positions, m = Math.min(ref.member, c.count - 1);
      return out.set(p[m * 3], p[m * 3 + 1], p[m * 3 + 2]);
    }
    const t = this.farUniverse.tiers[ref.tier];
    return out.set(t.positions[ref.index * 3], t.positions[ref.index * 3 + 1], t.positions[ref.index * 3 + 2]);
  }

  farRadiusPc(ref: FarRef): number {
    if (ref.member >= 0) { const c = this.farClusterOf(ref); return c.radius[Math.min(ref.member, c.count - 1)]; }
    return this.farUniverse.tiers[ref.tier].radius[ref.index];
  }

  farName(ref: FarRef): string {
    if (ref.member >= 0) { const c = this.farClusterOf(ref); return c.name(Math.min(ref.member, c.count - 1)); }
    return this.farUniverse.tiers[ref.tier].name(ref.index);
  }

  /** Camera-relative position (km, current frame) */
  private farRelative(ref: FarRef, localKm: Vector3, out = new Vector3()): Vector3 {
    this.farPositionPc(ref, out).multiplyScalar(PARSEC_KM);
    return out.sub(this.universe.current.origin).sub(localKm);
  }

  goToFar(ref: FarRef): void {
    this.selectFar(ref);
    const centre = this.farRelative(ref, _zero);
    const R = this.farRadiusPc(ref) * PARSEC_KM;
    const fromCam = new Vector3().copy(this.camera.position).sub(centre).normalize();
    // a cluster: stop where it resolves into galaxies; a member galaxy: like any galaxy (the
    // wheel may then descend deep into it — by then it has been adopted as a real galaxy)
    const arrive = ref.member >= 0 ? R * 2.6 : R * 3;
    this.camera.goToPoint(centre, arrive, fromCam, { radius: R * (ref.member >= 0 ? 0.02 : 0.05), name: this.farName(ref) });
    const dist = new Vector3().copy(centre).sub(this.camera.position).length();
    this.ui.showToast(_('Flying to {name}… ({dist})', { name: this.farName(ref), dist: fmtLightYears(dist) }), 2600);
  }

  centerFar(ref: FarRef): void {
    this.selectFar(ref);
    this.camera.centerOnDirection(this.farRelative(ref, this.camera.position).normalize());
  }

  /** Numbers for the info panel */
  /**
   * Far-universe objects by what their card shows: the id (`f{tier}:{index}`, `#{member}` for a
   * member galaxy) or the code of the name ("YE-1A2B3C" a cluster, "YE-1A2B3C-4D5E" one of its galaxies)
   */
  findFar(query: string, limit = 4): FarRef[] {
    const q = query.trim();
    const tiers = this.farUniverse.tiers;
    const out: FarRef[] = [];
    const id = /^f(\d+):(\d+)(?:#(\d+))?$/i.exec(q.replace(/\s+/g, ''));
    if (id) {
      const tier = +id[1], index = +id[2], member = id[3] !== undefined ? +id[3] : -1;
      if (tier < tiers.length && index < tiers[tier].count && (member < 0 || member < this.farClusterOf({ tier, index, member: -1 }).count)) out.push({ tier, index, member });
      return out;
    }
    const m = /(?:^|\s)ye-([0-9a-f]{6})(?:-([0-9a-f]{4}))?$/i.exec(q);
    if (!m) return out;
    const code = parseInt(m[1], 16);
    for (let k = 0; k < tiers.length && out.length < limit; k++) {
      const t = tiers[k];
      for (let i = 0; i < t.count; i++) {
        if (t.seed[i] % 0xffffff !== code) continue;
        if (m[2] === undefined) { out.push({ tier: k, index: i, member: -1 }); continue; }
        const c = this.farClusterOf({ tier: k, index: i, member: -1 });
        const mc = parseInt(m[2], 16);
        for (let j = 0; j < c.count; j++) if (c.seed[j] % 0xffff === mc) { out.push({ tier: k, index: i, member: j }); break; }
      }
    }
    return out.slice(0, limit);
  }

  farInfo(ref: FarRef): { name: string; kind: string; distKm: number; distSunPc: number; radiusPc: number; absMag: number; luminosity: number; massSolar: number; richness: number; typeCode: number | null; resolved: boolean; apparentMag: number; coreMassSolar: number } {
    const tier = this.farUniverse.tiers[ref.tier];
    const pos = this.farPositionPc(ref);
    const distKm = this.farRelative(ref, this.camera.position).length();
    const c = this.farClusterOf(ref);
    const live = this.farCluster === c;
    if (ref.member >= 0) {
      const m = Math.min(ref.member, c.count - 1);
      const absMag = c.absMag[m];
      const luminosity = Math.pow(10, (4.83 - absMag) / 2.5);
      return {
        name: c.name(m), kind: _('Cluster member galaxy'), distKm, distSunPc: pos.length(), radiusPc: c.radius[m], absMag,
        luminosity, massSolar: 0, richness: 0, typeCode: c.type[m], resolved: live,
        apparentMag: absMag + 5 * Math.log10(Math.max(distKm / PARSEC_KM, 1e-3)) - 5,
        coreMassSolar: nucleusMass(TYPE_BY_CODE[c.type[m]], luminosity, c.seed[m]),
      };
    }
    const absMag = tier.absMag[ref.index];
    // the cluster's: the black hole of its brightest galaxy (the central cD of a rich one)
    let top = 0;
    for (let j = 1; j < c.count; j++) if (c.absMag[j] < c.absMag[top]) top = j;
    return {
      name: tier.name(ref.index), kind: farKindLabel(tier), distKm, distSunPc: pos.length(), radiusPc: tier.radius[ref.index], absMag,
      luminosity: c.luminosity, massSolar: c.massSolar, richness: c.richness, typeCode: null, resolved: live,
      apparentMag: absMag + 5 * Math.log10(Math.max(distKm / PARSEC_KM, 1e-3)) - 5,
      coreMassSolar: c.count ? nucleusMass(TYPE_BY_CODE[c.type[top]], Math.pow(10, (4.83 - c.absMag[top]) / 2.5), c.seed[top]) : 0,
    };
  }

  /** Resolve the far knot the camera is close to (one at a time) into member galaxies */
  private updateFarClusters(dt: number): void {
    this.farCheckAcc += dt;
    if (this.farCheckAcc < 0.25) return;
    this.farCheckAcc = 0;
    const dSunPc = this.camPc.length();
    const on = this.settings.galaxies && this.settings.procedural && dSunPc > 80e6;
    let want = on ? nearestFarPoint(this.farUniverse.tiers, this.camPc, (k) => this.farUniverse.tiers[k].fade(dSunPc) > 0.05) : null;
    // the knot the user selected (or is flying to) wins over an overlapping neighbour
    const sel = this.selectedFar;
    if (on && sel) {
      const t = this.farUniverse.tiers[sel.tier];
      const ratio = this.farPositionPc({ ...sel, member: -1 }, _dir).distanceTo(this.camPc) / Math.max(t.radius[sel.index], 1);
      if (ratio <= RESOLVE_RATIO && t.fade(dSunPc) > 0.05) want = { tier: sel.tier, index: sel.index, ratio };
    }
    const cur = this.farCluster;
    // a knot one of whose member galaxies we are approaching / at / in keeps its cluster: swapping
    // to a neighbour that is nearer in radii (an overlapping supercluster node, the next cluster
    // over) would drop the member sprites and release the guest slot – the galaxy around the camera
    // would simply vanish
    if (on && cur && this.nearMemberRatio(cur) <= ADOPT_RATIO * 1.25) {
      const t = this.farUniverse.tiers[cur.tierIndex];
      const ratio = this.farPositionPc({ tier: cur.tierIndex, index: cur.index, member: -1 }, _dir).distanceTo(this.camPc) / Math.max(t.radius[cur.index], 1);
      want = { tier: cur.tierIndex, index: cur.index, ratio: Math.min(ratio, RESOLVE_RATIO) };
    }
    if (!want || want.ratio > RESOLVE_RATIO) {
      if (cur) this.disposeFarCluster();
      return;
    }
    if (!cur || cur.tierIndex !== want.tier || cur.index !== want.index) {
      if (cur) this.disposeFarCluster();
      const c = this.farClusterOf({ tier: want.tier, index: want.index, member: -1 });
      this.farCluster = c;
      this.farClusterSprites = new GalaxySprites(c, this.engine.scene, this.maxPointPx, 0);
      // member sprites hand over to the adopted galaxy's star cloud up close (same LOD as any galaxy)
      this.farClusterSprites.setNearLod(true);
    }
    this.adoptNearMembers(this.farCluster!);
    // arriving at a knot is a discovery
    if (want.ratio < 6) this.noteDiscovery(farKey({ tier: want.tier, index: want.index, member: -1 }), this.farCluster!.clusterName, false, this.farUniverse.tiers[want.tier].spec.mode === 'web' ? 'Galaxy cluster' : 'Supercluster node');
  }

  /**
   * Member galaxies within a few radii of the camera become real galaxies for a while (guest slots
   * of the galaxy index): the ordinary cloud / procedural-star / "inside a galaxy" machinery takes
   * over from the sprite, so a far-cluster galaxy can be entered like any other.
   */
  private adoptNearMembers(c: FarCluster): void {
    const g = this.universe.galaxies;
    const near: Array<{ m: number; ratio: number }> = [];
    const p = c.positions;
    for (let m = 0; m < c.count; m++) {
      const ratio = Math.hypot(p[m * 3] - this.camPc.x, p[m * 3 + 1] - this.camPc.y, p[m * 3 + 2] - this.camPc.z) / Math.max(c.radius[m], 1);
      if (ratio < ADOPT_RATIO) near.push({ m, ratio });
    }
    // the nearest in radii; the one selected (flown to) first: a dwarf among giants is further
    // off in its own radii than they are in theirs, and would never get a slot
    const pin = this.pinnedMember(c);
    near.sort((a, b) => (a.m === pin ? -1 : b.m === pin ? 1 : a.ratio - b.ratio)).length = Math.min(near.length, g.guestSlots);
    const keep = new Set(near.map((n) => farKey({ tier: c.tierIndex, index: c.index, member: n.m })));
    // release guests we have left (hysteresis: a bit beyond the adoption distance)
    for (let k = 0; k < g.guestSlots; k++) {
      const slot = g.guestBase + k;
      if (!g.isGuest(slot)) continue;
      const ratio = Math.hypot(g.positions[slot * 3] - this.camPc.x, g.positions[slot * 3 + 1] - this.camPc.y, g.positions[slot * 3 + 2] - this.camPc.z) / g.radius[slot];
      if (ratio > ADOPT_RATIO * 1.25) this.releaseGuest(slot);
    }
    for (const n of near) {
      const ref = { tier: c.tierIndex, index: c.index, member: n.m };
      const slot = g.adopt(c, n.m, farKey(ref), c.name(n.m), keep, (s) => this.releaseGuest(s));
      if (slot >= 0) this.guestMember.set(slot, n.m);
      if (slot >= 0 && n.ratio < 6) this.noteDiscovery(farKey(ref), c.name(n.m), false, 'Cluster member galaxy');
    }
  }

  /** the member of the resolved cluster `c` that is selected (as a far member, or as the galaxy it was adopted as), or -1 */
  private pinnedMember(c: FarCluster): number {
    const sel = this.selectedFar;
    if (sel && sel.member >= 0 && sel.tier === c.tierIndex && sel.index === c.index) return sel.member;
    return this.selectedGalaxy !== null ? this.guestMember.get(this.selectedGalaxy) ?? -1 : -1;
  }

  /** distance to the nearest member galaxy of a resolved far cluster, in its radii */
  private nearMemberRatio(c: FarCluster): number {
    const p = c.positions;
    let best = Infinity;
    for (let m = 0; m < c.count; m++) {
      const ratio = Math.hypot(p[m * 3] - this.camPc.x, p[m * 3 + 1] - this.camPc.y, p[m * 3 + 2] - this.camPc.z) / Math.max(c.radius[m], 1);
      if (ratio < best) best = ratio;
    }
    return best;
  }

  private releaseGuest(slot: number): void {
    const g = this.universe.galaxies;
    if (this.selectedGalaxy === slot) this.selectGalaxy(null);
    const cloud = this.clouds.get(slot);
    if (cloud) { cloud.dispose(this.engine.scene); this.clouds.delete(slot); }
    this.guestMember.delete(slot);
    g.release(slot);
  }

  private disposeFarCluster(): void {
    if (this.farClusterSprites) {
      this.engine.scene.remove(this.farClusterSprites.points);
      this.farClusterSprites.points.geometry.dispose();
      (this.farClusterSprites.points.material as { dispose(): void }).dispose();
    }
    this.farClusterSprites = null;
    this.farCluster = null;
    const g = this.universe.galaxies;
    for (let k = 0; k < g.guestSlots; k++) if (g.isGuest(g.guestBase + k)) this.releaseGuest(g.guestBase + k);
  }

  /** Fly to a nebula / cluster / remnant (or into a landmark star's system). */
  goToLandmark(i: number): void {
    const u = this.universe;
    const l = u.landmarks[i];
    if (l.systemId !== null) { this.goToStar(l.systemId); return; }
    this.selectLandmark(i);
    const centre = u.landmarkRelative(i, new Vector3(0, 0, 0));
    const R = l.def.radiusPc * PARSEC_KM;
    const fromCam = new Vector3().copy(this.camera.position).sub(centre).normalize();
    // stop where the object fills a good part of the view (sprites fade when we are inside)
    const arrive = l.def.kind === 'remnant' ? R * 5 : R * 3.2;
    this.camera.goToPoint(centre, arrive, fromCam, { radius: R * 0.3, name: _(l.def.name) });
    const dist = new Vector3().copy(centre).sub(this.camera.position).length();
    this.ui.showToast(_('Flying to {name}… ({dist})', { name: l.def.name, dist: fmtLightYears(dist) }), 2600);
  }

  /** Turn toward a sky direction (search by coordinates) */
  lookToward(dir: Vector3): void {
    this.camera.centerOnDirection(dir.clone().normalize());
  }

  /** Fly to a point given in parsecs from the Sun (search by coordinates and distance) */
  goToSkyPoint(positionPc: Vector3, label: string): void {
    const centre = positionPc.clone().multiplyScalar(PARSEC_KM).sub(this.universe.current.origin);
    const fromCam = new Vector3().copy(this.camera.position).sub(centre).normalize();
    // arrive a parsec off (a few light years: the neighbourhood of the point is in view)
    this.camera.goToPoint(centre, PARSEC_KM, fromCam, { radius: PARSEC_KM * 0.05, name: label });
    const dist = centre.clone().sub(this.camera.position).length();
    this.ui.showToast(_('Flying to {name}… ({dist})', { name: label, dist: fmtLightYears(dist) }), 2600);
  }

  centerLandmark(i: number): void {
    const l = this.universe.landmarks[i];
    if (l.systemId !== null) { this.centerStar(l.systemId); return; }
    this.selectLandmark(i);
    const dir = this.universe.landmarkRelative(i, this.camera.position).normalize();
    this.camera.centerOnDirection(dir);
  }

  goTo(b: CelestialBody): void {
    this.select(b);
    this.camera.goTo(b, this.universe.hostStar(b).position);
    this.ui.showToast(_('Flying to {name}…', { name: b.name }));
  }

  /** Solid worlds the visitor can land on */
  canLand(b: CelestialBody | null): boolean {
    return !!b && landable(b) && this.universe.current.bodies.includes(b);
  }

  /** The body the visitor stands on (or is descending to), if any */
  get landedOn(): CelestialBody | null {
    const cam = this.camera;
    return cam.surface && (cam.mode === 'surface' || cam.autopilot?.kind === 'land') ? cam.surface.body : null;
  }

  /** Land on a body of the current system at a given site (another player's) */
  landAt(bodyId: string, lat: number, lon: number): void {
    const b = this.universe.get(bodyId);
    if (b && this.canLand(b)) this.land(b, { lat, lon });
  }

  /**
   * Land on `b` (the selection by default): where the view meets its surface — or straight below
   * the camera — the ground is generated and the camera descends to stand on it. From there the
   * sky is the real one: run the clock and the Sun, the moons and the stars wheel overhead.
   */
  land(b: CelestialBody | null = this.selected ?? this.camera.target ?? this.camera.nearest, at?: { lat: number; lon: number }): void {
    if (!b || !this.canLand(b)) return;
    if (this.groundWaits(b)) {
      this.ui.showToast(_('Landing on {name}…', { name: b.name }));
      this.whenGroundReady(b, () => this.land(b, at));
      return;
    }
    const cam = this.camera;
    // landing point: the view ray's hit on the body, else the point under the camera
    const rel = new Vector3().copy(cam.position).sub(b.position);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const R = b.radius;
    const bq = fwd.dot(rel), c = rel.lengthSq() - R * R;
    const disc = bq * bq - c;
    const hit = new Vector3();
    if (disc > 0 && -bq - Math.sqrt(disc) > 0) hit.copy(rel).addScaledVector(fwd, -bq - Math.sqrt(disc));
    else hit.copy(rel);
    hit.applyQuaternion(new Quaternion().copy(b.rotation).invert());
    const aim = at ?? geodetic(b, hit);
    if (!this.standOn(b, aim, !at)) return;
    this.ui.showToast(_('Landing on {name}…', { name: b.name }));
    if (!this.landingHintShown) {
      this.landingHintShown = true;
      window.setTimeout(() => {
        if (this.landedOn) this.ui.showToast(_('You are on the surface: look with the mouse · W A S D to walk · wheel to zoom · speed up time and watch the sky · I to take off'), 7000);
      }, 4000);
    }
  }

  /**
   * Generate the ground at `aim` on `b` and start the descent onto it (`dryLand`: open sea there
   * is traded for the nearest shore). The gaze arrives on `heading` (rad: yaw from north toward
   * east, pitch up) or, by default, toward the star. Returns the stand, null when `b` cannot be
   * stood on.
   */
  private standOn(b: CelestialBody, aim: { lat: number; lon: number }, dryLand: boolean, heading?: { yaw: number; pitch: number }, seconds?: number, others: { lat: number; lon: number }[] = []): SurfaceStand | null {
    const view = this.bodies.view(b.id);
    if (!view?.surfaceMat) return null;
    const cam = this.camera;
    const fwd = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const half = Math.max(...groundRingSizes(b)) / 2;
    const dLat = (half / b.radius) / DEG * 1.05;
    const groundAt = (lat: number, lon: number) => {
      const site = fitToShape(this.engine.renderer, b, groundSite(b, lat, lon));
      // real imagery where the globe has it: the patch must lie inside one tile
      const real = view.tiles?.tileCovering(lat, lon, dLat, Math.min(180, dLat / Math.max(0.05, Math.cos(lat * DEG)))) ?? null;
      return { site, ground: generateGround(this.engine.renderer, b, view.surfaceMat!.uniforms, site, this.engine.renderer.capabilities.getMaxAnisotropy(), real, view.skinSettled() ? view.skin : null) };
    };
    // dry land wanted: when the aimed point is open sea, try a spiral of nearby spots (an ocean
    // world finds none and lands on the water)
    let { site, ground } = groundAt(aim.lat, aim.lon);
    // spots that would do as well as the aimed one (a tour's shot has a mirror image): the first on dry land
    for (const o of ground.water > 0.5 ? others : []) {
      const cand = groundAt(o.lat, o.lon);
      if (cand.ground.water > 0.5) { cand.ground.dispose(); continue; }
      ground.dispose();
      ({ site, ground } = cand);
      break;
    }
    if (dryLand && ground.water > 0.5) {
      const steps: Array<[number, number]> = [];
      for (const r of [3, 8, 16, 30]) for (let k = 0; k < 6; k++) steps.push([r * Math.cos((k / 6) * Math.PI * 2 + r), r * Math.sin((k / 6) * Math.PI * 2 + r)]);
      for (const [dlat, dlon] of steps) {
        const lat2 = Math.max(-85, Math.min(85, aim.lat + dlat));
        const lon2 = aim.lon + dlon / Math.max(0.2, Math.cos(lat2 * DEG));
        const cand = groundAt(lat2, lon2);
        if (cand.ground.water > 0.5) { cand.ground.dispose(); continue; }
        ground.dispose();
        ({ site, ground } = cand);
        break;
      }
    }
    const terrain = view.landAt(ground);
    // stand on open ground: of the spots within a few hundred metres, the one least walled in by
    // its surroundings (a crater floor or a gully would hide the whole horizon)
    let sx = 0, sz = 0, best = -Infinity;
    for (let zi = -15; zi <= 15; zi++) {
      for (let xi = -15; xi <= 15; xi++) {
        const x = xi * 0.016, z = zi * 0.016;
        const h = terrain.surfaceY(x, z);
        let wall = -Infinity;
        for (let k = 0; k < 8; k++) {
          const c = Math.cos(k * Math.PI / 4), s = Math.sin(k * Math.PI / 4);
          wall = Math.max(wall, terrain.surfaceY(x + c * 0.04, z + s * 0.04), terrain.surfaceY(x + c * 0.09, z + s * 0.09));
        }
        const score = h - wall - 0.02 * Math.hypot(x, z);
        if (score > best) { best = score; sx = x; sz = z; }
      }
    }
    // face the Sun if it is anywhere near the sky, else keep the heading we arrive with
    const siteWorld = new Vector3().copy(site.pos).applyQuaternion(b.rotation).add(b.position);
    const sunLocal = new Vector3().copy(this.universe.hostStar(b).position).sub(siteWorld).normalize().applyQuaternion(new Quaternion().copy(b.rotation).multiply(site.quat).invert());
    let yaw = Math.atan2(sunLocal.x, -sunLocal.z);
    if (sunLocal.y < -0.25) {
      const f = fwd.clone().applyQuaternion(new Quaternion().copy(b.rotation).multiply(site.quat).invert());
      if (Math.hypot(f.x, f.z) > 0.2) yaw = Math.atan2(f.x, -f.z);
    }
    const stand: SurfaceStand = {
      body: b, sitePos: site.pos, siteQuat: site.quat,
      ground: (x, z) => terrain.surfaceY(x, z),
      x: sx, z: sz, eye: CameraController.EYE_KM, yaw: heading?.yaw ?? yaw, pitch: heading?.pitch ?? 0.05, zoom: 1,
    };
    this.select(b);
    cam.land(stand, seconds);
    return stand;
  }
  private landingHintShown = false;

  /** The glowing nebula the world we stand on lies in (emission and reflection clouds), if any. */
  private nebulaAround(): Landmark | null {
    const body = this.landedOn;
    const now = performance.now();
    const memo = this.nebulaHome;
    if (body === memo.body && now - memo.at < 2000) return memo.l;
    let best: Landmark | null = null, bestDepth = -0.1;
    if (body) {
      for (const l of this.universe.landmarks) {
        if (l.def.kind !== 'nebula' || l.def.catalog) continue;
        if (l.procKind && l.procKind !== 'hii' && l.procKind !== 'reflection') continue;
        const c = l.def.color;
        if (c[0] + c[1] + c[2] < 0.3) continue;   // dark nebulae: no glow to see
        const depth = 1 - l.positionPc.distanceTo(this.camPc) / l.def.radiusPc;
        if (depth > bestDepth) { bestDepth = depth; best = l; }
      }
    }
    this.nebulaHome = { at: now, body, l: best };
    return best;
  }

  /** the ground programs have linked (warmGround): until then a landing waits for them instead of freezing the page */
  private groundReady = false;
  /** the landing that waits for them (only the latest request counts) */
  private groundWaiter: (() => void) | null = null;
  /** a body whose library skin did not arrive in time: its ground is the procedural world */
  private skinGaveUp: CelestialBody | null = null;

  /** whether landing on `b` must wait: for the ground programs, or for the skin the ground continues */
  private groundWaits(b: CelestialBody): boolean {
    if (!this.groundReady) return true;
    return b !== this.skinGaveUp && !(this.bodies.view(b.id)?.skinSettled() ?? true);
  }

  private whenGroundReady(b: CelestialBody, fn: () => void): void {
    const first = !this.groundWaiter;
    this.groundWaiter = fn;
    if (!first) return;
    const t0 = performance.now();
    void warmGround(this.engine.renderer).then(() => {
      this.groundReady = true;
      const poll = () => {
        if (this.groundWaits(b) && performance.now() - t0 < 8000) { window.setTimeout(poll, 100); return; }
        if (this.groundWaits(b)) this.skinGaveUp = b;
        const f = this.groundWaiter;
        this.groundWaiter = null;
        f?.();
      };
      poll();
    });
  }

  landFor(refId: string, toward: string[], o: { elev: number; sep?: number; starElev?: number; seconds?: number }): void {
    const ref = this.universe.get(refId);
    if (!ref || !this.canLand(ref)) { this.lookFrom(refId, toward, 400); return; }
    if (this.landedOn === ref) return;
    if (this.groundWaits(ref)) { this.whenGroundReady(ref, () => this.landFor(refId, toward, o)); return; }
    const star = this.universe.hostStar(ref);
    const first = this.universe.get(toward[0]);
    const staged = o.sep !== undefined && !!first && first !== star;
    if (staged) this.alignSky(ref, first, star, o.sep!);
    // a staged pair is framed together: the body and the star both `elev` over the horizon
    const siteBodies = staged ? [first, star] : toward.map((id) => this.universe.get(id)).filter((b): b is CelestialBody => !!b);
    const dirs = siteBodies.map((b) => new Vector3().copy(b.position).sub(ref.position).normalize());
    if (!dirs.length) return;
    // the point on the sky both bodies are equally far from, and the plane they span
    const mid = new Vector3();
    for (const d of dirs) mid.add(d);
    const plane = dirs.length > 1 ? new Vector3().crossVectors(dirs[0], dirs[dirs.length - 1]) : new Vector3();
    if (mid.lengthSq() < 1e-6) mid.copy(dirs[0]); // exactly opposite: stand under the first
    mid.normalize();
    if (plane.lengthSq() < 1e-6) plane.copy(ref.pole).addScaledVector(mid, -ref.pole.dot(mid));
    if (plane.lengthSq() < 1e-6) plane.set(0, 1, 0).addScaledVector(mid, -mid.y);
    plane.normalize();
    if (plane.dot(ref.pole) < 0) plane.negate(); // walk toward the north pole, the bodies to the south
    const s1 = Math.sin(o.elev * DEG), s2 = Math.sin((o.starElev ?? o.elev) * DEG);
    const c = dirs.length > 1 ? dirs[0].dot(dirs[1]) : 1;
    const unspin = new Quaternion().copy(ref.rotation).invert();
    // the same sky is seen from two stands, mirror images in the plane of the bodies: `side` picks one
    const standAt = (side: number): { lat: number; lon: number } => {
      const n = new Vector3();
      if (dirs.length > 1 && Math.abs(c) < 0.999) {
        // the stand n with n·d0 = sin e0 and n·d1 = sin e1: n = α d0 + β d1 + γ (d0 × d1)
        const det = 1 - c * c;
        const al = (s1 - c * s2) / det, be = (s2 - c * s1) / det;
        const ga = Math.sqrt(Math.max(0, 1 - al * al - be * be - 2 * al * be * c));
        n.addScaledVector(dirs[0], al).addScaledVector(dirs[1], be).addScaledVector(plane, side * ga).normalize();
      } else {
        // the stand tilted away from the body until it sits `elev` over the horizon
        const tilt = Math.acos(Math.min(1, s1));
        n.copy(mid).multiplyScalar(Math.cos(tilt)).addScaledVector(plane, side * Math.sin(tilt)).normalize();
      }
      const at = geodetic(ref, n.multiplyScalar(ref.radius).applyQuaternion(unspin));
      at.lat = Math.max(-85, Math.min(85, at.lat));
      return at;
    };
    // open sea is a poor place to stand for a view: the mirrored stand, if that one is on land
    const stand = this.standOn(ref, standAt(1), false, { yaw: 0, pitch: 0 }, o.seconds, [standAt(-1)]);
    if (!stand) return;
    const h = this.surfaceHeading(stand, toward);
    if (h) { stand.yaw = h.yaw; stand.pitch = h.pitch; }
  }

  /** Heading (yaw from north toward east, pitch) that frames the `toward` bodies from a stand: they sit above the centre, the horizon in the lower third. */
  private surfaceHeading(st: SurfaceStand, toward: string[]): { yaw: number; pitch: number } | null {
    const b = st.body;
    const eye = new Vector3();
    this.camera.standPose(st, eye, this.tmpQ);
    const inv = new Quaternion().copy(b.rotation).multiply(st.siteQuat).invert();
    const dir = new Vector3();
    let n = 0;
    for (const id of toward) {
      const t = this.universe.get(id);
      if (!t) continue;
      dir.add(_dir.copy(t.position).sub(eye).normalize().applyQuaternion(inv));
      n++;
    }
    if (!n) return null;
    dir.normalize();
    const yaw = Math.atan2(dir.x, -dir.z);
    const el = Math.asin(Math.max(-1, Math.min(1, dir.y)));
    const fov = this.engine.camera.fov * DEG;
    return { yaw, pitch: Math.max(-0.02, el - fov * 0.28) };
  }

  /**
   * Run the clock forward to the next moment `tgt` stands `sepDeg` from `star` on `ref`'s sky
   * (within two synodic periods; the bodies are moved to that instant).
   */
  private alignSky(ref: CelestialBody, tgt: CelestialBody, star: CelestialBody, sepDeg: number): void {
    const pRef = ref.periodDays || 0, pTgt = tgt.periodDays || 0;
    if (!(pRef > 0) || !(pTgt > 0)) return;
    const synodic = Math.abs(pRef - pTgt) < 1e-6 ? pRef : 1 / Math.abs(1 / pRef - 1 / pTgt);
    const span = Math.min(2 * synodic, 400);
    const sep = (jd: number): number => {
      this.universe.update(jd, (jd - J2000_JD) * DAY_S);
      const a = _dir.copy(tgt.position).sub(ref.position).normalize();
      const s = _up.copy(star.position).sub(ref.position).normalize();
      return Math.acos(Math.max(-1, Math.min(1, a.dot(s)))) / DEG - sepDeg;
    };
    const jd0 = this.time.jd;
    const N = 720;
    let prev = sep(jd0), found: number | null = null;
    for (let i = 1; i <= N && found === null; i++) {
      const jd = jd0 + (span * i) / N;
      const cur = sep(jd);
      if ((prev <= 0 && cur >= 0) || (prev >= 0 && cur <= 0)) {
        let lo = jd0 + (span * (i - 1)) / N, hi = jd, fLo = prev;
        for (let k = 0; k < 30; k++) {
          const m = (lo + hi) / 2, fm = sep(m);
          if ((fLo <= 0 && fm <= 0) || (fLo >= 0 && fm >= 0)) { lo = m; fLo = fm; } else hi = m;
        }
        found = (lo + hi) / 2;
      }
      prev = cur;
    }
    const jd = found ?? jd0;
    this.time.jd = jd;
    this.universe.update(jd, (jd - J2000_JD) * DAY_S);
  }
  /** sky brightness at the camera this frame (see skyDaylight) */
  daylight = 0;

  /** Leave the ground: back up to the orbit view of the body. */
  takeOff(): void {
    const b = this.landedOn;
    if (!b) return;
    const cam = this.camera;
    cam.surface = null;
    cam.mode = 'orbit';
    // climb straight up first so the ground falls away under us rather than sliding past
    const up = new Vector3().copy(cam.position).sub(b.position).normalize();
    const dur = 4.5;
    cam.goToVantage(b, up, b.radius * 3.6, dur, new Vector3().copy(b.pole));
    this.ui.showToast(_('Taking off…'));
  }

  /** HUD line while on the ground: where we stand and the local solar time there. */
  surfaceStatus(): { place: string; clock: string } | null {
    const st = this.camera.surface;
    if (!st || this.camera.mode !== 'surface') return null;
    const { lat, lon } = this.camera.standLatLon(st);
    const b = st.body;
    const place = `${Math.abs(lat).toFixed(2)}° ${lat >= -0.005 ? _('N') : _('S')}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? _('E') : _('W')}`;
    // local solar time from the sub-solar longitude: noon where the Sun crosses the meridian
    _dir.copy(this.universe.hostStar(b).position).sub(b.position).applyQuaternion(this.tmpQ.copy(b.rotation).invert());
    const subsolar = Math.atan2(-_dir.z, _dir.x) / DEG;
    let h = 12 + (lon - subsolar) / 15;
    h = ((h % 24) + 24) % 24;
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return { place, clock: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
  }
  private readonly tmpQ = new Quaternion();
  private readonly standUp = new Vector3();

  /**
   * How bright the sky is where the camera stands (0 night / space … 1 full daylight inside a
   * dense atmosphere): the stars, the Milky Way and the galaxies are drowned accordingly.
   */
  private skyDaylight(camPos: Vector3): number {
    const b = this.camera.nearest;
    const atm = b?.data.atmosphere;
    if (!b || !atm || atm.density <= 0) return 0;
    const alt = Math.max(0, this.camera.altitude);
    const host = this.universe.hostStar(b);
    _up.copy(camPos).sub(b.position).normalize();
    _dir.copy(host.position).sub(camPos).normalize();
    const sinElev = _up.dot(_dir);
    // dusk: the Milky Way is gone before the Sun is 12° down, the last stars at about −6°
    let day = smooth01((sinElev + 0.21) / 0.24);
    // under a permanent overcast (Venus, Titan) the stars never show
    if (atm.density >= 1.5) day = Math.max(day, 0.9);
    const thin = Math.exp(-alt / Math.max(b.radius * atm.height * 0.25, 1));
    // far from the Sun the air is lit too faintly to drown the stars (Pluto's noon is a deep dusk)
    // (scaled by the host's luminosity: a dim red dwarf's noon is faint at 1 AU already)
    const dAU = b.position.distanceTo(host.position) / AU_KM;
    const faint = Math.min(1, (100 * this.hostLuminosity(host)) / Math.max(dAU * dAU, 1));
    return Math.min(1, atm.density * 3) * day * thin * faint;
  }

  /** Interstellar travel: switch the reference frame to the target system, then autopilot to its star. */
  goToStar(id: StarId): void {
    const u = this.universe;
    if (id === u.current.starId) {
      this.goTo(u.star);
      return;
    }
    const delta = u.switchTo(id, this.time.jd, this.time.t);
    this.camera.shiftFrame(delta, u.star);
    this.select(u.star);
    this.camera.goTo(u.star, u.star.position);
    this.ui.showToast(_('Flying to the {name} system… ({dist})', { name: u.star.name, dist: fmtLightYears(delta.length()) }), 2600);
  }

  /** Intergalactic travel: fly to a vantage point ~2.5 radii from the galaxy centre, above its disc. */
  goToGalaxy(i: number): void {
    const u = this.universe;
    this.selectGalaxy(i);
    const g = u.galaxies;
    const centre = u.galaxyRelative(i, new Vector3(0, 0, 0)); // km, current frame
    const R = g.radius[i] * PARSEC_KM;
    const fromCam = new Vector3().copy(this.camera.position).sub(centre).normalize();
    const normal = new Vector3(g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]);
    if (fromCam.dot(normal) < 0) normal.negate();
    const approach = fromCam.lerp(normal, 0.55).normalize();
    // arrive in orbit around the centre; the wheel may descend deep into the galaxy
    this.camera.goToPoint(centre, R * 2.6, approach, { radius: R * 0.02, name: g.name(i) });
    const dist = new Vector3().copy(centre).sub(this.camera.position).length();
    this.ui.showToast(_('Flying to the {name} galaxy… ({dist})', { name: g.name(i), dist: fmtLightYears(dist) }), 2600);
  }

  center(b: CelestialBody): void {
    this.select(b);
    this.camera.centerOn(b);
  }

  centerStar(id: StarId): void {
    this.selectStar(id);
    const dir = this.universe.starRelative(id, this.camera.position).normalize();
    this.camera.centerOnDirection(dir);
  }

  centerGalaxy(i: number): void {
    this.selectGalaxy(i);
    const dir = this.universe.galaxyRelative(i, this.camera.position).normalize();
    this.camera.centerOnDirection(dir);
  }

  starApparentMag(id: StarId): number | null {
    const ci = catalogIndexOf(id);
    return ci >= 0 ? this.starPoints.apparentMag(ci) : isMemberId(id) ? this.clusterPoints.apparentMag(id) : this.procPoints.apparentMag(id);
  }

  get freeRoam(): boolean {
    return this.input.locked;
  }

  /**
   * Free roam: the pointer is captured so the mouse steers directly (no dragging), WASD/RF fly,
   * Q/E roll, wheel changes speed. Clicking selects whatever is under the crosshair.
   */
  toggleFreeRoam(): void {
    if (this.input.locked) {
      this.input.unlockPointer();
      return;
    }
    if (this.landedOn) {
      // on foot the pointer lock just means mouse look without holding a button
      this.input.lockPointer();
      return;
    }
    this.camera.autopilot = null;
    this.camera.setMode('free');
    this.input.lockPointer();
  }

  private onLockChange(locked: boolean): void {
    this.overlay.crosshair = locked;
    if (locked) {
      this.ui.showToast(_('Free roam: look with the mouse · W A S D fly · R F up/down · Q E roll · wheel speed · Esc exit'), 4200);
      // at the plain size every star and planet is a pixel or so: once a session, point at the setting
      if (!this.landedOn && !this.objectSizeHinted && this.settings.objectSize <= 1) {
        this.objectSizeHinted = true;
        window.setTimeout(() => {
          if (this.input.locked) this.ui.showToast(_('To see the stars and planets better, you can draw them larger under Settings › Object size'), 7000);
        }, 4300);
      }
    } else {
      this.ui.showToast(_('Free roam disabled'));
    }
  }

  /** Fly to a black hole: switch to its system's frame first, then autopilot to the hole itself. */
  goToBlackHole(id: string): void {
    const u = this.universe;
    const bh = u.blackHole(id);
    if (!bh) { this.ui.showToast(_('Black hole not found')); return; }
    if (bh.systemStarId !== u.current.starId) {
      const delta = u.switchTo(bh.systemStarId, this.time.jd, this.time.t);
      this.camera.shiftFrame(delta, u.star);
    }
    const body = u.get(bh.entry.bodyId);
    if (!body) { this.ui.showToast(_('Black hole not found')); return; }
    this.select(body);
    this.camera.goTo(body, u.hostStar(body).position);
    const dist = body.position.distanceTo(this.camera.position);
    this.ui.showToast(_('Flying to the black hole {name}… ({dist})', { name: body.name, dist: fmtLightYears(dist) }), 2600);
  }

  /** Point the camera at a black hole (no travel). */
  centerBlackHole(id: string): void {
    const u = this.universe;
    const bh = u.blackHole(id);
    if (!bh) return;
    const body = bh.systemStarId === u.current.starId ? u.get(bh.entry.bodyId) : null;
    if (body) { this.center(body); return; }
    this.selectStar(bh.systemStarId);
    const dir = u.starRelative(bh.systemStarId, this.camera.position).normalize();
    this.camera.centerOnDirection(dir);
  }

  goToBodyId(id: string): void {
    this.goToSystemBody('c0', id);
  }

  /* ---------------- streamer-mode expedition ---------------- */

  /** Catalogue index of the star named exactly `name` (search is fuzzy: "Ran" also finds Rana). */
  private starNamed(name: string): number | null {
    const c = this.universe.catalog;
    const hits = c.search(name, 5);
    return hits.find((i) => c.nameOf(i) === name) ?? hits[0] ?? null;
  }

  hasStar(name: string): boolean {
    return this.starNamed(name) !== null;
  }

  /** The black hole's body id when we are already in its system, otherwise null. */
  blackHoleBody(id: string): string | null {
    const bh = this.universe.blackHole(id);
    return bh && bh.systemStarId === this.universe.current.starId ? bh.entry.bodyId : null;
  }

  /* ---------------- tour cues ---------------- */

  goToLimb(bodyId: string, elev: number, az: number, dist: number, aimR: number, aimAz: number, seconds = TOUR_HOP_S * 1.5): void {
    const b = this.universe.get(bodyId);
    if (!b) return;
    const noon = this.noonDirection(b, new Vector3());
    const east = new Vector3().crossVectors(b.pole, noon).normalize();
    const around = (deg: number, out: Vector3) => out.copy(noon).multiplyScalar(Math.cos(deg * DEG)).addScaledVector(east, Math.sin(deg * DEG));
    const R = b.radius;
    const pos = around(az, new Vector3()).multiplyScalar(dist * R * Math.cos(elev * DEG)).addScaledVector(b.pole, dist * R * Math.sin(elev * DEG));
    const look = around(az + aimAz, new Vector3()).multiplyScalar(aimR * R);
    // world → the body's object frame, frozen there (spin: false) so the shot holds while time runs
    const inv = new Quaternion().copy(b.rotation).invert();
    this.select(b);
    this.camera.goToPose(b, pos.applyQuaternion(inv), look.applyQuaternion(inv), b.pole.clone().applyQuaternion(inv), seconds, { spin: false });
  }

  /**
   * Over-the-shoulder shot: camera `dist` radii from `refId` on the side facing away from
   * `towardId`, so the latter fills the background; `az`/`elev` (degrees) swing it off that axis
   * (az around ecliptic north, elev toward it) so the subject does not hide its backdrop.
   */
  goToShot(refId: string, towardId: string, dist: number, az: number, elev: number, seconds = TOUR_HOP_S * 1.5): void {
    const ref = this.universe.get(refId), toward = this.universe.get(towardId);
    if (!ref || !toward) return;
    const away = new Vector3().copy(ref.position).sub(toward.position).normalize();
    if (away.lengthSq() < 0.5) away.set(1, 0, 0);
    // screen-up: ecliptic north made perpendicular to the line of sight
    const up = new Vector3(0, 1, 0).addScaledVector(away, -away.y);
    if (up.lengthSq() < 1e-6) up.set(1, 0, 0).addScaledVector(away, -away.x);
    up.normalize();
    const right = new Vector3().crossVectors(away, up).normalize();
    const ce = Math.cos(elev * DEG);
    const dir = new Vector3()
      .addScaledVector(away, ce * Math.cos(az * DEG))
      .addScaledVector(right, ce * Math.sin(az * DEG))
      .addScaledVector(up, Math.sin(elev * DEG))
      .normalize();
    if (ref.data.orbit?.kind === 'ephemeris') void ephemeris.prioritize(ref.data.orbit.table);
    this.select(ref);
    this.camera.goToVantage(ref, dir, ref.radius * dist, seconds, up);
  }

  /**
   * `goToShot` with the aim swung `yaw`° left and `pitch`° below `refId`, so the subject (and
   * `towardId` behind it) sit right of / above the centre, clear of a panel on the left or at the
   * bottom (the welcome pages). The pose is fixed to the body (no spin), so it holds while the
   * clock runs.
   */
  goToFramed(refId: string, towardId: string, dist: number, az: number, elev: number, yaw: number, pitch = 0, seconds = TOUR_HOP_S * 1.5): void {
    const ref = this.universe.get(refId), toward = this.universe.get(towardId);
    if (!ref || !toward) return;
    const away = new Vector3().copy(ref.position).sub(toward.position).normalize();
    if (away.lengthSq() < 0.5) away.set(1, 0, 0);
    const up = new Vector3(0, 1, 0).addScaledVector(away, -away.y);
    if (up.lengthSq() < 1e-6) up.set(1, 0, 0).addScaledVector(away, -away.x);
    up.normalize();
    const right = new Vector3().crossVectors(away, up).normalize();
    const ce = Math.cos(elev * DEG);
    const dir = new Vector3()
      .addScaledVector(away, ce * Math.cos(az * DEG))
      .addScaledVector(right, ce * Math.sin(az * DEG))
      .addScaledVector(up, Math.sin(elev * DEG))
      .normalize();
    const d = ref.radius * dist;
    const pos = dir.clone().multiplyScalar(d);
    // the camera's right-hand and up axes when aimed at the centre; the aim point moves the other way
    const camRight = new Vector3().crossVectors(up, dir).normalize();
    const camUp = new Vector3().crossVectors(dir, camRight).normalize();
    const look = camRight.multiplyScalar(-d * Math.tan(yaw * DEG)).addScaledVector(camUp, -d * Math.tan(pitch * DEG));
    const inv = new Quaternion().copy(ref.rotation).invert();
    if (ref.data.orbit?.kind === 'ephemeris') void ephemeris.prioritize(ref.data.orbit.table);
    this.select(ref);
    this.camera.goToPose(ref, pos.applyQuaternion(inv), look.applyQuaternion(inv), up.applyQuaternion(inv), seconds, { spin: false });
  }

  /** Unit vector from `b` toward the Sun, projected onto its equator plane (the sub-solar meridian). */
  private noonDirection(b: CelestialBody, out: Vector3): Vector3 {
    const star = this.universe.hostStar(b);
    if (star === b) {
      const e = this.universe.get('earth');
      out.copy(e ? e.position : new Vector3(1, 0, 0)).sub(b.position);
    } else out.copy(star.position).sub(b.position);
    out.addScaledVector(b.pole, -out.dot(b.pole));
    if (out.lengthSq() < 1e-6) out.set(1, 0, 0).addScaledVector(b.pole, -b.pole.x);
    return out.normalize();
  }

  /**
   * Work light: whatever brought the camera here — free flight, Go, a tour or a lesson — a body
   * we are close to has its shadows lifted to near-noon over ~2 s (backlit compositions and
   * Mercury's / Venus's slow days would otherwise leave it black), fading back down as we
   * leave. Tours add their comparison copy and any pinned body, and may opt a shot out.
   */
  private updateFill(dt: number): void {
    const want = this.fillWant;
    want.clear();
    const cam = this.camera;
    const star = this.universe.star;
    const skip = this.tourOverrides.fill === false ? cam.target : null;
    // (the world under our feet keeps the same lamp as from orbit: the night is dark, not black)
    for (const b of this.universe.current.bodies) {
      if (b === star || b === skip || b.data.type === 'star' || b.data.type === 'barycenter' || b.data.type === 'blackhole') continue;
      // spacecraft and small rocks: a floor on the reach so a few hundred metres count as close
      if (cam.position.distanceTo(b.position) < Math.max(b.radius * NEAR_LIGHT_RADII, 5)) want.add(b.id);
      else if (this.circumbinary(b)) want.add(b.id);
    }
    this.fillFull.clear();
    // proximity lamp: the user's strength
    const near = this.settings.nightLight;
    const step = dt / 2;
    for (const id of want) if (!this.fill.has(id)) this.fill.set(id, 0);
    for (const [id, v] of this.fill) {
      const nv = want.has(id) ? Math.min(1, v + step) : v - step;
      if (nv <= 0) this.fill.delete(id);
      else this.fill.set(id, nv);
    }
    this.fillOut.clear();
    for (const [id, v] of this.fill) {
      const b = this.universe.current.get(id);
      // a world circling a pair of suns is never wholly dark: the second star lights its night side
      const strength = this.fillFull.has(id) ? 1 : b && this.circumbinary(b) ? Math.max(near, CIRCUMBINARY_FILL) : near;
      if (strength > 0) this.fillOut.set(id, v * v * (3 - 2 * v) * strength);
    }
  }
  /** whether `b` (or the planet it circles) orbits a pair of stars: its lighting star is not one of its ancestors */
  private circumbinary(b: CelestialBody): boolean {
    let v = this.cbCache.get(b);
    if (v === undefined) {
      const host = this.universe.hostStar(b);
      v = false;
      if (host !== b && b.data.type !== 'star' && b.data.type !== 'pulsar') {
        let p = b.parent;
        while (p && p !== host) p = p.parent;
        v = !p;
      }
      this.cbCache.set(b, v);
    }
    return v;
  }
  private readonly cbCache = new WeakMap<CelestialBody, boolean>();
  private readonly fill = new Map<string, number>();
  private readonly fillWant = new Set<string>();
  private readonly fillFull = new Set<string>();
  private readonly fillOut = new Map<string, number>();

  /**
   * Bodies a tour step is about. Only they carry a tag while the step plays (with the comparison
   * copy and the other half of a binary); their primaries and moons / companion stars are also
   * kept on screen by the small-body filter, while everything else on the sky rests. `null` ends
   * the scoping.
   */
  setTourScope(ids: string[] | null): void {
    if (!ids) { this.overlay.scope = null; this.tourAhead = []; return; }
    this.tourAhead = ids.map((id) => this.universe.get(id));
    const tags = new Set<string>(['tour-ghost']);
    const scope = new Set<string>(['tour-ghost']);
    const u = this.universe;
    for (const id of ids) {
      tags.add(id);
      const b = u.get(id);
      if (!b) { scope.add(id); continue; }
      // its primaries, except an (empty) barycentre, whose cross and name would sit on the star's face
      for (let p: CelestialBody | null = b; p; p = p.parent) if (p === b || p.data.type !== 'barycenter') scope.add(p.id);
      const kin = (c: CelestialBody): boolean => {
        const t = c.data.type;
        return t === 'moon' || t === 'planet' || t === 'star' || t === 'blackhole';
      };
      // its moons (a planet), its planets (the star) — not the dwarfs, rocks and probes of the whole system
      for (const c of b.children) if (kin(c)) scope.add(c.id);
      // the other half of a binary (both circle a barycentre): the companion is part of the story
      if (b.parent?.data.type === 'barycenter') {
        for (const c of b.parent.children) if (kin(c) || c.data.type === 'dwarf') { scope.add(c.id); tags.add(c.id); }
      }
    }
    this.overlay.scope = tags;
  }
  /** the bodies the tour step names: their surface maps are made before the step's cues show them */
  private tourAhead: (CelestialBody | undefined)[] = [];

  setTourOverrides(o: SceneOverrides): void {
    this.tourOverrides = o;
    const s = this.settings;
    this.grid.setVisible(o.eclipticGrid ?? s.eclipticGrid, o.equatorialGrid ?? s.equatorialGrid);
    this.engine.setFov(o.fov ?? s.fov);
    this.engine.renderer.toneMappingExposure = o.exposure ?? s.exposure;
  }

  imageryLoaded(bodyId: string): boolean {
    const t = this.bodies.view(bodyId)?.tiles;
    return !t || !this.settings.imagery || t.loaded;
  }

  pinImagery(bodyId: string, on: boolean): void {
    const t = this.bodies.view(bodyId)?.tiles;
    if (t) t.pinned = on;
  }

  /** Sky view: camera `alt` km above `refId`, on the side facing the `toward` bodies, aimed at their midpoint. */
  lookFrom(refId: string, toward: string[], alt: number): void {
    const ref = this.universe.get(refId);
    if (!ref) return;
    const aim = new Vector3();
    let n = 0;
    for (const id of toward) {
      const b = this.universe.get(id);
      if (!b) continue;
      // average of unit directions: the midpoint on the sky, not the midpoint in space
      aim.add(_dir.copy(b.position).sub(ref.position).normalize());
      n++;
    }
    if (!n) return;
    aim.normalize();
    const cam = this.camera;
    cam.position.copy(ref.position).addScaledVector(aim, ref.radius + alt);
    // An eclipse (a near body over a far one, their line passing close to `ref`): stand where that
    // line meets the ground, i.e. under the shadow axis. From the sub-point of the midpoint the
    // near body's parallax would leave it off-centre (by γ × its parallax, ~8′ for the Moon).
    const pair = toward.map((id) => this.universe.get(id)).filter((b): b is CelestialBody => !!b);
    if (pair.length === 2) {
      const [near, far] = pair[0].position.distanceToSquared(ref.position) < pair[1].position.distanceToSquared(ref.position) ? pair : [pair[1], pair[0]];
      const d = _v2.copy(near.position).sub(far.position).normalize();
      const w = _v3.copy(near.position).sub(ref.position);
      const t0 = -w.dot(d);
      const miss2 = w.lengthSq() - t0 * t0;
      const R = ref.radius;
      if (t0 > 0 && miss2 < 4 * R * R) {
        const t = miss2 < R * R ? t0 - Math.sqrt(R * R - miss2) : t0;
        const foot = w.addScaledVector(d, t).normalize();
        cam.position.copy(ref.position).addScaledVector(foot, R + alt);
        aim.copy(far.position).sub(cam.position).normalize();
      }
    }
    // keep the reference body's pole as screen-up so the horizon reads naturally
    const up = _up.copy(ref.pole).addScaledVector(aim, -ref.pole.dot(aim));
    if (up.lengthSq() < 1e-6) up.set(0, 1, 0);
    // Matrix4.lookAt(eye, target, up): the camera's -Z ends up pointing from eye toward target
    _m4.lookAt(_zero, aim, up.normalize());
    cam.quaternion.setFromRotationMatrix(_m4);
    cam.setReference(ref);
    cam.target = null;
    cam.anchor = null;
    cam.autopilot = null;
    cam.autoOrbit = 0;
    cam.mode = 'free';
  }


  /** Fly to a body of any system, switching the reference frame to that system first if needed. */
  goToSystemBody(starId: StarId, bodyId: string): void {
    const u = this.universe;
    if (starId !== u.current.starId) {
      const delta = u.switchTo(starId, this.time.jd, this.time.t);
      this.camera.shiftFrame(delta, u.star);
    }
    const b = u.get(bodyId);
    if (b) this.goTo(b);
    else this.ui.showToast(_('Target not found'));
  }

  toggleFollow(): void {
    const cam = this.camera;
    if (this.landedOn) { this.takeOff(); return; }
    if (this.selected) {
      if (cam.mode === 'orbit' && cam.target === this.selected) {
        cam.setMode('free');
        this.ui.showToast(_('Free flight'));
      } else {
        cam.anchor = null;
        cam.target = this.selected;
        cam.setMode('orbit');
        this.ui.showToast(_('Following {name}', { name: this.selected.name }));
      }
      return;
    }
    // stars of other systems, galaxies, nebulae: orbit a fixed point of the current frame
    const sel = this.selectionHit();
    const pivot = sel ? this.skyPivot(sel) : null;
    if (!pivot) return;
    const { point: centre, radius, name } = pivot;
    if (cam.mode === 'orbit' && cam.anchor && cam.anchor.position.distanceToSquared(centre) < 1e-6 * Math.max(1, centre.lengthSq())) {
      cam.setMode('free');
      this.ui.showToast(_('Free flight'));
    } else {
      cam.orbitPoint(centre, radius, name);
      this.ui.showToast(_('Following {name}', { name }));
    }
  }

  /** The sky object selected (a star of another system, a galaxy, a nebula), as a click on it would find it */
  private selectionHit(): SkyHit | null {
    if (this.selectedStar !== null && this.selectedStar !== this.universe.current.starId) return { kind: 'star', id: this.selectedStar };
    if (this.selectedGalaxy !== null) return { kind: 'galaxy', index: this.selectedGalaxy };
    if (this.selectedLandmark !== null) return { kind: 'landmark', index: this.selectedLandmark };
    if (this.selectedFar !== null) return { kind: 'far', ref: this.selectedFar };
    return null;
  }

  /**
   * A sky object as an orbit pivot: its position in the current frame (km) and how near the camera
   * may come. Black holes of other systems have none (their system's star is the way there).
   */
  private skyPivot(hit: SkyHit): { point: Vector3; radius: number; name: string } | null {
    const u = this.universe;
    switch (hit.kind) {
      case 'star': return { point: u.starRelative(hit.id, _zero), radius: u.starInfo(hit.id).radiusKm * 5, name: u.starName(hit.id) };
      case 'galaxy': return { point: u.galaxyRelative(hit.index, new Vector3()), radius: u.galaxies.radius[hit.index] * PARSEC_KM * 0.02, name: u.galaxies.name(hit.index) };
      case 'landmark': return { point: u.landmarkRelative(hit.index, new Vector3()), radius: u.landmarks[hit.index].def.radiusPc * PARSEC_KM * 0.3, name: _(u.landmarks[hit.index].def.name) };
      case 'far': return { point: this.farRelative(hit.ref, _zero), radius: this.farRadiusPc(hit.ref) * PARSEC_KM * 0.05, name: this.farName(hit.ref) };
      default: return null;
    }
  }

  /** select what a sky hit points at (as a click does) */
  private selectHit(hit: SkyHit): void {
    switch (hit.kind) {
      case 'star': this.selectStar(hit.id); break;
      case 'galaxy': this.selectGalaxy(hit.index); break;
      case 'landmark': this.selectLandmark(hit.index); break;
      case 'far': this.selectFar(hit.ref); break;
      default: break;
    }
  }

  /**
   * A wheel or pinch gesture starts at (x, y), CSS px. With something selected and on screen, the zoom
   * goes toward it wherever the gesture is; with nothing selected, toward an object near the
   * pointer. The camera follows it from the first step in; otherwise it zooms toward the pivot as
   * always. Only while orbiting: in free flight the wheel sets the speed.
   */
  private onZoomStart(x: number, y: number): void {
    const cam = this.camera;
    cam.zoomSnap = cam.mode === 'orbit' && !cam.autopilot ? this.zoomSnapAt(x, y) : null;
  }

  private zoomSnapAt(x: number, y: number): ZoomSnap | null {
    const tol = this.input.coarse ? 2 : 1;
    const near = 24 * tol;
    const bodySnap = (b: CelestialBody): ZoomSnap | null => b === this.camera.target ? null : {
      body: b, point: b.position, minKm: Math.max(b.radius * 1.05, 1), name: b.name,
      onTake: () => { this.select(b); this.ui.showToast(_('Following {name}', { name: b.name })); },
    };
    const skySnap = (hit: SkyHit): ZoomSnap | null => {
      const p = this.skyPivot(hit);
      return p && {
        body: null, point: p.point, minKm: p.radius, name: p.name,
        onTake: () => { this.selectHit(hit); this.ui.showToast(_('Following {name}', { name: p.name })); },
      };
    };
    // the selection, wherever the gesture is (always the same target: a pinch never slides it away);
    // off screen, or followed already, the zoom goes toward the pivot
    if (this.selected) return this.onScreen(this.selected.position) ? bodySnap(this.selected) : null;
    const sel = this.selectionHit();
    if (sel) {
      const p = this.skyPivot(sel);
      const followed = p && this.camera.anchor && this.camera.anchor.position.distanceTo(p.point) < p.radius;
      return p && !followed && this.onScreen(p.point) ? skySnap(sel) : null;
    }
    // nothing selected: an object under the pointer (the body followed is the pivot already)
    const b = this.overlay.pick(x, y, near);
    if (b) return bodySnap(b);
    const hit = this.hitSky(x, y, tol);
    return hit ? skySnap(hit) : null;
  }

  /** `true` when a point of the current frame (km) is in front of the camera and within the view */
  private onScreen(point: Vector3): boolean {
    const v = this.screenV.copy(point).sub(this.camera.position).project(this.engine.camera);
    return v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
  }
  private readonly screenV = new Vector3();

  /* ---------------- Missions ---------------- */
  launchMission(plan: MissionPlan, follow: boolean, fitSeconds: number): ActiveMission {
    const t = this.time;
    const rate = fitSeconds > 0 ? Math.max(1, plan.durationS / fitSeconds) : 1;
    // start a few real seconds before departure so the launch is visible
    const preRoll = (3 * rate) / 86400;
    if (t.jd < plan.departureJd - preRoll || t.jd > plan.departureJd) t.jd = plan.departureJd - preRoll;
    if (rate > 1) t.setRate(rate); else t.setRate(1);
    const m = this.missions.launch(plan, t.jd, t.t);
    m.autoRate = rate > 1;
    this.trajectories.add(m);
    if (follow) this.followMission(m);
    this.ui.showToast(`${_('{name} launched', { name: m.name })} · ${plan.originName} → ${plan.targetName} · ${fmtDuration(plan.durationS)}${rate > 1 ? ` · ${_('time')} ${t.rateLabel()}` : ''}`, 3200);
    return m;
  }

  followMission(m: ActiveMission): void {
    this.missions.followed = m;
    this.followOffsetValid = false;
    if (!m.body) {
      // vehicle lives in another system right now: go there
      const ph = m.phase;
      if (ph && 'system' in ph && ph.system !== this.universe.current.starId) {
        const delta = this.universe.switchTo(ph.system, this.time.jd, this.time.t);
        this.camera.shiftFrame(delta, this.universe.star);
      }
      this.missions.update(this.time.jd, this.time.t);
    }
    if (m.body) {
      this.select(m.body);
      this.camera.goTo(m.body, this.universe.star.position);
    }
  }

  cancelMission(m: ActiveMission): void {
    const b = m.body;
    if (this.missions.followed === m && m.autoRate) this.time.setRate(1);
    this.missions.cancel(m);
    this.trajectories.remove(m);
    if (b) {
      if (this.selected === b) this.select(null);
      if (this.camera.target === b) { this.camera.target = null; this.camera.setMode('free'); this.camera.setReference(null); }
    }
    this.ui.showToast(_('Mission {name} removed', { name: m.name }));
  }

  showToast(msg: string, ms?: number): void { this.ui.showToast(msg, ms); }

  private onMissionSpawned(m: ActiveMission, b: CelestialBody): void {
    this.bodies.addBody(b, this.universe.current);
    this.points.setViews(this.bodies.views);
    if (this.missions.followed === m) {
      if (this.followOffsetValid) {
        this.camera.placeAt(b, this.followOffset);
        this.followOffsetValid = false;
      }
      if (this.selected === null || this.selected.id === b.id) this.select(b);
    }
  }

  private onMissionDespawned(m: ActiveMission, b: CelestialBody): void {
    this.bodies.removeBody(b.id);
    this.points.setViews(this.bodies.views);
    if (this.camera.target === b) {
      this.followOffset.copy(this.camera.position).sub(b.position);
      const d = this.followOffset.length();
      // keep a sensible viewing distance for the respawned vehicle
      if (!(d > b.radius * 1.2 && d < b.radius * 400)) this.followOffset.normalize().multiplyScalar(b.radius * 5);
      this.followOffsetValid = this.missions.followed === m;
      if (!this.followOffsetValid) { this.camera.target = null; this.camera.setMode('free'); this.camera.setReference(null); }
    }
    if (this.selected === b) this.selected = null;
  }

  private onMissionFrameSwitch(_m: ActiveMission, systemId: StarId): void {
    const u = this.universe;
    if (systemId === u.current.starId) return;
    try {
      const delta = u.switchTo(systemId, this.time.jd, this.time.t);
      this.camera.shiftFrame(delta, u.star);
      this.selectStar(null); this.selectGalaxy(null); this.selectLandmark(null);
      this.ui.showToast(_('Reference frame: {name} system', { name: u.star.name }), 2600);
    } catch (e) {
      console.error(e);
    }
  }

  private onMissionArrived(m: ActiveMission): void {
    if (m.autoRate && this.missions.followed === m) {
      this.time.setRate(1);
      m.autoRate = false;
    }
    this.ui.showToast(`${m.name}: ${_('Arrived at {name}', { name: m.plan.targetName })}`, 3200);
  }

  hasBody(id: string): boolean {
    return SOLAR_SYSTEM.some((b) => b.id === id);
  }

  /** Camera direction from `b` (scene axes, unit) and distance in radii (share links) */
  viewOf(b: CelestialBody): { dir: [number, number, number]; radii: number } {
    const d = _dir.copy(this.camera.position).sub(b.position);
    const len = Math.max(d.length(), b.radius * 1.01);
    return { dir: [d.x / len, d.y / len, d.z / len], radii: len / b.radius };
  }

  /** Apply the launch URL (?target=, &t=, &rate=, &cam=, ?open=) once the app is up. */
  launch(p: LaunchParams): void {
    if (p.time) this.time.setDate(p.time);
    if (p.target) {
      const b = this.universe.get(p.target);
      if (b) {
        if (b.data.orbit?.kind === 'ephemeris') void ephemeris.prioritize(b.data.orbit.table);
        this.select(b);
        if (p.cam) {
          this.universe.update(this.time.jd, this.time.t);
          this.camera.placeAt(b, _dir.set(p.cam.dir[0], p.cam.dir[1], p.cam.dir[2]).multiplyScalar(p.cam.radii * b.radius));
          this.camera.autoOrbit = 0;
        } else this.camera.goTo(b, this.universe.hostStar(b).position);
      } else this.ui.showToast(_('Target not found'));
    }
    if (p.open) void this.openRef(p.open);
    if (p.rate !== null) { if (p.rate === 0) { if (!this.time.paused) this.time.togglePause(); } else this.time.setRate(p.rate); }
  }

  /** `?open=`: fly to a star, an exoplanet, a landmark, a black hole or a galaxy */
  private async openRef(ref: string): Promise<void> {
    const u = this.universe;
    const sep = ref.indexOf(':');
    const kind = ref.slice(0, sep), id = ref.slice(sep + 1);
    if (kind === 'star' && /^c\d+$/.test(id) && catalogIndexOf(id) < u.catalog.core) { this.goToStar(id); return; }
    if (kind === 'planet') {
      const slash = id.indexOf('/');
      const star = id.slice(0, slash), planet = id.slice(slash + 1);
      const i = catalogIndexOf(star);
      if (/^c\d+$/.test(star) && u.exoplanets.hosts.get(i)?.planets.some((pl) => pl.name === planet)) { this.goToSystemBody(star, exoBodyId(i, planet)); return; }
    }
    if (kind === 'landmark') {
      const k = u.landmarks.findIndex((l) => l.def.id === id);
      if (k >= 0) { this.selectLandmark(k); this.goToLandmark(k); return; }
    }
    if (kind === 'bh' && u.blackHole(id)) { this.goToBlackHole(id); return; }
    if (kind === 'galaxy') {
      const hits = u.galaxies.search(id, 12);
      const k = hits.find((h) => u.galaxies.name(h) === id) ?? hits[0];
      if (k !== undefined) { this.goToGalaxy(k); return; }
    }
    if (kind === 'find') {
      // the deep catalogue (Tycho-2, Gaia) arrives in the background
      await u.catalog.loadTiers();
      const i = u.catalog.search(id, 1)[0];
      if (i !== undefined) { this.goToStar(`c${i}`); return; }
    }
    this.ui.showToast(_('Target not found'));
  }

  applySettings(byUser = false): void {
    const s = this.settings;
    if (byUser && this.gfxProbe) {
      this.gfxProbe = false;
      this.frameTimes.length = 0;
      if (this.persistSettings) finishGraphicsProbe();
    }
    if (this.persistSettings) saveSettings(s);
    this.engine.setFov(s.fov);
    this.engine.bloom.enabled = s.bloom;
    if (s.autoExposure && !this.engine.autoExposure.active) this.engine.autoExposure.resetAdaptation();
    this.engine.autoExposure.active = s.autoExposure;
    this.volumes.enabled = s.volumetrics;
    this.landmarkSprites.setShapes(!s.volumetrics);
    this.volumes.scale = this.engine.mobile ? 0.35 : 0.5;
    this.engine.setRenderScale(s.renderScale * (s.autoResolution ? this.autoScale : 1));
    this.resizeOverlay();
    this.engine.renderer.toneMappingExposure = this.tourOverrides.exposure ?? s.exposure;
    this.overlay.showLabels = s.labels;
    this.overlay.showMarkers = s.markers;
    this.overlay.showStarNames = s.starNames;
    this.overlay.showGalaxyNames = s.galaxyNames;
    this.overlay.showDistances = s.distances;
    this.overlay.dimStrength = s.dimByDistance;
    this.overlay.clean = s.cleanView;
    const ov = this.tourOverrides;
    this.grid.setVisible(this.uiVisible && (ov.eclipticGrid ?? s.eclipticGrid), this.uiVisible && (ov.equatorialGrid ?? s.equatorialGrid));
    this.galaxySprites.setVisible(s.galaxies);
    // generated content: procedural stars, the procedural galaxy field and the far cosmic-web tiers
    this.galaxySprites.setProcedural(s.procedural);
    for (const sp of this.farSprites) sp.setVisible(s.galaxies && s.procedural);
    this.procPoints.setVisible(s.procedural);
    this.clusterPoints.setVisible(s.procedural);
    if (!s.procedural && this.selectedGalaxy !== null && !this.universe.galaxies.isReal(this.selectedGalaxy)) this.selectGalaxy(null);
    if ((!s.procedural || !s.galaxies) && this.selectedFar) this.selectFar(null);
    // "what is real?" view: generated stars & galaxies in green
    this.procPoints.setHighlight(s.highlightProcedural);
    this.clusterPoints.setHighlight(s.highlightProcedural);
    this.galaxySprites.setHighlight(s.highlightProcedural);
    for (const sp of this.farSprites) sp.setHighlight(s.highlightProcedural);
    for (const c of this.clouds.values()) c.setHighlight(s.highlightProcedural);
    this.overlay.highlightProcedural = s.highlightProcedural;
    this.camera.mouseSensitivity = 0.0032 * s.mouseSensitivity;
    this.camera.invertY = s.invertY;
    this.applyDeepCatalog();
    this.ui.syncSettings();
  }

  private deepCatalogStarted = false;

  /** The ~2.8 M fainter real stars: streamed once on first use, then only shown / hidden */
  private applyDeepCatalog(): void {
    const on = this.settings.deepCatalog;
    const c = this.universe.catalog;
    c.tierSearch = on;
    this.starPoints.setTiersVisible(on);
    if (on && !this.deepCatalogStarted) {
      this.deepCatalogStarted = true;
      c.loadTiers().catch((e) => console.warn('deep star catalogue', e));
    }
    this.updateRealCoverage();
  }

  /** Generated Milky Way stars give way wherever the loaded real catalogue is complete */
  private updateRealCoverage(): void {
    const c = this.universe.catalog;
    const loaded = new Set(this.settings.deepCatalog ? c.loadedTiers.map((t) => t.file) : []);
    // GCNS: every star within 100 pc; Tycho-2 is ~99 % complete to V 11 and ~90 % to V 11.5
    const bubble = loaded.has('stars-gcns.bin') ? 100 : 80;
    const mag = loaded.has('stars-tycho-c.bin') ? 11.5 : loaded.has('stars-tycho-b.bin') ? 11 : loaded.has('stars-tycho-a.bin') ? 10 : -Infinity;
    this.universe.procStars.setRealCoverage(bubble, mag);
  }

  toggleEUV(): void {
    this.euv = !this.euv;
    this.ui.showToast(this.euv ? _('Extreme ultraviolet view (SDO 304 Å): the star\'s chromosphere') : _('Visible light'));
  }

  screenshot(): void {
    this.wantScreenshot = true;
  }

  private grabFrame(list: Array<{ maxW: number; resolve: (b: Blob | null) => void }>): void {
    const src = this.engine.renderer.domElement;
    for (const { maxW, resolve } of list) {
      try {
        const k = Math.min(1, maxW / src.width);
        const c = document.createElement('canvas');
        c.width = Math.round(src.width * k);
        c.height = Math.round(src.height * k);
        c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
        c.toBlob((b) => resolve(b), 'image/jpeg', 0.86);
      } catch {
        resolve(null);
      }
    }
  }

  toggleUI(): void {
    this.uiVisible = !this.uiVisible;
    document.getElementById('ui')?.classList.toggle('hidden', !this.uiVisible);
    this.applySettings();   // grids follow the UI
  }

  /* ---------------- Input ---------------- */
  private onClick(x: number, y: number, dbl: boolean): void {
    // fingers are less precise than a mouse pointer
    const tol = this.input.coarse ? 2 : 1;
    if (this.overlay.hitSun(x, y)) { this.faceSun(dbl); return; }
    const b = this.overlay.pick(x, y, 22 * tol);
    if (b) {
      this.select(b);
      if (dbl) this.goTo(b);
      return;
    }
    const eng = this.engine;
    // a belt rock the visitor is close to: it becomes a real (discovered) asteroid
    const rock = this.belts.pick(x, y, eng.camera, eng.width, eng.height, 9 * tol);
    if (rock) {
      const first = this.belts.real[rock.belt];
      const nb = first !== null && first !== undefined ? this.spawnSmallBody(first + rock.index) : this.discoverAsteroid(rock);
      if (nb) { this.select(nb); if (dbl) this.goTo(nb); return; }
    }
    const hit = this.hitSky(x, y, tol);
    if (hit) {
      switch (hit.kind) {
        case 'star': this.selectStar(hit.id); if (dbl) this.goToStar(hit.id); break;
        case 'blackhole': { const bh = this.universe.blackHole(hit.id); if (bh) { this.selectStar(bh.systemStarId); if (dbl) this.goToBlackHole(hit.id); } break; }
        case 'landmark': this.selectLandmark(hit.index); if (dbl) this.goToLandmark(hit.index); break;
        case 'galaxy': this.selectGalaxy(hit.index); if (dbl) this.goToGalaxy(hit.index); break;
        case 'far': this.selectFar(hit.ref); if (dbl) this.goToFar(hit.ref); break;
      }
      return;
    }
    const fovRad = eng.camera.fov * DEG;
    const pxPerRad = eng.height / 2 / Math.tan(fovRad / 2);
    // Inside a nebula / cluster the gas and the unresolved glow fill the view: a click on them is a
    // click on the object itself
    const around = this.landmarkAround();
    if (around >= 0) {
      this.selectLandmark(around);
      if (dbl) this.goToLandmark(around);
      return;
    }
    // Inside / next to a galaxy its glow is a statistical point cloud, not stars: say so instead of
    // silently ignoring the click, and tell the visitor where the selectable stars are
    if (this.clouds.size && this.cloudUnderPointer(x, y, pxPerRad)) {
      const any = this.universe.procStars.tiers.some((t) => t.count > 0);
      this.ui.showToast(!any
        ? _('Unresolved star field · fly into the galaxy for individual stars')
        : this.settings.proceduralNames
          ? _('Unresolved star field · clickable stars carry a name (YE …)')
          : _('Unresolved star field · nearby individual stars are clickable (the cursor changes)'), 3200);
      return;
    }
    // inside a resolved far cluster a click on nothing in particular is a click on the cluster
    if (this.farCluster && this.farCluster.ratio(this.camPc) < 1.6) {
      const ref = { tier: this.farCluster.tierIndex, index: this.farCluster.index, member: -1 };
      this.selectFar(ref);
      if (dbl) this.goToFar(ref);
    }
  }

  /** Anything selectable on the sky at a screen point: catalogue / generated star, landmark, galaxy */
  private hitSky(x: number, y: number, tol = 1): SkyHit | null {
    const eng = this.engine;
    const u = this.universe;
    // the label text counts as the object: from afar the dot itself is a sub-pixel target
    const lbl = this.overlay.hitLabel(x, y, 3 * tol);
    if (lbl) {
      switch (lbl.kind) {
        case 'star': if (lbl.index >= 0) return { kind: 'star', id: `c${lbl.index}` }; if (lbl.id) return { kind: 'star', id: lbl.id }; break;
        case 'blackhole': if (lbl.id) return { kind: 'blackhole', id: lbl.id }; break;
        default: return { kind: lbl.kind, index: lbl.index };
      }
    }
    // every layer proposes its best candidate as drawn (size, alpha); the best score wins across
    // layers, so a faint dot near a bright nebula / galaxy no longer steals the click
    type SkyHit = NonNullable<ReturnType<App['hitSky']>>;
    const slack = 5 * tol;
    let best: PickHit<SkyHit> | null = null;
    const offer = <T,>(h: PickHit<T> | null, wrap: (v: T) => SkyHit): void => {
      if (h) best = better(best, { ...h, value: wrap(h.value) });
    };
    offer(this.starPoints.pickHit(x, y, eng.camera, eng.width, eng.height, u.current.catalogIndex, slack), (i) => ({ kind: 'star', id: `c${i}` }));
    offer(this.procPoints.pickHit(x, y, eng.camera, eng.width, eng.height, u.current.starId, slack), (id) => ({ kind: 'star', id }));
    offer(this.clusterPoints.pickHit(x, y, eng.camera, eng.width, eng.height, u.current.starId, slack), (id) => ({ kind: 'star', id }));
    offer(this.landmarkSprites.pickHit(x, y, eng.camera, eng.width, eng.height, slack), (index) => ({ kind: 'landmark', index }));
    const pxPerRad = eng.height / 2 / Math.tan((eng.camera.fov * DEG) / 2);
    offer(this.galaxySprites.pickHit(x, y, eng.camera, eng.width, eng.height, pxPerRad, this.galaxyBoost, u.currentGalaxy ?? -1, slack, this.clouds),
      (index) => ({ kind: 'galaxy', index }));
    // far universe: member galaxies of the resolved cluster, then the aggregated knots themselves
    if (this.settings.galaxies && this.settings.procedural) {
      const fc = this.farCluster, fs = this.farClusterSprites;
      if (fc && fs) {
        offer(fs.pickHit(x, y, eng.camera, eng.width, eng.height, pxPerRad, this.galaxyBoost, -1, slack),
          (m) => ({ kind: 'far', ref: { tier: fc.tierIndex, index: fc.index, member: m } }));
      }
      for (let k = 0; k < this.farSprites.length; k++) {
        offer(this.farSprites[k].pickHit(x, y, eng.camera, eng.width, eng.height, pxPerRad, 1, fc && fc.tierIndex === k ? fc.index : -1, slack),
          (index) => ({ kind: 'far', ref: { tier: k, index, member: -1 } }));
      }
    }
    return (best as PickHit<SkyHit> | null)?.value ?? null;
  }

  /** Index of the extended landmark (nebula, cluster, remnant) the camera is inside of, or -1 */
  private landmarkAround(): number {
    const u = this.universe;
    let best = -1, bestRatio = 1.6;
    for (let i = 0; i < u.landmarks.length; i++) {
      const l = u.landmarks[i];
      if (l.def.kind === 'star' || l.def.kind === 'pulsar' || l.def.radiusPc < 0.2) continue;
      const ratio = l.positionPc.distanceTo(this.camPc) / l.def.radiusPc;
      if (ratio < bestRatio) { bestRatio = ratio; best = i; }
    }
    return best;
  }

  /** Is the screen point on the resolved point cloud of a nearby galaxy (unresolved star light)? */
  private cloudUnderPointer(x: number, y: number, pxPerRad: number): boolean {
    const eng = this.engine;
    for (const i of this.clouds.keys()) {
      const { angRad, ratio } = this.galaxySprites.apparent(i);
      if (ratio < 1.2) return true; // inside: the whole sky is the cloud
      this.galaxySprites.direction(i, _dir).multiplyScalar(1e11).project(eng.camera);
      if (_dir.z > 1 || _dir.z < -1) continue;
      const sx = (_dir.x * 0.5 + 0.5) * eng.width, sy = (-_dir.y * 0.5 + 0.5) * eng.height;
      if (Math.hypot(sx - x, sy - y) < angRad * pxPerRad) return true;
    }
    return false;
  }

  private onKey(code: string, e: KeyboardEvent): void {
    const s = this.settings;
    const sel = this.selected;
    switch (code) {
      case 'KeyG':
        if (sel) this.goTo(sel);
        else if (this.selectedStar !== null) this.goToStar(this.selectedStar);
        else if (this.selectedGalaxy !== null) this.goToGalaxy(this.selectedGalaxy);
        else if (this.selectedLandmark !== null) this.goToLandmark(this.selectedLandmark);
        else if (this.selectedFar !== null) this.goToFar(this.selectedFar);
        break;
      case 'KeyC':
        if (sel) this.center(sel);
        else if (this.selectedStar !== null) this.centerStar(this.selectedStar);
        else if (this.selectedGalaxy !== null) this.centerGalaxy(this.selectedGalaxy);
        else if (this.selectedLandmark !== null) this.centerLandmark(this.selectedLandmark);
        else if (this.selectedFar !== null) this.centerFar(this.selectedFar);
        break;
      case 'KeyT': this.toggleFollow(); break;
      case 'KeyI': if (this.landedOn) this.takeOff(); else this.land(); break;
      case 'KeyV': this.toggleFreeRoam(); break;
      case 'KeyH': case 'Home': {
        e.preventDefault();
        if (this.universe.current.catalogIndex === 0) this.goTo(this.universe.get('earth')!);
        else this.goToStar('c0');
        break;
      }
      case 'KeyU': this.ui.toggleMission(); break;
      case 'KeyM':
        // Milky Way overview
        this.goToGalaxy(0);
        break;
      case 'Escape':
        if (this.camera.autopilot) this.camera.autopilot = null;
        else { this.select(null); this.selectStar(null); this.selectGalaxy(null); this.selectLandmark(null); }
        this.ui.toggleHelp(false);
        this.ui.toggleAbout(false);
        this.ui.toggleMenu(false);
        break;
      case 'KeyJ': this.time.reverseWarp(); break;
      case 'KeyK': this.time.togglePause(); break;
      case 'KeyL': this.time.forwardWarp(); break;
      case 'Backslash': this.time.setNow(); this.ui.showToast(_('Real time')); break;
      case 'KeyO': s.orbits = !s.orbits; this.applySettings(); this.ui.showToast(`${_('Orbits')}: ${s.orbits ? _('on') : _('off')}`); break;
      case 'KeyN': s.cleanView = !s.cleanView; this.applySettings(); this.ui.showToast(s.cleanView ? _('Clean view: markers and names hidden') : _('Markers and names shown')); break;
      case 'Semicolon': s.eclipticGrid = !s.eclipticGrid; this.applySettings(); break;
      case 'Quote': s.equatorialGrid = !s.equatorialGrid; this.applySettings(); break;
      case 'KeyB': s.bloom = !s.bloom; this.applySettings(); break;
      case 'KeyP': this.screenshot(); break;
      case 'KeyX': this.toggleEUV(); break;
      case 'Tab': e.preventDefault(); this.toggleUI(); break;
      case 'F1': e.preventDefault(); this.ui.toggleHelp(); break;
      case 'Slash': e.preventDefault(); (document.getElementById('search-input') as HTMLInputElement).focus(); break;
      case 'Equal': case 'NumpadAdd': this.time.faster(); break;
      case 'Minus': case 'NumpadSubtract': this.time.slower(); break;
      case 'BracketLeft': s.fov = Math.max(20, s.fov - 5); this.applySettings(); break;
      case 'BracketRight': s.fov = Math.min(110, s.fov + 5); this.applySettings(); break;
      default: {
        const m = /^Digit(\d)$/.exec(code);
        if (m) {
          const ids = this.universe.current.planetIds;
          const idx = m[1] === '0' ? 9 : parseInt(m[1], 10) - 1;
          const id = idx === 9 && this.universe.current.catalogIndex !== 0 ? this.universe.star.id : ids[idx];
          const b = id && this.universe.get(id);
          if (b) this.goTo(b);
        }
      }
    }
  }

  /**
   * Free flight between systems: when another star becomes clearly the nearest one,
   * hand the camera over to that system's frame.
   */
  private checkFrameSwitch(dt: number): void {
    this.frameCheckAcc += dt;
    // free flight, or orbiting a fixed point (a star zoomed toward): never while following a body of this system
    const cam = this.camera;
    const followsPoint = cam.mode === 'orbit' && cam.target === null && cam.anchor !== null;
    if (this.frameCheckAcc < 0.5 || cam.autopilot || (cam.mode !== 'free' && !followsPoint)) return;
    this.frameCheckAcc = 0;
    const u = this.universe;
    const curDistPc = this.camera.position.length() / PARSEC_KM;
    if (curDistPc < 0.02) return; // still deep inside the current system
    const n = u.nearestStar(this.camera.position, 3);
    // following a point, switch only into the star followed (not past a star while circling a nebula)
    if (followsPoint && u.starRelative(n.id, _zero).distanceTo(cam.anchor!.position) > cam.anchor!.radius * 10) return;
    // Only re-anchor when we are actually close to another star (a few pc): switching on every
    // nearest-neighbour change while cruising through a galaxy would reset velocity constantly.
    if (n.id === u.current.starId || n.distPc > 3 || n.distPc > curDistPc * 0.7) return;
    // …and not while flying past it at cruising speed (re-anchoring would throttle the flight
    // speed to the new star's altitude); switch once we linger (< ~0.5 s to cross the gap)
    if (this.camera.speed > n.distPc * PARSEC_KM * 2) return;
    const delta = u.switchTo(n.id, this.time.jd, this.time.t);
    this.camera.shiftFrame(delta, u.star);
    if (this.camera.target === u.star) {
      // the star zoomed toward is now this system's star: select the body itself
      this.select(u.star);
    } else if (!followsPoint) {
      this.select(null);
      this.selectStar(null);
      this.selectGalaxy(null);
    }
    this.ui.showToast(_('Reference frame: {name} system', { name: u.star.name }));
  }

  /**
   * Galaxy-scale bookkeeping (a few times per second): which galaxy are we in, which clouds
   * to keep alive, procedural star cells, speed hint, sprite boost.
   */
  private updateGalaxyScale(force: boolean): void {
    const u = this.universe;
    const g = u.galaxies;
    const camPc = this.camPc;
    const scene = this.engine.scene;

    // containing galaxy (score < 1 ⇒ inside 3 radii)
    const inside = g.containing(camPc, 3);
    u.currentGalaxy = inside;

    // clouds for the (at most 3) galaxies nearest in radii, within 18 radii (sprite ↔ cloud
    // crossfade range): in a crowded cluster the one we're at must not lose its slot to bystanders
    const close: Array<[number, number]> = [];
    for (let i = 0; i < g.count; i++) {
      if (!this.settings.procedural && !g.isReal(i)) continue;
      const dx = g.positions[i * 3] - camPc.x, dy = g.positions[i * 3 + 1] - camPc.y, dz = g.positions[i * 3 + 2] - camPc.z;
      const ratio = Math.sqrt(dx * dx + dy * dy + dz * dz) / g.radius[i];
      if (ratio < 18) close.push([i, ratio]);
    }
    // (the selected one first: a small galaxy beside giants is the further off in radii)
    const sel = this.selectedFar;
    const pin = this.selectedGalaxy ?? (sel && sel.member >= 0 ? g.guestOf(farKey(sel)) : -1);
    close.sort((a, b) => (a[0] === pin ? -1 : b[0] === pin ? 1 : a[1] - b[1]));
    const wanted = new Set(close.slice(0, 3).map(([i]) => i));
    for (const [i, c] of this.clouds) if (!wanted.has(i)) { c.dispose(scene); this.clouds.delete(i); }
    for (const i of wanted) {
      if (this.clouds.has(i)) continue;
      const n = i === 0 ? 260_000 : Math.round(Math.min(160_000, 40_000 + g.radius[i] * 6));
      const cloud = new GalaxyCloud(i, g.model(i), scene, n, this.maxPointPx, this.volumes);
      cloud.setHighlight(this.settings.highlightProcedural);
      this.clouds.set(i, cloud);
    }

    // procedural stars for the galaxy we're in (none at all when generated content is switched off)
    u.procStars.update(camPc, this.settings.procedural ? inside : null);
    // generated deep-sky objects of the neighbourhood (nebulae, clusters, remnants, exotic stars)
    const selectedId = this.selectedLandmark !== null ? u.landmarks[this.selectedLandmark]?.def.id : null;
    if (u.procLandmarks.update(camPc, this.settings.procedural ? inside : null) || this.landmarkSprites.count !== u.landmarks.length) {
      u.setProcLandmarks(u.procLandmarks.list);
      if (selectedId) {
        let idx = u.landmarks.findIndex((l) => l.def.id === selectedId);
        // a generated object selected from beyond the neighbourhood (a destination, a saved place)
        // stays in the list: it must not vanish from under the flight to it
        if (idx < 0 && this.settings.procedural && u.landmark(selectedId)) idx = u.landmarks.findIndex((l) => l.def.id === selectedId);
        this.selectedLandmark = idx >= 0 ? idx : null;
      }
      this.landmarkSprites.rebuild();
    }
    this.checkDiscoveries(camPc);

    // sprite exaggeration: physical inside a galaxy, boosted in intergalactic space
    let nearestRatio = Infinity;
    for (let i = 0; i < g.count; i++) {
      const dx = g.positions[i * 3] - camPc.x, dy = g.positions[i * 3 + 1] - camPc.y, dz = g.positions[i * 3 + 2] - camPc.z;
      const r = Math.sqrt(dx * dx + dy * dy + dz * dz) / g.radius[i];
      if (r < nearestRatio) nearestRatio = r;
    }
    const targetBoost = Math.min(1, Math.max(0, (nearestRatio - 4) / 8));
    this.galaxyBoost = force ? targetBoost : this.galaxyBoost + (targetBoost - this.galaxyBoost) * 0.35;

    // speed hint: galaxy scale while cruising; a nearby generated star only matters when we are
    // practically on top of it (< 1 pc) – otherwise every passing star would yank the speed around
    let hintPc = Infinity;
    const near = u.procStars.nearest(camPc);
    if (near && near.distPc < 1) hintPc = Math.min(hintPc, Math.max(near.distPc, 0.01));
    const nearReal = u.nearestStar(this.camera.position, 1);
    if (nearReal.distPc < 1) hintPc = Math.min(hintPc, Math.max(nearReal.distPc, 0.01));
    // deep-sky objects set the scale of their neighbourhood: cross them in ~10 s (Shift still gives
    // ×10), approach at the distance to their edge – otherwise the galaxy-scale cruise (hundreds of
    // pc/s) shoots through a nebula in a frame. The limit lifts continuously (→ ∞ at 10 radii) so
    // passing one at cruise speed does not yank the flight
    for (const l of u.landmarks) {
      const R = l.def.radiusPc;
      const d = l.positionPc.distanceTo(camPc);
      const t = 1 - d / (R * 10);
      if (t > 0) hintPc = Math.min(hintPc, Math.max(d - R, R * 0.2) / (t * t));
    }
    // galaxy scale: a fixed fraction of the radius inside the disc, growing with the distance to
    // the nearest galaxy's edge once outside it (`inside` reaches out to 3 radii for the clouds;
    // the speed must not stay at the disc's pace out there)
    // (capped: the cruise keeps doubling with the distance to the last galaxy, but 200 Mpc/s
    // already crosses the whole volume of individual galaxies in a second or two)
    const surface = g.nearestSurfaceDistance(camPc);
    hintPc = Math.min(hintPc, Math.max(surface, inside !== null ? g.radius[inside] * 0.08 : 1000), 200e6);
    const targetKm = hintPc * PARSEC_KM;
    // smooth in log space so the free-flight speed never jumps
    const cur = this.camera.speedHintKm;
    this.camera.speedHintKm = force || !Number.isFinite(cur) || !Number.isFinite(targetKm)
      ? targetKm
      : Math.exp(Math.log(cur) + (Math.log(targetKm) - Math.log(cur)) * 0.4);
  }

  /* ---------------- Discoveries ---------------- */
  /* ---------------- Discovered belt asteroids ---------------- */
  private asteroidStore: Record<string, Array<[number, number]>> | null = null;

  /** per system: [belt, particle] pairs of the rocks the visitor has turned into bodies (persisted) */
  private get asteroids(): Record<string, Array<[number, number]>> {
    if (!this.asteroidStore) {
      this.asteroidStore = {};
      try { this.asteroidStore = JSON.parse(localStorage.getItem('yeits.asteroids') ?? '{}') as Record<string, Array<[number, number]>>; } catch { /* ignore */ }
    }
    return this.asteroidStore;
  }

  private asteroidId(starId: string, p: BeltParticle): string { return `ast~${starId}~${p.belt}~${p.index}`; }

  /** BodyData for a belt particle: a small rock on exactly the particle's orbit */
  private asteroidData(sys: StarSystem, p: BeltParticle): BodyData {
    const id = this.asteroidId(sys.starId, p);
    const rng = new Rng(hashStr(id) >>> 0);
    const belt = sys.belts[p.belt];
    const center = this.belts.centers[p.belt] ?? sys.star;
    const outer = p.a / AU_KM > 15 * Math.sqrt(this.starLuminosity);
    // size: mostly sub-10 km rocks, the brightest particles are the bigger ones
    const radius = Math.exp(Math.log(0.3) + (Math.log(60) - Math.log(0.3)) * Math.pow(p.size, 2.2) * rng.range(0.7, 1)) * (outer ? 2.5 : 1);
    const density = outer ? 900 : rng.range(1400, 3200);
    const mass = (4 / 3) * Math.PI * Math.pow(radius * 1000, 3) * density;
    const period = (2 * Math.PI) / p.n / DAY_S;
    const sol = sys.catalogIndex === 0;
    const date = TimeSystem.jdToDate(this.time.jd);
    const letters = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';
    const code = `${letters[rng.int(0, letters.length - 1)]}${letters[rng.int(0, letters.length - 1)]}${rng.int(1, 999)}`;
    const name = sol ? `${date.getUTCFullYear()} ${code}` : `${_(sys.star.data.name)} ${code}`;
    const base = outer ? [0.3, 0.2, 0.15] : rng.chance(0.3) ? [0.3, 0.29, 0.27] : [0.14, 0.13, 0.12];
    const tint = (k: number) => rng.tint([base[0] * k, base[1] * k, base[2] * k]) as [number, number, number];
    const aAU = p.a / AU_KM;
    return {
      id, name, type: 'asteroid', parent: center.id,
      radius, mass, albedo: outer ? 0.08 : base[0] > 0.2 ? 0.25 : 0.05,
      rotationPeriod: rng.range(2.5, 40), tilt: rng.range(0, 180),
      orbit: {
        kind: 'simple', a: p.a, e: p.e, i: p.i / DEG, node: p.node / DEG, argPeri: p.argPeri / DEG, M0: p.M0 / DEG,
        epoch: J2000_JD, period, frame: sol ? 'ecliptic' : 'parentEquator',
      },
      appearance: { kind: 'terrestrial', seed: hashStr(id) & 0xffff, landLow: tint(0.7), landMid: tint(1), landHigh: tint(1.5), craters: 1.0, roughness: 2.4, variation: 0.5 },
      description: `${_('A small body you discovered in the {belt}.', { belt: _(belt?.name ?? 'Belt') })} ${_('About {d} km across; it circles its star every {p} years on an orbit with semi-major axis {a} AU and eccentricity {e}.', { d: fixed(radius * 2, radius < 5 ? 1 : 0), a: fixed(aAU, 2), e: fixed(p.e, 3), p: fixed(period / 365.25, 1) })} ${outer ? _('A dark, reddish surface of ice and tholins.') : _('A cratered, irregularly shaped rock.')}`,
      discovered: `${date.getUTCFullYear()}, ${_('you')}`,
      facts: { 'Class': outer ? _('Trans-Neptunian object') : belt?.trojan ? _('Trojan asteroid') : _('Asteroid'), 'Discovery': `${date.getUTCFullYear()}, ${_('you')}`, 'Source': _('Procedural (discovery)') },
    };
  }

  /** Turn a picked belt particle into a body of the current system (remembered for this system) */
  private discoverAsteroid(p: BeltParticle): CelestialBody | null {
    const sys = this.universe.current;
    const list = (this.asteroids[sys.starId] ??= []);
    const id = this.asteroidId(sys.starId, p);
    const existing = sys.get(id);
    if (existing) return existing;
    if (list.length >= 40) {
      this.ui.showToast(_('You can discover at most 40 asteroids in this system'), 3000);
      return null;
    }
    list.push([p.belt, p.index]);
    try { localStorage.setItem('yeits.asteroids', JSON.stringify(this.asteroids)); } catch { /* ignore */ }
    const b = this.spawnAsteroid(sys, p);
    this.noteDiscovery(id, b.data.name, false, b.data.facts?.['Class'] ?? 'Asteroid');
    return b;
  }

  private spawnAsteroid(sys: StarSystem, p: BeltParticle): CelestialBody {
    const b = sys.addBody(this.asteroidData(sys, p));
    sys.update(this.time.jd, this.time.t);
    this.belts.hide(p.belt, p.index);
    this.bodies.addBody(b, sys);
    this.points.setViews(this.bodies.views);
    return b;
  }

  /* ---------------- Real Solar System small bodies (JPL SBDB) ---------------- */
  smallBodies: SmallBodyCatalog | null = null;
  /** catalogue indices turned into bodies this session (re-created when the Solar System is rebuilt) */
  private readonly smallSpawned = new Set<number>();

  /** The real small bodies replace the generated belts of the Solar System */
  private useSmallBodies(sb: SmallBodyCatalog): void {
    this.smallBodies = sb;
    SOLAR_BELTS.splice(0, SOLAR_BELTS.length, ...sb.belts());
    // hand-made bodies with approximate J2000 elements take JPL's current osculating ones (those with a recent epoch are already better)
    for (let k = 0; k < sb.count; k++) {
      if (!(sb.flags[k] & 4)) continue;
      const body = SOLAR_SYSTEM.find((b) => b.id === sb.info(k).hand);
      if (body?.parent === 'sun' && body.orbit?.kind === 'simple' && body.orbit.epoch === J2000_JD) body.orbit = sb.bodyData(k).orbit;
    }
    const sys = this.universe.current;
    if (sys.catalogIndex === 0) {
      this.orbits.setSystem(sys);
      this.belts.setSystem(sys.belts, () => sys.star, () => IDENTITY);
      for (const k of this.smallSpawned) this.spawnSmallBody(k);
    }
  }

  /** Belt + particle of catalogue small body `k` in the current belts (null outside the Solar System) */
  private smallParticle(k: number): { belt: number; index: number } | null {
    for (let b = 0; b < this.belts.real.length; b++) {
      const first = this.belts.real[b];
      if (first === null || k < first) continue;
      const count = this.universe.current.belts[b]?.count ?? 0;
      if (k < first + count) return { belt: b, index: k - first };
    }
    return null;
  }

  /** Catalogue small body `k` as a body of the Solar System (the hand-made one when there is one) */
  private spawnSmallBody(k: number): CelestialBody | null {
    const sb = this.smallBodies, sys = this.universe.current;
    if (!sb || sys.catalogIndex !== 0) return null;
    const id = sb.bodyId(k);
    const existing = sys.get(id);
    if (existing) return existing;
    const b = sys.addBody(sb.bodyData(k));
    sys.update(this.time.jd, this.time.t);
    const p = this.smallParticle(k);
    if (p) this.belts.hide(p.belt, p.index);
    this.bodies.addBody(b, sys);
    this.points.setViews(this.bodies.views);
    this.smallSpawned.add(k);
    return b;
  }

  /** Fly to catalogue small body `k`, coming home to the Solar System first if needed */
  goToSmallBody(k: number): void {
    const u = this.universe;
    if (u.current.catalogIndex !== 0) {
      const delta = u.switchTo('c0', this.time.jd, this.time.t);
      this.camera.shiftFrame(delta, u.star);
    }
    const b = this.spawnSmallBody(k);
    if (b) { this.select(b); this.goTo(b); }
  }

  /** Re-create the asteroids discovered earlier in this system */
  private restoreAsteroids(sys: StarSystem): void {
    const list = this.asteroids[sys.starId];
    if (!list) return;
    for (const [belt, index] of list) {
      // the Solar System's belts are real bodies now: rocks found in the old generated belts are gone
      if (this.belts.real[belt] !== null && this.belts.real[belt] !== undefined) continue;
      const p = this.belts.particle(belt, index);
      if (!p) continue;
      if (sys.get(this.asteroidId(sys.starId, p))) { this.belts.hide(belt, index); continue; }
      this.spawnAsteroid(sys, p);
    }
  }

  private discovered: Set<string> | null = null;
  private lastDiscoveryToast = 0;

  /** Ids of generated landmarks the visitor has already come close to (persisted) */
  private get discoveries(): Set<string> {
    if (!this.discovered) {
      this.discovered = new Set();
      try { for (const id of JSON.parse(localStorage.getItem('yeits.discoveries') ?? '[]') as string[]) this.discovered.add(id); } catch { /* ignore */ }
    }
    return this.discovered;
  }

  /** A generated landmark within a few radii (about where the autopilot parks) counts as discovered: toast once, remember it */
  private checkDiscoveries(camPc: Vector3): void {
    const u = this.universe;
    const now = performance.now();
    for (let i = u.realLandmarkCount; i < u.landmarks.length; i++) {
      const l = u.landmarks[i];
      const reach = Math.max(l.def.radiusPc * 6, 0.6);
      if (l.positionPc.distanceToSquared(camPc) > reach * reach) continue;
      if (this.discoveries.has(l.def.id)) continue;
      // record stars and magnetars are the rare finds
      const rare = l.def.kind === 'star' || l.def.kind === 'pulsar';
      this.noteDiscovery(l.def.id, l.def.name, now - this.lastDiscoveryToast < 4000, DISCOVERY_KIND[l.def.kind] ?? LANDMARK_KIND_LABEL[l.def.kind], rare);
    }
    // the nearest generated object not visited yet: the "next" hint of the HUD and the toasts
    if (((this.nextTick = (this.nextTick + 1) & 7)) === 0) {
      let best: Landmark | null = null, bestD = Infinity;
      for (let i = u.realLandmarkCount; i < u.landmarks.length; i++) {
        const l = u.landmarks[i];
        if (this.discoveries.has(l.def.id)) continue;
        const d = l.positionPc.distanceToSquared(camPc);
        if (d < bestD) { bestD = d; best = l; }
      }
      this.nextTarget = best ? { name: best.def.name, distKm: Math.sqrt(bestD) * PARSEC_KM } : null;
    }
  }

  private nextTarget: { name: string; distKm: number } | null = null;
  private nextTick = 0;
  private discoveryMetaStore: Record<string, { name: string; kind: string; t: number }> | null = null;

  private get discoveryMeta(): Record<string, { name: string; kind: string; t: number }> {
    if (!this.discoveryMetaStore) {
      this.discoveryMetaStore = {};
      try { this.discoveryMetaStore = JSON.parse(localStorage.getItem('yeits.discoveryMeta') ?? '{}') as Record<string, { name: string; kind: string; t: number }>; } catch { /* ignore */ }
    }
    return this.discoveryMetaStore;
  }

  /**
   * Entering a generated system with something rare in it counts as a discovery: a black hole or
   * neutron star companion, a Wolf-Rayet star, a quadruple (or richer) hierarchy.
   */
  private noteSystemDiscoveries(sys: StarSystem): void {
    if (sys.catalogIndex === 0 || this.universe.extraSystem(sys.starId)) return;
    const comps = sys.bodies.filter((b) => b !== sys.star && b.data.orbit && (b.data.type === 'star' || b.data.type === 'pulsar' || b.data.type === 'blackhole'));
    if (!comps.length) return;
    const procedural = comps.every((b) => (b.data.facts?.['Source'] ?? '').startsWith('Procedural'));
    if (!procedural) return;
    for (const b of comps) {
      const cls = b.data.facts?.['Class'];
      const kind = b.data.type === 'blackhole' ? 'Black-hole companion' : b.data.type === 'pulsar' ? 'Neutron-star companion' : cls === 'Wolf-Rayet stars' ? 'Wolf-Rayet stars' : null;
      if (kind) this.noteDiscovery(`${sys.starId}:${b.id}`, b.name, false, kind, true);
    }
    if (comps.length >= 3) this.noteDiscovery(`${sys.starId}:multi`, sys.star.name.replace(/ A$/, ''), false, comps.length === 3 ? 'Quadruple system' : 'Multiple system', false);
  }

  /** Remember a discovery and announce it */
  private noteDiscovery(id: string, name: string, quiet: boolean, kind = 'Object', rare = false): void {
    const set = this.discoveries;
    if (set.has(id)) return;
    set.add(id);
    const meta = this.discoveryMeta;
    meta[id] = { name, kind, t: Date.now() };
    for (const k of Object.keys(meta)) if (!set.has(k)) delete meta[k];
    try {
      localStorage.setItem('yeits.discoveries', JSON.stringify(Array.from(set).slice(-600)));
      localStorage.setItem('yeits.discoveryMeta', JSON.stringify(meta));
    } catch { /* ignore */ }
    if (quiet) return;
    this.lastDiscoveryToast = performance.now();
    let msg = rare ? _('Rare discovery: {name} · your discovery no. {n}', { name, n: set.size }) : _('New discovery: {name} · your discovery #{n}', { name, n: set.size });
    const next = this.nextTarget;
    if (next && next.name !== name) msg += ` · ${_('next: {name} ({dist})', { name: next.name, dist: fmtScaleDistance(next.distKm) })}`;
    this.ui.showToast(msg, rare ? 7000 : 5500);
  }

  discoveryLog(): DiscoveryEntry[] {
    const meta = this.discoveryMeta;
    const out: DiscoveryEntry[] = [];
    for (const id of this.discoveries) {
      const m = meta[id];
      if (m) out.push({ id, name: m.name, kind: m.kind, t: m.t });
    }
    return out.sort((a, b) => b.t - a.t);
  }

  nextDiscovery(): { name: string; distKm: number } | null { return this.nextTarget; }

  goToDiscovery(id: string): void {
    if (id.startsWith('ast~')) {
      const [, starId, belt, index] = id.split('~');
      const sys = this.universe.current;
      if (sys.starId === starId) {
        const real = this.belts.real[+belt] !== null && this.belts.real[+belt] !== undefined;
        const b = sys.get(id) ?? (() => { const p = real ? null : this.belts.particle(+belt, +index); return p ? this.spawnAsteroid(sys, p) : undefined; })();
        if (b) { this.select(b); this.goTo(b); }
      } else this.goToSystemBody(starId, id);
      return;
    }
    if (/^f\d+:\d+$/.test(id)) {
      const [t, i] = id.slice(1).split(':');
      if (this.farUniverse.tiers[+t] && +i < this.farUniverse.tiers[+t].count) this.goToFar({ tier: +t, index: +i, member: -1 });
      return;
    }
    const l = this.universe.landmark(id);
    if (l) this.goToLandmark(this.universe.landmarks.indexOf(l));
  }

  /* ---------------- Dynamic resolution ---------------- */
  /** multiplier the frame-rate governor applies under the user's render scale (1 = none) */
  private autoScale = 1;
  private fpsAcc = 0;
  /** consecutive one-second windows comfortably above the target (recovery needs several) */
  private fastWindows = 0;
  private autoToastShown = false;

  /** Pixels actually rendered: the window at the device pixel ratio × user scale × automatic drop */
  renderSize(): [number, number] {
    const eng = this.engine;
    return [Math.round(eng.width * eng.pixelRatio), Math.round(eng.height * eng.pixelRatio)];
  }

  /**
   * Frame-rate governor: when the machine cannot keep up, the render resolution steps down
   * (to 40 % of the chosen scale at most) and climbs back once the frame rate has been
   * comfortable for a while. Measured over one-second windows; the first seconds after load
   * and tab switches (huge gaps) are ignored.
   */
  private adaptResolution(now: number, rawDt: number, paced: boolean): void {
    const s = this.settings;
    if (!s.autoResolution) {
      if (this.autoScale !== 1) { this.autoScale = 1; this.applyRenderScale(); }
      return;
    }
    // a paced frame rate (framePacing.ts) is no measure of the device
    if (now < 6000 || rawDt > 0.5 || document.hidden || paced) { this.fpsAcc = 0; this.frameTimes.length = 0; return; }
    this.fpsAcc += rawDt;
    this.frameTimes.push(rawDt);
    if (this.fpsAcc < 1) return;
    // the median frame: one-off hitches (content generation, shader uploads while racing between
    // stars) are CPU stalls that a lower resolution would not cure, and must not cost quality
    const ts = this.frameTimes.sort((a, b) => a - b);
    const fps = 1 / Math.max(ts[ts.length >> 1], 1e-4);
    this.fpsAcc = 0;
    this.frameTimes.length = 0;
    const slow = fps < 27 && this.autoScale > 0.4;
    this.slowWindows = slow ? this.slowWindows + 1 : 0;
    if (slow && (this.slowWindows >= 2 || fps < 15)) {
      this.autoScale = Math.max(0.4, +(this.autoScale - 0.15).toFixed(2));
      this.slowWindows = 0;
      this.fastWindows = 0;
      this.applyRenderScale();
      if (!this.autoToastShown) {
        this.autoToastShown = true;
        this.ui.showToast(_('Render resolution lowered for smoothness · Settings'), 3200);
      }
    } else if (this.autoScale < 1) {
      // climb back once the next step up (pixel cost ∝ scale²) would still run comfortably
      const next = Math.min(1, this.autoScale + 0.15);
      const predicted = fps * (this.autoScale / next) ** 2;
      if (predicted > 33 && ++this.fastWindows >= 3) {
        this.autoScale = +next.toFixed(2);
        this.fastWindows = 0;
        this.applyRenderScale();
      } else if (predicted <= 33) this.fastWindows = 0;
    }
  }
  private readonly frameTimes: number[] = [];
  private slowWindows = 0;

  /** first load on a phone or tablet: measuring whether the highest level runs smoothly */
  private gfxProbe = graphicsProbePending();
  private probeAcc = 0;

  /**
   * Over four seconds after the load settles, a device whose median frame rate stays low is moved
   * to the lowest level once (and remembered); the resolution governor takes over afterwards.
   */
  private probeGraphics(now: number, rawDt: number, paced: boolean): void {
    if (now < 6000 || rawDt > 0.5 || document.hidden || paced) return;
    this.probeAcc += rawDt;
    this.frameTimes.push(rawDt);
    if (this.probeAcc < 4) return;
    const ts = this.frameTimes.sort((a, b) => a - b);
    const fps = 1 / Math.max(ts[ts.length >> 1], 1e-4);
    this.frameTimes.length = 0;
    this.gfxProbe = false;
    if (this.persistSettings) finishGraphicsProbe();
    if (fps >= 22) return;
    Object.assign(this.settings, GRAPHICS_PRESETS.low);
    this.applySettings();
    this.ui.showToast(_('Your device was struggling, so graphics were set to Low · Settings'), 4000);
  }

  private applyRenderScale(): void {
    this.engine.setRenderScale(this.settings.renderScale * this.autoScale);
    this.ui.syncSettings();
  }

  /* ---------------- Frame pacing (framePacing.ts) ---------------- */
  private readonly pacer = new FramePacer();
  /** seconds the view has been still (viewStill), reset by any input */
  private stillFor = 0;
  private readonly stillQuat = new Quaternion();
  /** the bodies viewStill watches this frame and watched the last, and the camera's position in each one's rotating frame */
  private readonly stillWatch: Array<CelestialBody | null> = [null, null, null, null, null];
  private readonly stillBodies: Array<CelestialBody | null> = [null, null, null, null, null];
  private readonly stillRel = this.stillWatch.map(() => new Vector3());
  private readonly stillPrev = new Vector3();
  private readonly stillQ = new Quaternion();

  /**
   * Whether nothing on screen moves faster than a still view's pace can show (STILL_PX_PER_S): no
   * flight, automatic camera move or time-lapse, the view not turning, and none of the bodies it
   * watches (the system's star, the nearest body and what it orbits, the target, the selection)
   * sliding across it. A body's motion is the camera's, in the body's rotating frame, over the
   * distance to its surface: how fast its nearest surface crosses the view, whether the body moves,
   * spins (a pulsar's beams) or the camera drifts.
   */
  private viewStill(dt: number, pxPerRad: number): boolean {
    const cam = this.camera;
    let still = !cam.autopilot && cam.autoOrbit === 0 && cam.autoDolly === 0 && cam.speed === 0 && Math.abs(this.time.effectiveRate) <= 1;
    // the angle anything on screen may move this frame
    const limit = (STILL_PX_PER_S / pxPerRad) * dt;
    const turn = 2 * Math.acos(Math.min(1, Math.abs(cam.quaternion.dot(this.stillQuat))));
    this.stillQuat.copy(cam.quaternion);
    if (turn > limit) still = false;
    const watch = this.stillWatch;
    watch[0] = this.universe.star; watch[1] = cam.nearest; watch[2] = cam.nearest?.parent ?? null; watch[3] = cam.target; watch[4] = this.selected;
    for (let k = 0; k < watch.length; k++) {
      const b = watch[k], rel = this.stillRel[k];
      const same = b !== null && b === this.stillBodies[k];
      this.stillBodies[k] = b;
      if (!b) continue;
      const prev = this.stillPrev.copy(rel);
      rel.copy(cam.position).sub(b.position).applyQuaternion(this.stillQ.copy(b.rotation).invert());
      if (!same) { still = false; continue; }
      const surface = Math.max(rel.length() - b.radius, b.radius * 1e-3, 1e-6);
      if (prev.distanceTo(rel) / surface > limit) still = false;
    }
    return still;
  }

  /* ---------------- Frame ---------------- */
  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // fewer frames while nothing on screen needs them: a phone menu over the dimmed scene, a still
    // view on a phone (framePacing.ts). A frame left out is left out whole: dt spans the gap.
    const pace = paceFps({ warmingUp: this.warmingUp, dimmed: this.ui.sceneDimmed, stillFor: this.engine.mobile ? this.stillFor : 0 });
    if (!this.pacer.due(now, pace) && !this.wantScreenshot && !this.captures.length) return;
    const rawDt = (now - this.last) / 1000;
    const dt = Math.min(0.1, Math.max(0.0001, rawDt));
    this.last = now;
    if (this.gfxProbe) this.probeGraphics(now, rawDt, pace > 0);
    else this.adaptResolution(now, rawDt, pace > 0);

    // Simulation
    this.time.advance(dt);
    this.missions.update(this.time.jd, this.time.t);
    this.universe.update(this.time.jd, this.time.t);

    // Camera
    const eng = this.engine;
    const fovRad = eng.camera.fov * DEG;
    this.camera.update(dt, this.input, eng.width, eng.height, fovRad);
    // on foot the wheel zooms the view like binoculars
    {
      const zoom = this.camera.surface?.zoom ?? 1;
      const wantFov = (this.tourOverrides.fov ?? this.settings.fov) / zoom;
      if (Math.abs(eng.camera.fov - wantFov) > 1e-4) eng.setFov(wantFov);
    }
    // backdrop bookkeeping: start circling once the return flight has arrived; any other flight
    // (or re-targeting) stops the auto-orbit, which ends the backdrop
    if (this.backdropPending && !this.camera.autopilot) {
      this.backdropPending = false;
      this.camera.autoOrbit = BACKDROP_ORBIT;
      this.backdrop = true;
    }
    if (this.backdrop && this.camera.autoOrbit === 0) this.backdrop = false;
    this.checkFrameSwitch(dt);
    eng.camera.quaternion.copy(this.camera.quaternion);
    eng.camera.position.set(0, 0, 0);
    eng.camera.updateMatrixWorld();

    const camPos = this.camPosTmp.copy(this.camera.position);
    const star = this.universe.star;
    const pxPerRad = eng.height / 2 / Math.tan(fovRad / 2);
    const s = this.settings;
    this.stillFor = this.viewStill(dt, pxPerRad) ? this.stillFor + dt : 0;
    this.universe.toParsecs(camPos, this.camPc);
    // the observable universe is the edge of the world: nothing to see beyond it, and the
    // altitude-scaled speed would otherwise keep doubling for ever out there
    {
      const r = this.camPc.length();
      if (r > UNIVERSE_RADIUS_PC) {
        this.camera.pushBack(this.camPosTmp.copy(this.camPc).multiplyScalar(-((r - UNIVERSE_RADIUS_PC * 0.999) / r) * PARSEC_KM));
        camPos.copy(this.camera.position);
        this.universe.toParsecs(camPos, this.camPc);
        this.ui.showToast(_('Edge of the observable universe'), 2000);
      }
    }

    // Galaxy-scale bookkeeping
    this.galaxyCheckAcc += dt;
    if (this.galaxyCheckAcc >= 0.12) {
      this.galaxyCheckAcc = 0;
      this.updateGalaxyScale(false);
    }

    // Renderables
    const ov = this.tourOverrides;
    this.updateFill(dt);
    this.euvMix = this.euv ? Math.min(1, this.euvMix + dt / 0.6) : Math.max(0, this.euvMix - dt / 0.6);
    this.applyBodyFilter();
    this.bodies.ahead = [this.camera.autopilot?.target, this.selected, ...this.tourAhead];
    this.bodies.update(camPos, this.camera.quaternion, eng.camera, eng.height, fovRad, star.position, star.radius, this.sunColor, this.time.t / 3600, {
      atmospheres: s.atmospheres, clouds: ov.clouds ?? s.clouds, rings: s.rings, ringParticles: s.ringParticles, shadows: s.shadows, imagery: s.imagery,
      fill: this.fillOut.size ? this.fillOut : null,
      ghost: null,
      euv: this.euvMix * this.euvMix * (3 - 2 * this.euvMix),
    }, this.multiple ? (b) => b.hostStar : undefined);
    this.updateLensing(fovRad, dt);
    this.updateLensFlare(camPos, dt);
    // ground left behind: drop the generated patch once we are well away from it
    const stood = this.landedOn;
    for (const v of this.bodies.views) if (v.landing && v.body !== stood && v.landing.fade <= 0 && v.distance - v.body.radius > v.landing.ground.half * 3) v.releaseLanding();
    // daytime sky: the stars go out
    const daylight = this.skyDaylight(camPos);
    this.daylight = daylight;
    this.points.setDaylight(daylight);
    this.starPoints.setDaylight(daylight);
    this.procPoints.setDaylight(daylight);
    // on a world inside a nebula its glow is the sky's backdrop, not the cloud's particles
    const veil = this.nebulaBackdrop.update(this.nebulaAround(), this.camPc, daylight);
    this.nebulaClouds.setDaylight(Math.max(daylight, veil));
    this.procClouds.setDaylight(Math.max(daylight, veil));
    this.clusterPoints.setDaylight(daylight);
    this.landmarkSprites.setDaylight(daylight);
    for (const c of this.clouds.values()) c.setDaylight(daylight);
    this.volumes.setDaylight(daylight);
    STAR_SHARED_UNIFORMS.uStarScale.value = Math.min(10, Math.max(1, s.objectSize));
    this.points.setPixelRatio(eng.pixelRatio);
    this.points.update(star.position, camPos, this.starLuminosity);
    this.starPoints.setPixelRatio(eng.pixelRatio);
    const cam = this.camera;
    const pivot = cam.mode === 'orbit' && !cam.autopilot ? cam.pivotPoint(this.pivotKm) : null;
    const pivotPc = pivot ? this.universe.toParsecs(pivot, this.pivotPc) : null;
    this.starTrail.update(this.camPc, dt, s.starTrails, eng.width * eng.pixelRatio, eng.height * eng.pixelRatio, this.maxPointPx * eng.pixelRatio, pivotPc);
    this.starPoints.update(this.camPc, this.universe.current.catalogIndex);
    this.procPoints.update(this.camPc, eng.pixelRatio, this.universe.current.starId, dt);
    for (const c of this.clouds.values()) c.update(this.camPc, pxPerRad, eng.pixelRatio, s.milkyWay, fovRad / DEG);
    // a sprite gives way up close only where a cloud stands in for it
    this.galaxySprites.setClouded([...this.clouds.keys()]);
    this.galaxySprites.update(this.camPc, pxPerRad, eng.pixelRatio, this.galaxyBoost, this.universe.currentGalaxy ?? -1);
    this.landmarkSprites.update(this.camPc, pxPerRad, this.universe.current.starId, (gi) => this.galaxySprites.apparent(gi).ratio);
    this.nebulaClouds.update(this.camPc, pxPerRad, eng.pixelRatio, this.landmarkSprites.k, this.landmarkSprites.mesh.visible);
    const ls = this.landmarkSprites;
    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    // half the view's diagonal plus a margin: a nebula is built before a turn brings it on screen
    const viewAngle = Math.atan(Math.hypot(1, eng.camera.aspect) * Math.tan(fovRad / 2)) + 0.45;
    const clouds = this.procClouds.update(this.camPc, pxPerRad, eng.pixelRatio, ls.mesh.visible, ls, this.camForward, viewAngle);
    const members = this.clusterPoints.update(this.camPc, pxPerRad, eng.pixelRatio, this.universe.current.starId, ls.mesh.visible, ls.distPc, ls.radiusPx);
    ls.setCloudFlags(members.size ? [...clouds, ...members] : clouds);
    // bottom-left credit: streamed planetary imagery first, otherwise a resolved landmark photograph
    if (this.bodies.imageryCredit) this.ui.setImageryCredit(this.bodies.imageryCredit);
    else if (this.bodies.skinCredit) this.ui.setImageryCredit(_('Surface map: {source}', { source: this.bodies.skinCredit }), true);
    else {
      this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const photo = this.landmarkSprites.photoCredit(this.camForward) ?? (this.nebulaBackdrop.visible ? NEBULA_BACKDROP_CREDIT : null);
      this.ui.setImageryCredit(photo ? _('Photograph: {source}', { source: photo }) : null, true);
    }
    // LOD hand-over between the detailed local volume and the aggregated far-universe tiers
    const dSunPc = this.camPc.length();
    this.galaxySprites.setFade(localFade(dSunPc) * (1 - daylight));
    this.updateFarClusters(dt);
    const fc = this.farCluster;
    this.farSprites.forEach((sp, k) => {
      sp.setFade(this.farUniverse.tiers[k].fade(dSunPc));
      // the knot we have resolved is drawn as its member galaxies instead
      sp.update(this.camPc, pxPerRad, eng.pixelRatio, this.galaxyBoost, fc && fc.tierIndex === k ? fc.index : -1);
    });
    if (fc && this.farClusterSprites) {
      const ratio = fc.ratio(this.camPc);
      this.farClusterSprites.setFade(Math.min(1, Math.max(0, (RESOLVE_RATIO - ratio) / (RESOLVE_RATIO * 0.4))) * (1 - daylight));
      this.farClusterSprites.setVisible(s.galaxies && s.procedural);
      this.farClusterSprites.setClouded([...this.clouds.keys()].map((slot) => this.guestMember.get(slot) ?? -1));
      this.farClusterSprites.update(this.camPc, pxPerRad, eng.pixelRatio, this.galaxyBoost, -1);
    }
    // on the ground the sky is the sky: no orbit lines across it (the switch comes back on take-off)
    // Tab (UI hidden) is the clean screenshot: orbit lines, trajectories and grids go with the panels
    const orbitsOn = (ov.orbits ?? (s.orbits || this.backdrop || this.backdropPending)) && !stood && this.uiVisible;
    const moonLines = ov.moonOrbits === true && !stood && this.uiVisible;
    this.orbits.update(camPos, orbitsOn, ov.moonOrbits ?? s.moonOrbits, pxPerRad, (id) => this.bodies.byId.get(id)?.apparentRadiusPx ?? 0, this.selected?.id ?? null, moonLines);
    this.trajectories.update(camPos, this.time.jd, this.missions.lookup, s.orbits && !stood && this.uiVisible, eng.width * eng.pixelRatio, eng.height * eng.pixelRatio);
    // Horizons trails only for the spacecraft the visitor has selected: on the everyday sky the
    // stacked capture orbits read as clutter
    const selOrbit = this.selected?.data.orbit;
    const selTable = selOrbit?.kind === 'ephemeris' ? selOrbit.table : null;
    this.ephemLines.update(camPos, this.time.jd, this.universe.current.get, (table) => orbitsOn && table === selTable);
    this.belts.update(this.time.t, camPos, eng.pixelRatio, s.belts, stood ? 1 : daylight);
    this.cometTails.update(this.bodies.views.map((v) => v.body), this.time.jd, camPos, pxPerRad, eng.pixelRatio, Math.min(eng.width, eng.height), s.minorBodies, daylight);

    // Render
    this.shadersPending = this.warmingUp && !this.shadersReady();
    if (!this.shadersPending) {
      this.volumes.render(eng.renderer, eng.camera);
      eng.autoExposure.dt = dt;
      eng.render();
    }

    if (this.wantScreenshot) {
      this.wantScreenshot = false;
      this.saveScreenshot();
    }
    if (this.captures.length && !this.shadersPending) this.grabFrame(this.captures.splice(0));

    // Overlay & UI
    let starSel: StarSelectionScreen | null = null;
    if (this.selectedStar !== null) {
      this.starSel.name = this.universe.starName(this.selectedStar);
      this.starSel.distKm = this.universe.starRelative(this.selectedStar, camPos, this.starSel.dir).length();
      this.starSel.dir.normalize();
      this.starSel.kind = 'star';
      this.starSel.radiusPx = 0;
      starSel = this.starSel;
    } else if (this.selectedGalaxy !== null) {
      const i = this.selectedGalaxy;
      this.starSel.name = this.universe.galaxies.name(i);
      this.galaxySprites.direction(i, this.starSel.dir);
      this.starSel.distKm = this.galaxySprites.apparent(i).distPc * PARSEC_KM;
      this.starSel.kind = 'galaxy';
      this.starSel.radiusPx = Math.min(this.galaxySprites.apparent(i).angRad * pxPerRad, eng.height);
      starSel = this.starSel;
    } else if (this.selectedLandmark !== null) {
      const i = this.selectedLandmark;
      this.starSel.name = this.universe.landmarks[i].def.name;
      this.landmarkSprites.direction(i, this.starSel.dir);
      this.starSel.distKm = this.landmarkSprites.distancePc(i) * PARSEC_KM;
      this.starSel.kind = 'landmark';
      this.starSel.radiusPx = Math.min(this.landmarkSprites.angularRadius(i) * pxPerRad, eng.height);
      starSel = this.starSel;
    } else if (this.selectedFar !== null) {
      const ref = this.selectedFar;
      this.starSel.name = this.farName(ref);
      this.farRelative(ref, camPos, this.starSel.dir);
      this.starSel.distKm = this.starSel.dir.length();
      this.starSel.dir.normalize();
      this.starSel.kind = 'galaxy';
      this.starSel.radiusPx = Math.min((this.farRadiusPc(ref) * PARSEC_KM / Math.max(this.starSel.distKm, 1)) * pxPerRad, eng.height);
      starSel = this.starSel;
    }
    let namedStars = s.proceduralNames && this.procPoints.namedStars.length
      ? this.starPoints.namedStars.concat(this.procPoints.namedStars)
      : this.starPoints.namedStars;
    if (daylight > 0.02) { const lim = 8.5 - 13 * daylight; namedStars = namedStars.filter((n) => n.mag < lim); }
    const dim = daylight > 0.5;
    const stoodView = stood ? this.bodies.view(stood.id) : null;
    const groundUp = stood && this.camera.surface ? {
      body: stood, up: this.standUp.set(0, 1, 0).applyQuaternion(this.tmpQ.copy(stood.rotation).multiply(this.camera.surface.siteQuat)),
      hides: stoodView ? (dir: Vector3) => stoodView.skyMargin(dir) < 0 : undefined,
    } : null;
    const focusKm = this.camera.focusDistance();
    this.overlay.focusKm = focusKm ?? 0;
    this.overlay.draw(this.bodies.views, eng.camera, this.selected, namedStars, starSel, this.uiVisible, s.galaxies && !dim ? this.galaxySprites.named : [], this.blackHoleMarkers(camPos), dim ? [] : this.landmarkSprites.named, null, this.overlay.scope && !this.overlay.scope.has('sun') ? null : this.sunMarker(camPos), groundUp);
    const selDist = this.selected ? this.bodies.byId.get(this.selected.id)?.distance ?? 0 : 0;
    this.ui.update(now, dt, selDist);
    this.ui.updateScale(focusKm === null ? null : viewSpanKm(focusKm, eng.camera.fov, eng.camera.aspect), eng.width);
  };

  /**
   * The "dwarf planets / asteroids & comets / spacecraft" switches: a body goes with its
   * category, a barycentre with its members, moons and landers with their primary. The current
   * selection and the camera's target always stay.
   */
  private applyBodyFilter(): void {
    const s = this.settings;
    const bodies = this.universe.current.bodies;
    const noDwarfs = !s.dwarfs;
    const noMinor = !s.minorBodies;
    const noCraft = !s.spacecraft;
    if (!noDwarfs && !noMinor && !noCraft) {
      for (const b of bodies) b.filtered = false;
      return;
    }
    const off = (b: CelestialBody): boolean => {
      const t = b.data.type;
      // Pluto–Charon: the pair's barycentre (and so Charon) goes with its primary
      if (t === 'barycenter') return b.children.some((c) => c.data.type !== 'moon' && off(c));
      return (t === 'dwarf' && noDwarfs) || ((t === 'asteroid' || t === 'comet') && noMinor) || (t === 'spacecraft' && noCraft);
    };
    const keep = this.selected ?? null, target = this.camera.target;
    // parents come before children in the system's list, so the inherited flag is already final
    for (const b of bodies) {
      const f = (b.parent?.filtered ?? false) || off(b);
      b.filtered = f && b !== keep && b !== target;
    }
  }

  /** Hand the most prominent black hole in the current system to the lensing pass. */
  /** Glare of the brightest star in front of the camera, dimmed by whatever body covers it */
  private updateLensFlare(camPos: Vector3, dt: number): void {
    const eng = this.engine;
    const shafts = this.settings.lightShafts && !eng.blackHole.enabled ? this.shaftMedium(camPos) : 0;
    eng.godRays.strength = 0;
    if (!this.settings.lensFlare && shafts <= 0) {
      this.lensFlare.update(null, 0, 0, this.sunColor, eng.width / eng.height, dt);
      this.lensFlare.updateGlow(null, 0, 1, this.sunColor, eng.width / eng.height, dt);
      return;
    }
    if (!this.settings.lensFlare || eng.blackHole.enabled) this.lensFlare.update(null, 0, 0, this.sunColor, eng.width / eng.height, dt);
    let best: { ndc: Vector2; radius: number; intensity: number; color: Vector3; raw: number; depth: number; glow: number } | null = null;
    // standing on generated ground: its hills hide the stars behind them
    const stood = this.landedOn;
    const ground = stood ? this.bodies.view(stood.id) : null;
    const airless = !stood?.data.atmosphere || stood.data.atmosphere.density < 0.05;
    for (const v of this.bodies.views) {
      const star = v.body;
      if (star.data.type !== 'star' || star.hidden || star.filtered) continue;
      _dir.copy(star.position).sub(camPos);
      const d = _dir.length();
      if (d <= star.radius * 1.02) continue;
      _up.copy(_dir).project(eng.camera);
      if (_up.z > 1 || !Number.isFinite(_up.x)) continue;        // behind the camera
      if (Math.abs(_up.x) > 1.6 || Math.abs(_up.y) > 1.6) continue;
      // irradiance relative to the Sun at 1 AU, compressed: the flare is a glare, not a photometer
      const E = this.hostLuminosity(star) / Math.pow(d / AU_KM, 2);
      let vis = 1;
      const sunAng = star.radius / d;
      // standing on generated ground the relief takes over from the sphere under our feet: its
      // horizon (hills, and the curve of the world beyond them); just behind it, on an airless
      // world, the star's corona glows over the skyline, fading as it sinks a few degrees further
      const margin = ground ? ground.skyMargin(_v3.copy(_dir).divideScalar(d)) : Infinity;
      const relief = Number.isFinite(margin);
      for (const o of this.bodies.views) {
        const b = o.body;
        if (b === star || b.hidden || b.filtered || b.data.type === 'star' || b.data.type === 'barycenter' || b.data.type === 'spacecraft') continue;
        if (relief && b === stood) continue;
        _v3.copy(b.position).sub(camPos);
        const db = _v3.length();
        if (db >= d || b.radius / db < 2e-4) continue;
        const sep = _v3.angleTo(_dir);
        // true angular radius: from the ground a world fills the whole lower hemisphere, not 57°
        const angR = Math.asin(Math.min(1, b.radius / db));
        vis *= smooth01((sep - (angR - sunAng)) / (2 * sunAng + 1e-9));
        if (vis < 0.002) break;
      }
      let glow = 0;
      if (relief) {
        const clear = smooth01(margin / (2 * sunAng + 1e-9) + 0.5);
        if (airless) glow = vis * (1 - clear) * Math.exp(-Math.max(0, -margin) / 0.08);
        vis *= clear;
      }
      const raw = Math.min(1.1, Math.pow(Math.max(E, 1e-6), 0.3));
      const intensity = raw * vis;
      if (!best || intensity + glow > best.intensity + best.glow) {
        // the star's depth as the logarithmic depth buffer encodes it (the shaft mask compares against it)
        // (taken at the near edge of the disc, so the disc itself always passes the test)
        const w = -_v3.copy(_dir).applyMatrix4(eng.camera.matrixWorldInverse).z - star.radius * 2;
        const depth = Math.log2(1 + Math.max(w, 0)) / Math.log2(CAMERA_FAR_KM + 1);
        best = { ndc: this.flareNdc.set(_up.x, _up.y), radius: (star.radius / d) / Math.tan((eng.camera.fov * DEG) / 2) / (eng.width / eng.height), intensity, color: this.lightColorOf(star), raw, depth, glow: raw * glow };
      }
    }
    if (this.settings.lensFlare && !eng.blackHole.enabled) {
      this.lensFlare.update(best ? best.ndc : null, best ? best.radius : 0, best ? best.intensity : 0, best ? best.color : this.sunColor, eng.width / eng.height, dt);
    }
    this.lensFlare.updateGlow(best && best.glow > 0.002 ? best.ndc : null, best?.glow ?? 0, 1 / Math.tan((eng.camera.fov * DEG) / 2), best ? best.color : this.sunColor, eng.width / eng.height, dt);
    // light shafts: the screen-space occlusion (ground, horizon, clouds) is the pass's own; here only
    // the medium and the star's brightness — and none once the disc is fully behind a body
    if (best && shafts > 0 && best.intensity > 0.002) {
      eng.godRays.cloudMaterials = this.cloudMaterials();
      eng.godRays.target(best.ndc, best.radius, best.depth, best.color, 0.8 * shafts * Math.min(1, best.raw), eng.width / eng.height);
    }
  }

  /**
   * How much air there is around the camera for light shafts to scatter in (0 … 1): the
   * atmosphere's density, fading out with altitude over its scale height.
   */
  private shaftMedium(camPos: Vector3): number {
    const b = this.camera.nearest;
    const atm = b?.data.atmosphere;
    if (!b || !atm || atm.density <= 0) return 0;
    const alt = Math.max(0, camPos.distanceTo(b.position) - b.radius);
    const thin = Math.exp(-alt / Math.max(b.radius * atm.height * 0.35, 1));
    // a permanent overcast (Venus, Titan) hides the disc: no shafts
    const clear = 1 - smooth01((atm.density - 1.0) / 0.5);
    return Math.min(1, atm.density * 2.5) * thin * clear;
  }

  private readonly cloudMats: ShaderMaterial[] = [];
  private cloudMaterials(): ShaderMaterial[] {
    this.cloudMats.length = 0;
    for (const v of this.bodies.views) if (v.cloudsMat && v.clouds?.visible) this.cloudMats.push(v.cloudsMat);
    return this.cloudMats;
  }

  private readonly flareColors = new Map<string, Vector3>();
  private lightColorOf(star: CelestialBody): Vector3 {
    if (star === this.universe.star) return this.sunColor;
    let c = this.flareColors.get(star.id);
    if (!c) {
      const a = star.data.appearance;
      const [r, g, b] = starLightColor(a.kind === 'star' ? a.temperature : 5772);
      c = new Vector3(r, g, b);
      this.flareColors.set(star.id, c);
    }
    return c;
  }

  private updateLensing(fovRad: number, dt: number): void {
    const eng = this.engine;
    let best: BodyView | null = null;
    let bestScore = 0;
    for (const v of this.bodies.views) {
      if (v.body.data.type !== 'blackhole') continue;
      // Einstein angle ∝ sqrt(r_s / D)
      const score = Math.sqrt(v.body.radius / Math.max(v.distance, 1e-3));
      if (score > bestScore) { bestScore = score; best = v; }
    }
    if (!best) { eng.blackHole.enabled = false; return; }
    eng.blackHole.target(best.body, best.relPos, this.camera.quaternion, fovRad, eng.camera.aspect, eng.height, dt, this.time.effectiveRate);
  }

  /**
   * The Sun with its distance, from just outside the planets (~0.001 pc) all the way out: the one
   * reference that tells you how far from home you are when nothing else gives a sense of scale.
   */
  private sunMarker(camPos: Vector3): SunMarkerScreen | null {
    if (!this.settings.sunMarker) return null;
    const dPc = this.camPc.length();
    if (dPc < SUN_MARKER_PC) return null;
    const m = this.sunScreen;
    this.universe.starRelative('c0', camPos, m.dir).normalize();
    m.label = `${_('Sun')} · ${fmtScaleDistance(dPc * PARSEC_KM)}`;
    m.selected = this.selectedStar === 'c0' || this.selected?.id === 'sun';
    return m;
  }

  /** Turn the camera towards the Sun (sun marker / compass click). */
  private faceSun(dbl: boolean): void {
    const u = this.universe;
    if (u.current.catalogIndex === 0) {
      const sun = u.get('sun');
      if (sun) { this.center(sun); if (dbl) this.goTo(sun); }
    } else {
      this.centerStar('c0');
      if (dbl) this.goToStar('c0');
    }
  }

  /** Sky markers for black holes that live in other systems (the current one is a body). */
  private blackHoleMarkers(camPos: Vector3): NamedStarScreen[] {
    const u = this.universe;
    const out = this.bhMarkers;
    out.length = 0;
    for (let i = 0; i < u.blackHoles.length; i++) {
      const bh = u.blackHoles[i];
      if (bh.systemStarId === u.current.starId) continue;
      let m = this.bhMarkerPool[i];
      if (!m) { m = { index: -1, id: bh.entry.id, name: bh.entry.name, dir: new Vector3(), mag: 0 }; this.bhMarkerPool[i] = m; }
      m.distKm = u.starRelative(bh.systemStarId, camPos, m.dir).length();
      m.dir.normalize();
      out.push(m);
    }
    return out;
  }

  private readonly bhMarkers: NamedStarScreen[] = [];
  private readonly bhMarkerPool: NamedStarScreen[] = [];

  private saveScreenshot(): void {
    try {
      const url = this.engine.renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      const stamp = this.time.formatDate().replace(/[: ]/g, '-');
      a.download = `yeits-${stamp}.png`;
      a.href = url;
      a.click();
      this.ui.showToast(_('Screenshot saved'));
    } catch {
      this.ui.showToast(_('Could not take a screenshot'));
    }
  }
}

async function boot(): Promise<void> {
  const loaderText = document.querySelector('#loader .loader-text');
  // the loading percentage: the start-up data downloads byte by byte, then the later steps
  const progress = new LoadProgress(document.querySelector<HTMLElement>('#loader .loader-fill'), document.querySelector<HTMLElement>('#loader .loader-pct'));
  progress.trackDownloads(import.meta.env.BASE_URL);
  try {
    await initI18n();
    applyDom();
    document.title = _('Deep Field — Explore the observable universe in your browser');
    if (loaderText) loaderText.textContent = _('Loading the star catalogue…');
    const base = import.meta.env.BASE_URL;
    const [catalog, exoplanets, deepSky, surveyGalaxies, brownDwarfs, binaries] = await Promise.all([
      StarCatalog.load(base),
      ExoplanetCatalog.load(base),
      // optional: without them the hand-made landmarks / galaxies remain
      loadDeepSky(base).catch((err) => { console.warn('deep-sky catalogue unavailable', err); return null; }),
      loadSurveyGalaxies(base).catch((err) => { console.warn('galaxy surveys unavailable', err); return null; }),
      loadBrownDwarfs(base).catch((err) => { console.warn('brown-dwarf catalogue unavailable', err); return null; }),
      loadBinaries(base).catch((err) => { console.warn('binary-star catalogue unavailable', err); return null; }),
    ]);
    progress.stopTracking();
    progress.step(88);
    if (loaderText) loaderText.textContent = _('Preparing the universe…');
    // building the App is one long task: let the new line reach the screen first
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const launch = parseLaunch();
    const app = new App(catalog, exoplanets, deepSky, surveyGalaxies, brownDwarfs, binaries);
    // Expose for debugging / console experiments
    (window as unknown as { yeits: App }).yeits = app;
    app.launch(launch);
    progress.step(94);
    // first visit, plain entry (no deep link): the introduction. Its shots are
    // visited once behind the loading screen first, so shaders compile and planets bake unseen
    // instead of stuttering the flights.
    const intro = !launch.target && !launch.open && Welcome.due;
    if (intro) {
      if (loaderText) loaderText.textContent = _('Preparing the scenes…');
      await app.welcome.prepare();
    } else {
      // the first view's programs compile behind the loader instead of freezing its first frame
      await app.settle(2, 2);
    }
    progress.done();
    app.ready();
    if (intro) app.welcome.start();
  } catch (err) {
    console.error(err);
    progress.stopTracking();
    if (loaderText) loaderText.textContent = `${_('Loading error')}: ${(err as Error).message}`;
  }
}

void boot();
