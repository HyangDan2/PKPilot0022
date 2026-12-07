import {
  AmbientLight,
  ArrowHelper,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Camera,
  CanvasTexture,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  GridHelper,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  LinearFilter,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  NormalBlending,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  Raycaster,
  RGBAFormat,
  Scene as ThreeScene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderer,
  WireframeGeometry,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { resolveDetectors } from '../engine/detector';
import { buildScene } from '../engine/geometry';
import { isGuardKind, lgpPart } from '../engine/parts';
import type { PartConfig } from '../engine/parts';
import type { ImportedMeshData } from '../engine/cad/imported';
import { snapDetectorX } from '../engine/remeasure';
import {
  extractionFrame,
  patternPreviewRaster,
  resolveExtraction,
  toWorldPoint,
} from '../engine/extraction';
import type { Scene } from '../engine/geometry';
import type { ProjectFile } from '../engine/project';
import type { RayPath, TraceBuffer } from '../engine/types';
import {
  buildSegmentColors,
  bufferStats,
  type ColorStats,
  type RayColorMode,
} from '../render/colors';

export type ThemeName = 'light' | 'dark';
export type ViewPreset = 'iso' | 'top' | 'side' | 'front';

export interface ViewSettings {
  projection: 'perspective' | 'orthographic';
  preset: ViewPreset;
  showGrid: boolean;
  showAxes: boolean;
  showLabels: boolean;
  lgpOpacity: number;
  showReflector: boolean;
  showRays: boolean;
  showShading: boolean;
  /** LGP body visibility (edges stay visible for orientation). */
  showLgp: boolean;
  /** Non-invasive detector planes in the viewport. */
  showDetectors: boolean;
  /** Optical Guard / imported Part bodies in the viewport (CP2). */
  showGuards: boolean;
  /** X section / clipping plane. */
  sectionEnabled: boolean;
  sectionX: number;
  colorMode: RayColorMode;
  rayOpacity: number;
  displayRays: number;
  /**
   * R2.1 CP2 — LGP Bottom Surface pattern visualisation (WP-03 §3.3):
   *   none    — no overlay
   *   dots    — Dot Preview (instanced discs, never optical geometry)
   *   heatmap — Probability Heatmap texture
   */
  patternVisualization: 'none' | 'dots' | 'heatmap';
  /** Increment to request a camera reset ("Fit"). */
  fitRequest?: number;
}

export interface PickResult {
  /** Ray hit (null when an object was picked instead). */
  rayIndex: number | null;
  segmentIndex: number | null;
  /**
   * Object selection key when the click did not hit a ray:
   *   lgp | led | reflector | shading | detector:<id>
   */
  object?: string;
}

const THEME = {
  light: {
    lgp: 0xa996e8,
    lgpEdge: 0x6d4bd8,
    reflector: 0xc9c4dd,
    reflectorEdge: 0x8b86a8,
    grid: 0xd8d4e8,
    gridCenter: 0xb9b2d4,
    led: 0xffe2a8,
    ledCore: 0xffb020,
    shading: 0xd97706,
    guard: 0x7d8596,
    text: 0x4c4a60,
    selected: 0x111827,
    marker: 0x6438d6,
  },
  dark: {
    lgp: 0x7c5cff,
    lgpEdge: 0xc4b5fd,
    reflector: 0x2a3354,
    reflectorEdge: 0x6d6a94,
    grid: 0x1e2745,
    gridCenter: 0x2e3a63,
    led: 0xffe2a8,
    ledCore: 0xffa726,
    shading: 0xfbbf24,
    guard: 0x64748b,
    text: 0xb7b3d0,
    selected: 0xffffff,
    marker: 0xc4b5fd,
  },
} as const;

type Palette = {
  lgp: number;
  lgpEdge: number;
  reflector: number;
  reflectorEdge: number;
  grid: number;
  gridCenter: number;
  led: number;
  ledCore: number;
  shading: number;
  guard: number;
  text: number;
  selected: number;
  marker: number;
};

const PRESET_DIR: Record<ViewPreset, Vector3> = {
  iso: new Vector3(1.15, -1.25, 0.9).normalize(),
  top: new Vector3(0, 0, 1),
  side: new Vector3(0, -1, 0),
  front: new Vector3(1, 0, 0),
};

const PRESET_UP: Record<ViewPreset, Vector3> = {
  iso: new Vector3(0, 0, 1),
  top: new Vector3(0, 1, 0),
  side: new Vector3(0, 0, 1),
  front: new Vector3(0, 0, 1),
};

/**
 * LUMINÉA 3D viewport.
 *
 * Renders the *same* Scene object the physics engine traces, so the picture can
 * never drift from the simulation. Camera movement never touches the engine.
 */
export class Workbench {
  private container: HTMLElement;
  private renderer: WebGLRenderer;
  private scene = new ThreeScene();
  private perspective: PerspectiveCamera;
  private orthographic: OrthographicCamera;
  private camera: Camera;
  private controls: OrbitControls | null = null;
  private geometryGroup = new Group();
  private detectorGroup = new Group();
  private rayGroup = new Group();
  /** R2.1 CP2 — LGP bottom pattern overlay (render only, never optical). */
  private patternGroup = new Group();
  private selectionGroup = new Group();
  private labelGroup = new Group();
  private gridGroup = new Group();
  private axisGroup = new Group();
  private raf = 0;
  private theme: ThemeName = 'light';
  private project: ProjectFile | null = null;
  /** CP4 — world-space tessellation of imported Parts, keyed by Part ID. */
  private importedMeshes: Record<string, ImportedMeshData | undefined> = {};
  /**
   * CP1 §2.3 — CAD Kernel tessellation of the native physical Parts, keyed by
   * Part ID. Every physical body (LGP, LED, Reflector, all Guards, extra CAD
   * Parts) is drawn from this mesh; the Box/Plane paths are only the analytic
   * B-Rep fallback used until the kernel has answered.
   */
  private nativeMeshes: Record<string, ImportedMeshData | undefined> = {};
  /** Evidence attribute: 'kernel' when every visible physical Part came from CAD. */
  private meshSource: 'kernel' | 'analytic' | 'mixed' = 'analytic';
  private opticalScene: Scene | null = null;
  private settings: ViewSettings = {
    projection: 'perspective',
    preset: 'iso',
    showGrid: true,
    showAxes: true,
    showLabels: true,
    lgpOpacity: 0.12,
    showReflector: true,
    showRays: true,
    showShading: true,
    showLgp: true,
    showDetectors: true,
    showGuards: true,
    sectionEnabled: false,
    sectionX: 15,
    colorMode: 'emission-angle',
    rayOpacity: 0.55,
    displayRays: 60,
    patternVisualization: 'none',
    fitRequest: 0,
  };
  private appliedFit = 0;
  private buffer: TraceBuffer | null = null;
  private colorStats: ColorStats = {
    maxEmission: 90,
    minPower: 1e-6,
    maxPower: 1,
    maxDistance: 1,
    sources: 5,
  };
  private detectorMeshes = new Map<string, { mesh: Mesh; border: LineSegments }>();
  private detectorDrag: {
    id: string;
    axis: 0 | 1 | 2;
    startPosition: number;
    startX: number;
    startY: number;
    mmPerPx: number;
    screenX: number;
    screenY: number;
    position: number;
  } | null = null;
  private detectorDragHandler: ((id: string, position: number, commit: boolean) => void) | null = null;
  private visibleSegments: Uint32Array = new Uint32Array(0);
  private visibleRaySet = new Set<number>();
  private pickHandler: ((pick: PickResult | null) => void) | null = null;
  private raycaster = new Raycaster();
  private pointerStart: { x: number; y: number } | null = null;
  private resizeObserver: ResizeObserver;
  private disposed = false;
  private appliedProjection: 'perspective' | 'orthographic' | null = null;
  private appliedPreset: ViewPreset | null = null;

  constructor(container: HTMLElement, theme: ThemeName, project: ProjectFile, settings: ViewSettings) {
    this.container = container;
    this.theme = theme;
    this.project = project;
    this.settings = settings;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearAlpha(0);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.setAttribute('data-testid', 'viewport-canvas');
    container.appendChild(this.renderer.domElement);

    const aspect = width / height;
    this.perspective = new PerspectiveCamera(38, aspect, 0.1, 4000);
    this.perspective.up.set(0, 0, 1);
    this.orthographic = new OrthographicCamera(-10, 10, 10, -10, -2000, 4000);
    this.orthographic.up.set(0, 0, 1);
    this.camera = this.orthographic; // replaced below by projection setting

    this.scene.add(
      this.geometryGroup,
      this.detectorGroup,
      this.rayGroup,
      this.selectionGroup,
      this.labelGroup,
      this.gridGroup,
      this.axisGroup,
      this.patternGroup,
    );
    this.applyClipping();

    const ambient = new AmbientLight(0xffffff, 1.25);
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(40, -30, 60);
    const fill = new DirectionalLight(0xffffff, 0.7);
    fill.position.set(-40, 30, 20);
    this.scene.add(ambient, key, fill);

    this.buildGeometry();
    this.applyCamera();
    this.bindPointer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.controls?.dispose();
    this.clearGroup(this.geometryGroup);
    this.clearGroup(this.detectorGroup);
    this.clearGroup(this.rayGroup);
    this.clearGroup(this.selectionGroup);
    this.clearGroup(this.labelGroup);
    this.clearGroup(this.gridGroup);
    this.clearGroup(this.axisGroup);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  onPick(handler: (pick: PickResult | null) => void): void {
    this.pickHandler = handler;
  }

  setTheme(theme: ThemeName): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.buildGeometry();
    this.rebuildRays();
  }

  setProject(project: ProjectFile): void {
    this.project = project;
    this.buildGeometry();
  }

  /** CP4/CP5 — imported CAD Bodies (world-space tessellation from the Worker). */
  setImportedMeshes(meshes: Record<string, ImportedMeshData | undefined>): void {
    this.importedMeshes = meshes;
    this.buildGeometry();
  }

  /** CP1 §2.3 — native Part tessellation from the CAD Kernel (CAD Worker). */
  setNativeMeshes(meshes: Record<string, ImportedMeshData | undefined>): void {
    this.nativeMeshes = meshes;
    this.buildGeometry();
  }

  /** Which geometry source the current picture was built from (UAT-01 evidence). */
  meshSourceReport(): 'kernel' | 'analytic' | 'mixed' {
    return this.meshSource;
  }

  /** World-space tessellation of one Part, if it belongs to the current revision. */
  private partMeshData(part: PartConfig): ImportedMeshData | null {
    const data =
      part.geometrySource === 'imported' ? this.importedMeshes[part.id] : this.nativeMeshes[part.id];
    if (!data || data.revision !== part.geometryRevision || data.positions.length === 0) return null;
    return data;
  }

  /** Mesh of a physical Part as a Three.js geometry (triangles + smooth normals). */
  private meshGeometry(data: ImportedMeshData): BufferGeometry {
    const geo = new BufferGeometry();
    const position = new Float32BufferAttribute(
      data.positions instanceof Float32Array ? data.positions : new Float32Array(data.positions),
      3,
    );
    geo.setAttribute('position', position);
    if (data.normals && data.normals.length === data.positions.length) {
      geo.setAttribute(
        'normal',
        new Float32BufferAttribute(
          data.normals instanceof Float32Array ? data.normals : new Float32Array(data.normals),
          3,
        ),
      );
    } else {
      geo.computeVertexNormals();
    }
    return geo;
  }

  setView(settings: ViewSettings): void {
    const previous = this.settings;
    this.settings = settings;
    if (
      previous.lgpOpacity !== settings.lgpOpacity ||
      previous.showReflector !== settings.showReflector ||
      previous.showShading !== settings.showShading ||
      previous.showLgp !== settings.showLgp ||
      previous.showDetectors !== settings.showDetectors ||
      previous.showGuards !== settings.showGuards ||
      previous.showLabels !== settings.showLabels ||
      previous.patternVisualization !== settings.patternVisualization
    ) {
      this.buildGeometry();
    }
    if (previous.sectionEnabled !== settings.sectionEnabled || previous.sectionX !== settings.sectionX) {
      this.applyClipping();
    }
    if (previous.showGrid !== settings.showGrid) this.applyVisibility();
    if (previous.showAxes !== settings.showAxes) this.applyVisibility();
    if (previous.projection !== settings.projection || previous.preset !== settings.preset) {
      this.applyCamera();
    }
    if (
      previous.colorMode !== settings.colorMode ||
      previous.rayOpacity !== settings.rayOpacity ||
      previous.displayRays !== settings.displayRays ||
      previous.showRays !== settings.showRays
    ) {
      this.rebuildRays();
    }
  }

  setRays(buffer: TraceBuffer | null): void {
    this.buffer = buffer;
    this.colorStats = buffer ? bufferStats(buffer) : this.colorStats;
    this.rebuildRays();
  }

  setSelection(path: RayPath | null, segmentIndex: number | null): void {
    this.clearGroup(this.selectionGroup);
    if (!path) return;
    const palette = THEME[this.theme];
    const positions: number[] = [];
    const vertices: number[] = [];
    for (const seg of path.segments) {
      positions.push(seg.start.x, seg.start.y, seg.start.z, seg.end.x, seg.end.y, seg.end.z);
      vertices.push(seg.end.x, seg.end.y, seg.end.z);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const mat = new LineBasicMaterial({
      color: palette.selected,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const lines = new LineSegments(geo, mat);
    lines.renderOrder = 30;
    this.selectionGroup.add(lines);

    const pointGeo = new BufferGeometry();
    pointGeo.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    const pointMat = new PointsMaterial({
      color: palette.marker,
      size: 3.2,
      sizeAttenuation: false,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const points = new Points(pointGeo, pointMat);
    points.renderOrder = 31;
    this.selectionGroup.add(points);

    const seg = segmentIndex != null ? path.segments[segmentIndex] : path.segments[path.segments.length - 1];
    if (seg) {
      const marker = new Mesh(
        new SphereGeometry(Math.max(0.16, (this.opticalScene?.bounds.radius ?? 10) * 0.012), 20, 14),
        new MeshBasicMaterial({ color: palette.marker, depthTest: false, transparent: true }),
      );
      marker.position.set(seg.end.x, seg.end.y, seg.end.z);
      marker.renderOrder = 32;
      this.selectionGroup.add(marker);
    }
  }

  setPickHandler(handler: (pick: PickResult | null) => void): void {
    this.pickHandler = handler;
  }

  /** CP3 — a detector drag previews from the trace cache and commits on release. */
  setDetectorDragHandler(handler: ((id: string, position: number, commit: boolean) => void) | null): void {
    this.detectorDragHandler = handler;
  }

  resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    this.perspective.aspect = aspect;
    this.perspective.updateProjectionMatrix();
    const r = (this.opticalScene?.bounds.radius ?? 20) * 1.25;
    this.orthographic.left = -r * aspect;
    this.orthographic.right = r * aspect;
    this.orthographic.top = r;
    this.orthographic.bottom = -r;
    this.orthographic.updateProjectionMatrix();
  }

  /**
   * Screen position (client px) of a detector plane's centre. Used by the UAT
   * harness to perform a real mouse Drag on the plane (UAT-05).
   */
  detectorScreenPoint(id: string): { x: number; y: number } | null {
    const entry = this.detectorMeshes.get(id);
    if (!entry) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = entry.mesh.position.clone().project(this.camera);
    return {
      x: rect.left + ((p.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - p.y) / 2) * rect.height,
    };
  }

  screenshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  // ---------------------------------------------------------------- internals

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.controls?.update();
    this.renderer.render(this.scene, this.camera);
  };

  private applyCamera(force = false): void {
    const { projection, preset } = this.settings;
    const boundsCenter = this.opticalScene?.bounds.center;
    const target = boundsCenter
      ? new Vector3(boundsCenter.x, boundsCenter.y, boundsCenter.z)
      : new Vector3(15, 0, 0);
    const radius = this.opticalScene?.bounds.radius ?? 20;
    // Fit both axes: a narrow (mobile) viewport needs a larger distance than the
    // vertical field of view alone would give, otherwise the model is cropped.
    const aspect = Math.max(
      0.2,
      this.container.clientWidth / Math.max(1, this.container.clientHeight),
    );
    const vFov = (this.perspective.fov * Math.PI) / 180;
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const distance = Math.max(radius * 2.7, (radius * 1.15) / Math.sin(Math.min(vFov, hFov) / 2));
    const cameraChanged = this.appliedProjection !== projection || !this.controls;
    const presetChanged = this.appliedPreset !== preset;

    const fitRequested = (this.settings.fitRequest ?? 0) !== this.appliedFit;
    if (!cameraChanged && !presetChanged && !force && !fitRequested) return;
    this.appliedFit = this.settings.fitRequest ?? 0;

    const cam = projection === 'perspective' ? this.perspective : this.orthographic;
    this.camera = cam;
    cam.up.copy(PRESET_UP[preset]);

    if (projection === 'orthographic') {
      const aspect = Math.max(
        0.2,
        this.container.clientWidth / Math.max(1, this.container.clientHeight),
      );
      const r = radius * 1.25;
      this.orthographic.left = -r * aspect;
      this.orthographic.right = r * aspect;
      this.orthographic.top = r;
      this.orthographic.bottom = -r;
      this.orthographic.updateProjectionMatrix();
    } else {
      this.perspective.aspect =
        this.container.clientWidth / Math.max(1, this.container.clientHeight);
      this.perspective.updateProjectionMatrix();
    }

    cam.position.copy(target).addScaledVector(PRESET_DIR[preset], distance);
    cam.lookAt(target);

    this.controls?.dispose();
    this.controls = new OrbitControls(cam, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.copy(target);
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = radius * 0.3;
    this.controls.maxDistance = radius * 20;
    this.controls.zoomSpeed = 0.9;
    this.controls.update();

    this.appliedProjection = projection;
    this.appliedPreset = preset;
  }

  private applyVisibility(): void {
    this.gridGroup.visible = this.settings.showGrid;
    this.axisGroup.visible = this.settings.showAxes;
    this.labelGroup.visible = this.settings.showLabels;
    this.rayGroup.visible = this.settings.showRays;
  }

  private clearGroup(group: Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      child.traverse((obj) => {
        const mesh = obj as Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = (mesh as unknown as { material?: Material | Material[] }).material;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else if (material) material.dispose();
      });
    }
  }

  private buildGeometry(): void {
    if (!this.project) return;
    const palette = THEME[this.theme];
    this.clearGroup(this.geometryGroup);
    this.clearGroup(this.detectorGroup);
    this.clearGroup(this.labelGroup);
    this.clearGroup(this.gridGroup);
    this.clearGroup(this.axisGroup);
    this.clearGroup(this.patternGroup);
    const scene = buildScene(this.project);
    this.opticalScene = scene;

    const { min, max } = scene.lgp;
    const size = new Vector3(max.x - min.x, max.y - min.y, max.z - min.z);
    const center = new Vector3((min.x + max.x) / 2, 0, 0);

    const kernelParts = this.buildKernelBodies(palette);
    const lgpReplaced =
      lgpPart(this.project)?.geometrySource === 'imported' || kernelParts.has('part-lgp');
    const lgpGeo = new BoxGeometry(size.x, size.y, size.z);
    const lgpMat = new MeshPhongMaterial({
      color: palette.lgp,
      emissive: new Color(palette.lgpEdge),
      emissiveIntensity: this.theme === 'dark' ? 0.12 : 0.05,
      transparent: true,
      opacity: this.settings.lgpOpacity,
      shininess: 70,
      specular: new Color(0xffffff),
      depthWrite: false,
      side: DoubleSide,
    });
    const lgp = new Mesh(lgpGeo, lgpMat);
    lgp.userData.object = 'lgp';
    lgp.position.copy(center);
    lgp.renderOrder = 1;
    lgp.visible = this.settings.showLgp && !lgpReplaced;
    if (!lgpReplaced) this.geometryGroup.add(lgp);
    else lgpGeo.dispose();

    const edgeMat = new LineBasicMaterial({
      color: palette.lgpEdge,
      transparent: true,
      opacity: 0.85,
    });
    if (!lgpReplaced) {
      const lgpEdges = new LineSegments(new EdgesGeometry(lgpGeo), edgeMat);
      lgpEdges.position.copy(center);
      lgpEdges.renderOrder = 2;
      this.geometryGroup.add(lgpEdges);
    }
    this.buildDetectors(palette);
    this.buildParts(palette);

    // Reflector (analytic fallback — the kernel body is drawn above)
    if (scene.reflector && this.settings.showReflector && !kernelParts.has('part-reflector')) {
      const r = scene.reflector;
      const w = r.xMax - r.xMin;
      const h = r.yMax - r.yMin;
      const geo = new PlaneGeometry(w, h);
      const mat = new MeshPhongMaterial({
        color: palette.reflector,
        emissive: new Color(palette.reflector),
        emissiveIntensity: this.theme === 'dark' ? 0.35 : 0.2,
        specular: new Color(0xffffff),
        shininess: 90,
        transparent: true,
        opacity: this.theme === 'dark' ? 0.45 : 0.55,
        side: DoubleSide,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      mesh.userData.object = 'reflector';
      mesh.position.set((r.xMin + r.xMax) / 2, (r.yMin + r.yMax) / 2, r.z);
      this.geometryGroup.add(mesh);
      const border = new LineSegments(
        new EdgesGeometry(geo),
        new LineBasicMaterial({ color: palette.reflectorEdge, transparent: true, opacity: 0.8 }),
      );
      border.position.copy(mesh.position);
      this.geometryGroup.add(border);
    }

    // LEDs (analytic fallback — the kernel bodies are drawn above)
    const led = this.project.lightSources[0];
    const ledX = -(led.gap + Math.max(0, led.offsetX));
    const kernelLeds = this.project.parts.some(
      (p) => p.kind === 'led' && kernelParts.has(p.id) && p.visible,
    );
    for (let i = 0; i < led.count && !kernelLeds; i++) {
      const y = (i - (led.count - 1) / 2) * led.pitch + led.offsetY;
      const geo = new BoxGeometry(0.7, led.emittingWidth, led.emittingHeight);
      const mat = new MeshPhongMaterial({
        color: palette.led,
        emissive: new Color(palette.ledCore),
        emissiveIntensity: 1.0,
        shininess: 40,
      });
      const mesh = new Mesh(geo, mat);
      mesh.userData.object = 'led';
      mesh.position.set(ledX - 0.35, y, led.offsetZ);
      this.geometryGroup.add(mesh);
    }

    // Shading area
    if (this.project.shading.length > 0 && this.settings.showShading) {
      const length = Math.min(this.project.shading.length, size.x);
      const geo = new PlaneGeometry(length, size.y);
      const physical = this.project.shading.mode !== 'reference';
      const mat = new MeshBasicMaterial({
        color: palette.shading,
        transparent: true,
        opacity: physical ? 0.24 : 0.1,
        side: DoubleSide,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      mesh.userData.object = 'shading';
      mesh.position.set(length / 2, 0, max.z + 0.01);
      mesh.renderOrder = 3;
      this.geometryGroup.add(mesh);
      const border = new LineSegments(
        new EdgesGeometry(geo),
        new LineBasicMaterial({ color: palette.shading, transparent: true, opacity: 0.9 }),
      );
      border.position.copy(mesh.position);
      this.geometryGroup.add(border);
    }

    this.buildPattern(palette);
    this.buildGrid(scene, palette);
    this.buildAxes(scene, palette);
    this.buildLabels(scene, palette);
    this.applyVisibility();
    this.applyCamera();
  }

  /**
   * R2.1 CP2 §3.3 — Pattern Visualization on the LGP Bottom Surface.
   *
   * `dots` draws an InstancedMesh of discs where P_ext > 0 and `heatmap` a
   * probability texture. Neither is added to the optical intersection solver:
   * the overlay lives in its own Group and carries no `userData.object`, so it
   * can never be picked, intersected or exported.
   */
  private buildPattern(palette: Palette): void {
    this.clearGroup(this.patternGroup);
    if (!this.project) return;
    const mode = this.settings.patternVisualization;
    if (mode === 'none' || !this.settings.showLgp) return;
    const resolved = resolveExtraction(this.project);
    if (!resolved.active) return;
    const frame = extractionFrame(this.project);
    const zPlane = -frame.thickness / 2 - 0.012;
    const quaternion = new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(
        new Vector3(frame.ax.x, frame.ax.y, frame.ax.z),
        new Vector3(frame.ay.x, frame.ay.y, frame.ay.z),
        new Vector3(frame.az.x, frame.az.y, frame.az.z),
      ),
    );
    const nx = mode === 'heatmap' ? 96 : 72;
    const ny = mode === 'heatmap' ? 48 : 36;
    const raster = patternPreviewRaster(this.project, resolved.config, nx, ny);
    if (mode === 'heatmap') {
      const data = new Uint8Array(nx * ny * 4);
      const color = new Color();
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const p = raster.values[j * nx + i];
          // Blue (0) → green → yellow → red (max): probability, not luminance.
          color.setHSL(0.62 * (1 - Math.min(1, Math.max(0, p))), 0.85, 0.35 + 0.25 * p);
          const o = (j * nx + i) * 4;
          data[o] = Math.round(color.r * 255);
          data[o + 1] = Math.round(color.g * 255);
          data[o + 2] = Math.round(color.b * 255);
          data[o + 3] = 235;
        }
      }
      const texture = new DataTexture(data, nx, ny, RGBAFormat, UnsignedByteType);
      texture.flipY = true;
      texture.minFilter = LinearFilter;
      texture.magFilter = LinearFilter;
      texture.needsUpdate = true;
      const geo = new PlaneGeometry(frame.length, frame.width);
      const mat = new MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.9,
        side: DoubleSide,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      const centre = toWorldPoint(frame, { x: frame.length / 2, y: 0, z: zPlane });
      mesh.position.set(centre.x, centre.y, centre.z);
      mesh.quaternion.copy(quaternion);
      mesh.renderOrder = 4;
      this.patternGroup.add(mesh);
      return;
    }
    // Dot preview
    const dotCount = raster.values.reduce((n, p) => n + (p > 0.01 ? 1 : 0), 0);
    if (dotCount === 0) return;
    const dotGeo = new SphereGeometry(Math.max(0.08, frame.length / 320), 6, 4);
    const dotMat = new MeshBasicMaterial({
      color: palette.marker ?? 0x7c4dff,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const instanced = new InstancedMesh(dotGeo, dotMat, Math.min(dotCount, 6000));
    const dummy = new Object3D();
    const tint = new Color();
    let k = 0;
    for (let j = 0; j < ny && k < instanced.count; j++) {
      for (let i = 0; i < nx && k < instanced.count; i++) {
        const p = raster.values[j * nx + i];
        if (p <= 0.01) continue;
        const local = {
          x: ((i + 0.5) / nx) * frame.length,
          y: -frame.width / 2 + ((j + 0.5) / ny) * frame.width,
          z: zPlane,
        };
        const world = toWorldPoint(frame, local);
        dummy.position.set(world.x, world.y, world.z);
        dummy.quaternion.copy(quaternion);
        const s = 0.6 + 0.9 * Math.min(1, p * 2);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        instanced.setMatrixAt(k, dummy.matrix);
        tint.setHSL(0.62 * (1 - Math.min(1, p)), 0.85, 0.55);
        instanced.setColorAt(k, tint);
        k++;
      }
    }
    instanced.count = k;
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    instanced.renderOrder = 4;
    this.patternGroup.add(instanced);
  }

  /**
   * CP1 §2.3 — draw every physical Part from its CAD Kernel tessellation.
   *
   * The rendered surface is the B-Rep surface: same triangles the kernel produced,
   * same Part revision the optical solver uses. Only the Virtual Detector, the
   * Axis Gizmo and the Shading Reference keep their Three.js primitives.
   */
  private buildKernelBodies(palette: Palette): Set<string> {
    const done = new Set<string>();
    if (!this.project) return done;
    let kernel = 0;
    let analytic = 0;
    for (const part of this.project.parts) {
      if (!part.visible) continue;
      if (part.kind === 'led-array') continue; // template, the instances are drawn
      const data = this.partMeshData(part);
      if (!data) {
        analytic += 1;
        continue;
      }
      kernel += 1;
      const geo = this.meshGeometry(data);
      let material: MeshPhongMaterial;
      let opacity = 1;
      let renderOrder = 2;
      switch (part.kind) {
        case 'lgp':
          opacity = this.settings.lgpOpacity;
          material = new MeshPhongMaterial({
            color: palette.lgp,
            emissive: new Color(palette.lgpEdge),
            emissiveIntensity: this.theme === 'dark' ? 0.12 : 0.05,
            transparent: true,
            opacity,
            shininess: 70,
            specular: new Color(0xffffff),
            depthWrite: false,
            side: DoubleSide,
          });
          renderOrder = 1;
          break;
        case 'reflector':
          opacity = this.theme === 'dark' ? 0.45 : 0.55;
          material = new MeshPhongMaterial({
            color: palette.reflector,
            emissive: new Color(palette.reflector),
            emissiveIntensity: this.theme === 'dark' ? 0.35 : 0.2,
            specular: new Color(0xffffff),
            shininess: 90,
            transparent: true,
            opacity,
            side: DoubleSide,
            depthWrite: false,
          });
          break;
        case 'led':
          material = new MeshPhongMaterial({
            color: palette.led,
            emissive: new Color(palette.ledCore),
            emissiveIntensity: 1.0,
            shininess: 40,
          });
          break;
        default:
          opacity = part.enabled ? (this.theme === 'dark' ? 0.3 : 0.22) : 0.08;
          material = new MeshPhongMaterial({
            color: palette.guard,
            emissive: new Color(palette.guard),
            emissiveIntensity: this.theme === 'dark' ? 0.2 : 0.08,
            transparent: true,
            opacity,
            side: DoubleSide,
            depthWrite: false,
          });
          break;
      }
      if (part.kind === 'lgp' && !this.settings.showLgp) material.visible = false;
      if (part.kind === 'reflector' && !this.settings.showReflector) material.visible = false;
      if (isGuardKind(part.kind) && !this.settings.showGuards) material.visible = false;
      const mesh = new Mesh(geo, material);
      mesh.userData.object =
        part.kind === 'lgp'
          ? 'lgp'
          : part.kind === 'reflector'
            ? 'reflector'
            : part.kind === 'led'
              ? 'led'
              : `part:${part.id}`;
      mesh.renderOrder = renderOrder;
      this.geometryGroup.add(mesh);
      if (part.kind === 'lgp' || isGuardKind(part.kind)) {
        const edges = new LineSegments(
          new EdgesGeometry(geo),
          new LineBasicMaterial({
            color: part.kind === 'lgp' ? palette.lgpEdge : palette.guard,
            transparent: true,
            opacity: part.kind === 'lgp' ? 0.5 : part.enabled ? 0.55 : 0.2,
          }),
        );
        edges.renderOrder = 3;
        this.geometryGroup.add(edges);
      }
      done.add(part.id);
    }
    this.meshSource = kernel > 0 && analytic === 0 ? 'kernel' : kernel > 0 ? 'mixed' : 'analytic';
    this.renderer.domElement.dataset.meshSource = this.meshSource;
    return done;
  }

  private buildDetectors(palette: Palette): void {
    this.detectorMeshes.clear();
    if (!this.project || !this.settings.showDetectors) return;
    const detectors = resolveDetectors(this.project).filter((d) => d.enabled);
    for (const d of detectors) {
      const width = d.uMax - d.uMin;
      const height = d.vMax - d.vMin;
      const geo = new PlaneGeometry(width, height);
      const color = d.primary ? palette.ledCore : 0x38bdf8;
      const mat = new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: d.primary ? 0.16 : 0.08,
        side: DoubleSide,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      const p = [0, 0, 0];
      p[d.uAxis] = (d.uMin + d.uMax) / 2;
      p[d.vAxis] = (d.vMin + d.vMax) / 2;
      p[d.axis] = d.position;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.userData.object = `detector:${d.id}`;
      // Orient the plane with its u axis along detector-u, v along detector-v
      // and its normal along the detector normal. (A single rotation about one
      // world axis used to leave YZ detectors 30 mm tall along Z.)
      const basis = new Matrix4().makeBasis(
        axisVector(d.uAxis),
        axisVector(d.vAxis),
        axisVector(d.axis),
      );
      mesh.quaternion.setFromRotationMatrix(basis);
      mesh.renderOrder = 4;
      this.detectorGroup.add(mesh);

      const border = new LineSegments(
        new EdgesGeometry(geo),
        new LineBasicMaterial({
          color,
          transparent: true,
          opacity: d.primary ? 0.9 : 0.55,
          depthTest: false,
        }),
      );
      border.position.copy(mesh.position);
      border.quaternion.copy(mesh.quaternion);
      border.renderOrder = 5;
      this.detectorGroup.add(border);
      this.detectorMeshes.set(d.id, { mesh, border });

      // Translation gizmo along the detector normal: the plane can be grabbed
      // either on its body or on this arrow (CP3 §9).
      const arrow = new ArrowHelper(
        axisVector(d.axis),
        mesh.position.clone(),
        4,
        color,
        1.2,
        0.7,
      );
      arrow.userData.object = `detector:${d.id}`;
      arrow.traverse((child) => {
        child.userData.object = `detector:${d.id}`;
      });
      this.detectorGroup.add(arrow);
    }
  }

  /** Build the Guard / imported Part bodies (CP2). */
  private buildParts(palette: Palette): void {
    if (!this.project || !this.settings.showGuards) return;
    for (const part of this.project.parts) {
      if (!part.visible) continue;
      if (this.partMeshData(part)) continue; // drawn from the CAD kernel mesh
      if (part.geometrySource === 'imported' && part.cad) {
        const data = this.importedMeshes[part.id];
        if (data && data.revision === part.geometryRevision && data.positions.length > 0) {
          const geo = new BufferGeometry();
          geo.setAttribute('position', new Float32BufferAttribute(data.positions, 3));
          const mat = new MeshPhongMaterial({
            color: palette.guard,
            emissive: new Color(palette.guard),
            emissiveIntensity: this.theme === 'dark' ? 0.2 : 0.08,
            transparent: true,
            opacity: part.enabled ? (this.theme === 'dark' ? 0.3 : 0.22) : 0.08,
            side: DoubleSide,
            depthWrite: false,
          });
          const mesh = new Mesh(geo, mat);
          mesh.userData.object = `part:${part.id}`;
          mesh.renderOrder = 2;
          this.geometryGroup.add(mesh);
          const wire = new LineSegments(
            new WireframeGeometry(geo),
            new LineBasicMaterial({
              color: palette.guard,
              transparent: true,
              opacity: part.enabled ? 0.55 : 0.2,
            }),
          );
          wire.userData.object = `part:${part.id}`;
          this.geometryGroup.add(wire);
        }
        continue;
      }
      if (!part.native) continue;
      if (!isGuardKind(part.kind) && part.kind !== 'imported') continue;
      const size = part.native.sizeMm;
      const geo = new BoxGeometry(size.x, size.y, size.z);
      const mat = new MeshPhongMaterial({
        color: palette.guard,
        emissive: new Color(palette.guard),
        emissiveIntensity: this.theme === 'dark' ? 0.2 : 0.08,
        transparent: true,
        opacity: part.enabled ? (this.theme === 'dark' ? 0.3 : 0.22) : 0.08,
        side: DoubleSide,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      mesh.userData.object = `part:${part.id}`;
      mesh.position.set(
        part.transform.positionMm.x,
        part.transform.positionMm.y,
        part.transform.positionMm.z,
      );
      mesh.rotation.set(
        (part.transform.rotationDeg.x * Math.PI) / 180,
        (part.transform.rotationDeg.y * Math.PI) / 180,
        (part.transform.rotationDeg.z * Math.PI) / 180,
      );
      mesh.renderOrder = 2;
      this.geometryGroup.add(mesh);
      const border = new LineSegments(
        new EdgesGeometry(geo),
        new LineBasicMaterial({
          color: palette.guard,
          transparent: true,
          opacity: part.enabled ? 0.85 : 0.3,
        }),
      );
      border.position.copy(mesh.position);
      border.rotation.copy(mesh.rotation);
      border.renderOrder = 3;
      this.geometryGroup.add(border);
      // Clicking a Guard selects the Part.
      border.userData.object = `part:${part.id}`;
    }
  }

  private applyClipping(): void {
    if (this.settings.sectionEnabled) {
      this.renderer.clippingPlanes = [
        new Plane(new Vector3(-1, 0, 0), this.settings.sectionX),
      ];
    } else {
      this.renderer.clippingPlanes = [];
    }
  }

  private buildGrid(scene: Scene, palette: Palette): void {
    const extent = Math.ceil(scene.bounds.radius * 2.6);
    const grid = new GridHelper(extent, extent * 2, palette.gridCenter, palette.grid);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(scene.bounds.center.x, 0, scene.bounds.min.z - 1.5);
    (grid.material as Material).transparent = true;
    (grid.material as Material).opacity = 0.55;
    this.gridGroup.add(grid);
  }

  private buildAxes(scene: Scene, palette: Palette): void {
    const origin = new Vector3(0, scene.lgp.min.y - 2, scene.bounds.min.z - 1.5);
    const len = Math.max(6, scene.bounds.radius * 0.6);
    const axes: Array<[Vector3, number, string]> = [
      [new Vector3(1, 0, 0), 0xe0475d, 'X'],
      [new Vector3(0, 1, 0), 0x1f9d55, 'Y'],
      [new Vector3(0, 0, 1), 0x2f6fed, 'Z'],
    ];
    for (const [dir, color, label] of axes) {
      const arrow = new ArrowHelper(dir, origin, len, color, len * 0.14, len * 0.07);
      this.axisGroup.add(arrow);
      this.axisGroup.add(this.makeLabel(label, origin.clone().addScaledVector(dir, len * 1.08), palette.text, 0.9));
    }
  }

  private buildLabels(scene: Scene, palette: Palette): void {
    const project = this.project!;
    const size = project.geometry.lgp;
    const top = new Vector3(size.length * 0.5, scene.lgp.max.y + 1.6, scene.lgp.max.z + 0.6);
    this.labelGroup.add(
      this.makeLabel(
        `LGP ${size.length} × ${size.width} × ${size.thickness} mm · n ${project.materials.lgp.refractiveIndex}`,
        top,
        palette.text,
      ),
    );
    const led = project.lightSources[0];
    this.labelGroup.add(
      this.makeLabel(
        `LED ×${led.count} · pitch ${led.pitch} mm`,
        new Vector3(-1.5, scene.lgp.min.y - 3.4, scene.lgp.max.z + 0.6),
        palette.text,
      ),
    );
    if (scene.reflector) {
      const r = scene.reflector;
      this.labelGroup.add(
        this.makeLabel(
          `Reflector R ${Math.round(project.reflectors[0].reflectance * 100)}% · gap ${project.reflectors[0].airGap} mm`,
          new Vector3((r.xMin + r.xMax) / 2, scene.lgp.max.y + 1.6, r.z - 1.4),
          palette.text,
        ),
      );
    }
    if (project.shading.length > 0) {
      this.labelGroup.add(
        this.makeLabel(
          `Shading ${project.shading.length} mm · ${
            project.shading.mode === 'reference'
              ? 'Reference'
              : project.shading.mode === 'reflecting'
                ? 'Reflecting'
                : 'Absorbing'
          }`,
          new Vector3(project.shading.length / 2, scene.lgp.max.y - 1.2, scene.lgp.max.z + 0.9),
          palette.shading,
        ),
      );
    }
  }

  private makeLabel(text: string, position: Vector3, color: number, scale = 1): Sprite {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const dpr = 2;
    const font = `600 ${13 * dpr}px -apple-system, "Segoe UI", system-ui, sans-serif`;
    ctx.font = font;
    const width = Math.ceil(ctx.measureText(text).width) + 16 * dpr;
    const height = 20 * dpr;
    canvas.width = width;
    canvas.height = height;
    ctx.font = font;
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.9;
    ctx.fillText(text, 8 * dpr, height / 2);
    const texture = new CanvasTexture(canvas);
    texture.minFilter = LinearFilter;
    const material = new SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new Sprite(material);
    const worldWidth = (width / dpr) * 0.035 * scale;
    sprite.scale.set(worldWidth, (height / dpr) * 0.035 * scale, 1);
    sprite.position.copy(position);
    sprite.renderOrder = 20;
    return sprite;
  }

  private rebuildRays(): void {
    this.clearGroup(this.rayGroup);
    this.visibleSegments = new Uint32Array(0);
    this.visibleRaySet.clear();
    const buffer = this.buffer;
    if (!buffer || buffer.count === 0 || !this.settings.showRays) return;

    let maxRay = 0;
    for (let i = 0; i < buffer.count; i++) maxRay = Math.max(maxRay, buffer.rayIndex[i]);
    const totalRays = maxRay + 1;
    const stride = Math.max(1, Math.ceil(totalRays / Math.max(1, this.settings.displayRays)));
    const visible = (rayIndex: number): boolean => rayIndex % stride === 0;

    let visibleCount = 0;
    for (let i = 0; i < buffer.count; i++) if (visible(buffer.rayIndex[i])) visibleCount++;
    const positions = new Float32Array(visibleCount * 6);
    const indices = new Uint32Array(visibleCount);
    let cursor = 0;
    for (let i = 0; i < buffer.count; i++) {
      if (!visible(buffer.rayIndex[i])) continue;
      positions[cursor * 6] = buffer.positions[i * 6];
      positions[cursor * 6 + 1] = buffer.positions[i * 6 + 1];
      positions[cursor * 6 + 2] = buffer.positions[i * 6 + 2];
      positions[cursor * 6 + 3] = buffer.positions[i * 6 + 3];
      positions[cursor * 6 + 4] = buffer.positions[i * 6 + 4];
      positions[cursor * 6 + 5] = buffer.positions[i * 6 + 5];
      indices[cursor] = i;
      cursor++;
    }
    this.visibleSegments = indices;
    for (let i = 0; i < buffer.count; i++) {
      if (visible(buffer.rayIndex[i])) this.visibleRaySet.add(buffer.rayIndex[i]);
    }

    const colors = buildSegmentColors(buffer, this.settings.colorMode, this.colorStats, visible);
    const filtered = new Float32Array(visibleCount * 3);
    for (let i = 0; i < visibleCount; i++) {
      const src = indices[i] * 3;
      filtered[i * 3] = colors[src];
      filtered[i * 3 + 1] = colors[src + 1];
      filtered[i * 3 + 2] = colors[src + 2];
    }

    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('color', new BufferAttribute(filtered, 3));
    const mat = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: this.settings.rayOpacity,
      depthWrite: false,
      blending: NormalBlending,
    });
    const lines = new LineSegments(geo, mat);
    lines.renderOrder = 10;
    this.rayGroup.add(lines);
    this.rayGroup.visible = this.settings.showRays;
  }

  private bindPointer(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.pointerStart = { x: e.clientX, y: e.clientY };
      const rect = el.getBoundingClientRect();
      const hit = this.pickDetectorAt(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      if (!hit) return;
      const entry = this.detectorMeshes.get(hit.id);
      if (!entry) return;
      // Screen-space direction of +1 mm along the detector normal.
      const p0 = entry.mesh.position.clone().project(this.camera);
      const p1 = entry.mesh.position.clone().add(axisVector(hit.axis)).project(this.camera);
      const sx = ((p1.x - p0.x) / 2) * rect.width;
      const sy = (-(p1.y - p0.y) / 2) * rect.height;
      const len = Math.hypot(sx, sy) || 1;
      this.detectorDrag = {
        id: hit.id,
        axis: hit.axis,
        startPosition: hit.position,
        startX: e.clientX,
        startY: e.clientY,
        mmPerPx: 1 / len,
        screenX: sx / len,
        screenY: sy / len,
        position: hit.position,
      };
      if (this.controls) this.controls.enabled = false;
      el.setPointerCapture?.(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      const drag = this.detectorDrag;
      if (!drag || !this.project) return;
      const px =
        (e.clientX - drag.startX) * drag.screenX + (e.clientY - drag.startY) * drag.screenY;
      const raw = drag.startPosition + px * drag.mmPerPx;
      // Snap to geometry (LGP faces, shading edge, Guard planes) within 0.4 mm.
      const snapped = snapDetectorX(this.project, raw, 0.4);
      const limit = this.project.geometry.lgp.length * 2;
      const position = Math.max(-limit, Math.min(limit, snapped.x));
      drag.position = position;
      const entry = this.detectorMeshes.get(drag.id);
      if (entry) {
        const key = drag.axis === 0 ? 'x' : drag.axis === 1 ? 'y' : 'z';
        entry.mesh.position[key] = position;
        entry.border.position[key] = position;
      }
      this.detectorDragHandler?.(drag.id, position, false);
    });
    const finishDrag = (): void => {
      const drag = this.detectorDrag;
      if (!drag) return;
      this.detectorDrag = null;
      if (this.controls) this.controls.enabled = true;
      this.detectorDragHandler?.(drag.id, drag.position, true);
    };
    el.addEventListener('pointerup', (e) => {
      if (this.detectorDrag) {
        finishDrag();
        this.pointerStart = null;
        return;
      }
      if (!this.pointerStart) return;
      const moved = Math.abs(e.clientX - this.pointerStart.x) + Math.abs(e.clientY - this.pointerStart.y);
      this.pointerStart = null;
      if (moved > 5) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const pick = this.pick(x, y, rect.width, rect.height);
      this.pickHandler?.(pick);
    });
    el.addEventListener('pointercancel', () => finishDrag());
  }

  private pickDetectorAt(
    x: number,
    y: number,
    width: number,
    height: number,
  ): { id: string; axis: 0 | 1 | 2; position: number } | null {
    if (!this.project || !this.settings.showDetectors) return null;
    const ndc = new Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.detectorGroup.children, true);
    for (const hit of hits) {
      const key = hit.object.userData?.object as string | undefined;
      if (!key?.startsWith('detector:')) continue;
      const id = key.slice('detector:'.length);
      const detector = resolveDetectors(this.project).find((d) => d.id === id);
      if (detector) return { id, axis: detector.axis, position: detector.position };
    }
    return null;
  }

  private pick(x: number, y: number, width: number, height: number): PickResult | null {
    const buffer = this.buffer;
    if (!buffer || this.visibleSegments.length === 0) return null;
    const cam = this.camera;
    const v = new Vector3();
    let best: { rayIndex: number; segmentIndex: number; dist: number } | null = null;
    const threshold = 7;
    for (let k = 0; k < this.visibleSegments.length; k++) {
      const i = this.visibleSegments[k];
      const o = i * 6;
      v.set(buffer.positions[o], buffer.positions[o + 1], buffer.positions[o + 2]).project(cam);
      const x1 = ((v.x + 1) / 2) * width;
      const y1 = ((1 - v.y) / 2) * height;
      v.set(buffer.positions[o + 3], buffer.positions[o + 4], buffer.positions[o + 5]).project(cam);
      const x2 = ((v.x + 1) / 2) * width;
      const y2 = ((1 - v.y) / 2) * height;
      const dist = distanceToSegment(x, y, x1, y1, x2, y2);
      if (dist < threshold && (!best || dist < best.dist)) {
        best = { rayIndex: buffer.rayIndex[i], segmentIndex: i, dist };
      }
    }
    if (best) return { rayIndex: best.rayIndex, segmentIndex: best.segmentIndex };

    // Object picking (Design workspace): closest tagged mesh under the pointer.
    const ndc = new Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets: import('three').Object3D[] = [];
    this.geometryGroup.traverse((child) => {
      if ((child as Mesh).isMesh && (child as Mesh).visible) targets.push(child);
    });
    this.detectorGroup.traverse((child) => {
      if ((child as Mesh).isMesh && (child as Mesh).visible) targets.push(child);
    });
    const hits = this.raycaster.intersectObjects(targets, false);
    const key = hits[0]?.object?.userData?.object as string | undefined;
    return key ? { rayIndex: null, segmentIndex: null, object: String(key) } : null;
  }
}

function axisVector(axis: 0 | 1 | 2): Vector3 {
  return axis === 0 ? new Vector3(1, 0, 0) : axis === 1 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
}

function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
