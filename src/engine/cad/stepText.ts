/**
 * R2 CP4 (§5) — STEP text / entity scanning.
 *
 * This build ships `STEPControl_Reader` but **no** `STEPCAFControl_Reader`
 * (CP0 §4), so Part names, the declared length unit and the assembly hierarchy
 * are recovered by scanning the STEP exchange text itself, in parallel with the
 * kernel transfer that yields the actual B-Rep.
 *
 * What is parsed here (ISO 10303-21 exchange structure):
 *   - FILE_SCHEMA / FILE_DESCRIPTION (AP242, AP214, …)
 *   - PRODUCT names
 *   - the declared length unit (mm/m/cm/inch/…) — the kernel already converts
 *     geometry to mm, so this is reported, not applied twice
 *   - NEXT_ASSEMBLY_USAGE_OCCURRENCE + ITEM_DEFINED_TRANSFORMATION +
 *     AXIS2_PLACEMENT_3D as a best-effort component hierarchy
 *
 * Nothing in this module touches the CAD kernel: it is pure TypeScript and runs
 * identically in Node tests, the browser worker and the acceptance report.
 */

export interface StepEntity {
  id: number;
  type: string;
  args: string[];
  raw: string;
}

export interface StepUnit {
  /** Declared length unit as written in the file. */
  code: 'mm' | 'm' | 'cm' | 'um' | 'inch' | 'ft' | 'unknown';
  /** Millimetres per declared unit (informational; the kernel returns mm). */
  millimetresPerUnit: number;
  /** Exchange entity text, e.g. `SI_UNIT(.MILLI.,.METRE.)`. */
  source: string;
}

export interface StepProduct {
  productId: string;
  name: string;
}

export interface StepComponent {
  /** PRODUCT_DEFINITION id of the component instance. */
  definitionId: number;
  name: string | null;
  /** PRODUCT name of this component. */
  productName: string | null;
  parentProductName: string | null;
  /**
   * 4×4 column-major transform of the child placement in the parent frame,
   * recovered from ITEM_DEFINED_TRANSFORMATION (ISO 10303-43 convention:
   * parent placement × inverse(child placement)). `null` when the file carries
   * no explicit transform.
   */
  transform: number[] | null;
}

export interface StepAssembly {
  products: StepProduct[];
  components: StepComponent[];
  /** True when the file carries at least one assembly relationship. */
  hasStructure: boolean;
  warning: string | null;
}

export interface StepTextInfo {
  schema: 'AP242' | 'AP214' | 'OTHER';
  fileSchema: string;
  entities: Map<number, StepEntity>;
  entityCount: number;
  products: StepProduct[];
  unit: StepUnit;
  assembly: StepAssembly;
}

/** Split an argument list at top-level commas (quotes and parentheses aware). */
export function splitArgs(raw: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quoted) {
      if (ch === "'" && raw[i + 1] === "'") i += 1;
      else if (ch === "'") quoted = false;
      continue;
    }
    if (ch === "'") quoted = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      out.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail.length > 0 || out.length > 0) out.push(tail);
  return out;
}

/** Unwrap a STEP string literal (`'LGP'` → `LGP`). */
export const stepString = (token: string | undefined): string | null => {
  if (!token) return null;
  const t = token.trim();
  if (t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return null;
};

/** Resolve `#123` to its numeric id. */
export const stepRef = (token: string | undefined): number | null => {
  if (!token) return null;
  const m = token.trim().match(/^#(\d+)$/);
  return m ? Number(m[1]) : null;
};

const BALANCED = (text: string, open: number): { body: string; end: number } | null => {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === "'" && text[i + 1] === "'") i += 1;
      else if (ch === "'") quoted = false;
      continue;
    }
    if (ch === "'") quoted = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return { body: text.slice(open + 1, i), end: i };
    }
  }
  return null;
};

/**
 * Parse every `#id=TYPE(args);` record. Complex entities (`#id=(A() B());`)
 * are kept as type `COMPLEX` with the raw body so unit scanning can still see
 * their nested SI_UNIT / LENGTH_UNIT clauses.
 */
export function parseStepEntities(text: string): Map<number, StepEntity> {
  const map = new Map<number, StepEntity>();
  const head = /#(\d+)\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = head.exec(text)) !== null) {
    const id = Number(m[1]);
    const after = m.index + m[0].length;
    // Complex entity: `#1=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));`
    if (text[after] === '(') {
      const balanced = BALANCED(text, after);
      if (!balanced) continue;
      map.set(id, { id, type: 'COMPLEX', args: [], raw: balanced.body });
      head.lastIndex = balanced.end + 1;
      continue;
    }
    const typeMatch = /^([A-Z0-9_]+)\s*\(/.exec(text.slice(after, after + 120));
    if (!typeMatch) continue;
    const open = after + typeMatch[0].length - 1;
    const balanced = BALANCED(text, open);
    if (!balanced) continue;
    map.set(id, {
      id,
      type: typeMatch[1],
      args: splitArgs(balanced.body),
      raw: `${typeMatch[1]}(${balanced.body})`,
    });
    head.lastIndex = balanced.end + 1;
  }
  return map;
}

const fileSchemaOf = (text: string): string =>
  text.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/)?.[1] ?? '';

const DECLARED_LENGTH_UNITS: Array<{ pattern: RegExp; unit: StepUnit }> = [
  { pattern: /SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/i, unit: { code: 'mm', millimetresPerUnit: 1, source: 'SI_UNIT(.MILLI.,.METRE.)' } },
  { pattern: /SI_UNIT\s*\(\s*\.CENTI\.\s*,\s*\.METRE\.\s*\)/i, unit: { code: 'cm', millimetresPerUnit: 10, source: 'SI_UNIT(.CENTI.,.METRE.)' } },
  { pattern: /SI_UNIT\s*\(\s*\.MICRO\.\s*,\s*\.METRE\.\s*\)/i, unit: { code: 'um', millimetresPerUnit: 1e-3, source: 'SI_UNIT(.MICRO.,.METRE.)' } },
  { pattern: /SI_UNIT\s*\(\s*\$?\s*,\s*\.METRE\.\s*\)/i, unit: { code: 'm', millimetresPerUnit: 1000, source: 'SI_UNIT($,.METRE.)' } },
  { pattern: /CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i, unit: { code: 'inch', millimetresPerUnit: 25.4, source: "CONVERSION_BASED_UNIT('INCH')" } },
  { pattern: /CONVERSION_BASED_UNIT\s*\(\s*'FOOT'/i, unit: { code: 'ft', millimetresPerUnit: 304.8, source: "CONVERSION_BASED_UNIT('FOOT')" } },
];

/** Declared length unit. The kernel normalises geometry to mm itself. */
export function stepUnit(text: string): StepUnit {
  for (const candidate of DECLARED_LENGTH_UNITS) {
    if (candidate.pattern.test(text)) return { ...candidate.unit };
  }
  return { code: 'unknown', millimetresPerUnit: 1, source: '(no length unit found — assuming mm)' };
}

export function stepProducts(entities: Map<number, StepEntity>): StepProduct[] {
  const out: StepProduct[] = [];
  for (const entity of entities.values()) {
    if (entity.type !== 'PRODUCT') continue;
    out.push({
      productId: stepString(entity.args[0]) ?? '',
      name: stepString(entity.args[1]) ?? stepString(entity.args[0]) ?? '',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Placement / assembly hierarchy (best effort)
// ---------------------------------------------------------------------------

interface Vec3Like { x: number; y: number; z: number }

const pointOf = (entities: Map<number, StepEntity>, token: string | undefined): Vec3Like | null => {
  const id = stepRef(token);
  if (id == null) return null;
  const entity = entities.get(id);
  if (!entity || entity.type !== 'CARTESIAN_POINT') return null;
  const coords = splitArgs(entity.args[1] ?? '').map(Number);
  if (coords.length < 3 || coords.some((v) => !Number.isFinite(v))) return null;
  return { x: coords[0], y: coords[1], z: coords[2] };
};

const directionOf = (entities: Map<number, StepEntity>, token: string | undefined): Vec3Like | null => {
  const id = stepRef(token);
  if (id == null) return null;
  const entity = entities.get(id);
  if (!entity || entity.type !== 'DIRECTION') return null;
  const coords = splitArgs(entity.args[1] ?? '').map(Number);
  if (coords.length < 3 || coords.some((v) => !Number.isFinite(v))) return null;
  return { x: coords[0], y: coords[1], z: coords[2] };
};

const norm = (v: Vec3Like): Vec3Like => {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const cross = (a: Vec3Like, b: Vec3Like): Vec3Like => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

/** Column-major 4×4 placement matrix of an AXIS2_PLACEMENT_3D. */
export function placementMatrix(entities: Map<number, StepEntity>, token: string | undefined): number[] | null {
  const id = stepRef(token);
  if (id == null) return null;
  const entity = entities.get(id);
  if (!entity || entity.type !== 'AXIS2_PLACEMENT_3D') return null;
  const origin = pointOf(entities, entity.args[1]) ?? { x: 0, y: 0, z: 0 };
  const axis = norm(directionOf(entities, entity.args[2]) ?? { x: 0, y: 0, z: 1 });
  const refDirRaw = directionOf(entities, entity.args[3]) ?? { x: 1, y: 0, z: 0 };
  const dot = refDirRaw.x * axis.x + refDirRaw.y * axis.y + refDirRaw.z * axis.z;
  let xAxis = norm({ x: refDirRaw.x - dot * axis.x, y: refDirRaw.y - dot * axis.y, z: refDirRaw.z - dot * axis.z });
  if (Math.hypot(xAxis.x, xAxis.y, xAxis.z) < 1e-9) xAxis = norm(cross(axis, { x: 0, y: 0, z: 1 }));
  const yAxis = norm(cross(axis, xAxis));
  return [
    xAxis.x, xAxis.y, xAxis.z, 0,
    yAxis.x, yAxis.y, yAxis.z, 0,
    axis.x, axis.y, axis.z, 0,
    origin.x, origin.y, origin.z, 1,
  ];
}

/** Invert a rigid (rotation + translation) column-major matrix. */
export function invertRigid(m: number[]): number[] {
  const r00 = m[0], r10 = m[1], r20 = m[2];
  const r01 = m[4], r11 = m[5], r21 = m[6];
  const r02 = m[8], r12 = m[9], r22 = m[10];
  const t0 = m[12], t1 = m[13], t2 = m[14];
  return [
    r00, r01, r02, 0,
    r10, r11, r12, 0,
    r20, r21, r22, 0,
    -(r00 * t0 + r10 * t1 + r20 * t2),
    -(r01 * t0 + r11 * t1 + r21 * t2),
    -(r02 * t0 + r12 * t1 + r22 * t2),
    1,
  ];
}

export function multiplyRigid(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

export function stepAssembly(entities: Map<number, StepEntity>, products: StepProduct[]): StepAssembly {
  // PRODUCT_DEFINITION_FORMATION(#product) and PRODUCT_DEFINITION(#pdf)
  const formationToProduct = new Map<number, number>();
  for (const entity of entities.values()) {
    if (entity.type !== 'PRODUCT_DEFINITION_FORMATION' && entity.type !== 'PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE') continue;
    const ref = stepRef(entity.args[entity.args.length - 1]);
    if (ref != null) formationToProduct.set(entity.id, ref);
  }
  const definitionToProduct = new Map<number, number>();
  for (const entity of entities.values()) {
    if (entity.type !== 'PRODUCT_DEFINITION') continue;
    const formation = stepRef(entity.args[3] ?? '');
    if (formation == null) continue;
    const product = formationToProduct.get(formation);
    if (product != null) definitionToProduct.set(entity.id, product);
  }
  const productName = new Map<number, string>();
  for (const entity of entities.values()) {
    if (entity.type !== 'PRODUCT') continue;
    productName.set(entity.id, stepString(entity.args[1]) ?? stepString(entity.args[0]) ?? `Product #${entity.id}`);
  }
  const nameOfDefinition = (defId: number | null): string | null => {
    if (defId == null) return null;
    const product = definitionToProduct.get(defId);
    return product != null ? productName.get(product) ?? null : null;
  };

  const components: StepComponent[] = [];
  for (const entity of entities.values()) {
    if (entity.type !== 'NEXT_ASSEMBLY_USAGE_OCCURRENCE') continue;
    const parent = stepRef(entity.args[0]);
    const child = stepRef(entity.args[1]);
    const transformId = stepRef(entity.args[2]);
    let transform: number[] | null = null;
    if (transformId != null) {
      const idt = entities.get(transformId);
      if (idt && idt.type === 'ITEM_DEFINED_TRANSFORMATION') {
        const parentPlacement = placementMatrix(entities, idt.args[2]);
        const childPlacement = placementMatrix(entities, idt.args[3]);
        if (parentPlacement && childPlacement) {
          transform = multiplyRigid(parentPlacement, invertRigid(childPlacement));
        }
      }
    }
    components.push({
      definitionId: child ?? -1,
      name: stepString(entity.args[3]) ?? stepString(entity.args[4]),
      productName: nameOfDefinition(child),
      parentProductName: nameOfDefinition(parent),
      transform,
    });
  }

  const hasStructure = components.length > 0;
  return {
    products,
    components,
    hasStructure,
    warning: hasStructure
      ? null
      : 'No NEXT_ASSEMBLY_USAGE_OCCURRENCE in the file — component names/placement were taken from PRODUCT order (flat or single-body exchange).',
  };
}

/** Full scan of a STEP exchange file. */
export function inspectStepText(text: string): StepTextInfo {
  const entities = parseStepEntities(text);
  const products = stepProducts(entities);
  const fileSchema = fileSchemaOf(text);
  const schema: StepTextInfo['schema'] = /AP242/i.test(fileSchema)
    ? 'AP242'
    : /AUTOMOTIVE_DESIGN|AP214/i.test(fileSchema)
      ? 'AP214'
      : 'OTHER';
  return {
    schema,
    fileSchema,
    entities,
    entityCount: entities.size,
    products,
    unit: stepUnit(text),
    assembly: stepAssembly(entities, products),
  };
}

/** SHA-256 of the STEP text — the imported geometry identity. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    // Deterministic fallback (not cryptographic) for environments without WebCrypto.
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < bytes.length; i += 1) {
      h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
      h2 = Math.imul(h2 + bytes[i], 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.repeat(4).slice(0, 64);
  }
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
