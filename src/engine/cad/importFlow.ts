/**
 * R2 CP4 (§5) — STEP Import application (project side).
 *
 * The CAD worker returns the bodies of one exchange file; this module decides
 * what a body becomes in the project:
 *
 *   Import as New Part   one Part per body (assembly stays split, never merged)
 *   Replace Existing Part the target Part keeps its ID and Optical Role, its
 *                        geometry becomes the body, and Face Mapping that
 *                        cannot be preserved is reported instead of inherited
 *
 * It also records the exchange text as a `cadSource`, so the B-Rep can be rebuilt
 * after a reload and exported again without a mesh round-trip.
 */
import type { ProjectFile } from '../project';
import type { CadSource } from '../project';
import type { PartConfig } from '../parts';
import { partById, replacePartGeometryWithCad, setPartOpticalRole } from '../parts';
import type { StepBodyMeta, StepImportResult } from './stepExchange';

export type StepImportMode = 'new-part' | 'replace';

export interface ApplyStepInput {
  fileName: string;
  mode: StepImportMode;
  /** Body to use for `replace` (default: the first body). */
  bodyId?: string;
  /** Target Part for `replace`. */
  targetPartId?: string;
  /** Assembly import: import every body (default) or only the chosen one. */
  allBodies?: boolean;
}

export interface ApplyStepReport {
  ok: boolean;
  mode: StepImportMode;
  created: Array<{ partId: string; name: string; bodyId: string }>;
  replaced: { partId: string; name: string; previousSource: string; bodyId: string } | null;
  /** Human-readable dimension / placement / unit / coordinate changes. */
  changes: string[];
  warnings: string[];
  cadSourceAdded: boolean;
  /** Bodies that already existed as a Part of the same source (no duplicate Part). */
  reused: string[];
}

const EPS = 1e-6;
const sameVec = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean =>
  Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS && Math.abs(a.z - b.z) < EPS;

const bodyIdFor = (result: StepImportResult, bodyId?: string): StepBodyMeta | null => {
  if (bodyId) return result.bodies.find((b) => b.bodyId === bodyId) ?? null;
  return result.bodies[0] ?? null;
};

/**
 * Place an imported body in the project frame.
 *
 * - LGP: the waveguide cavity frame is canonical (entrance X = 0, centre Z = 0),
 *   so the replacement is seated at (sizeX/2, 0, 0) and `geometry.lgp` follows
 *   its dimensions. A changed placement is reported, never silently absorbed.
 * - other Parts: the placement authored in the exchange file is kept
 *   (body centre), so a housing arrives where CAD put it.
 */
function placeBody(project: ProjectFile, part: PartConfig, body: StepBodyMeta): string[] {
  const changes: string[] = [];
  const size = { x: body.bbox.size[0], y: body.bbox.size[1], z: body.bbox.size[2] };
  if (part.kind === 'lgp') {
    const previous = { ...project.geometry.lgp };
    part.transform.positionMm = { x: size.x / 2, y: 0, z: 0 };
    part.transform.rotationDeg = { x: 0, y: 0, z: 0 };
    project.geometry.lgp.length = round(size.x);
    project.geometry.lgp.width = round(size.y);
    project.geometry.lgp.thickness = round(size.z);
    if (
      Math.abs(previous.length - size.x) > EPS ||
      Math.abs(previous.width - size.y) > EPS ||
      Math.abs(previous.thickness - size.z) > EPS
    ) {
      changes.push(
        `LGP 치수 변경: ${previous.length}×${previous.width}×${previous.thickness} mm → ${round(size.x)}×${round(size.y)}×${round(size.z)} mm`,
      );
    }
    changes.push('좌표계: LGP 캐비티 프레임으로 정규화 (입광면 X = 0, 중심 Z = 0)');
  } else {
    part.transform.positionMm = { ...body.centerMm };
    part.transform.rotationDeg = { x: 0, y: 0, z: 0 };
    if (Math.abs(body.centerMm.x) > EPS || Math.abs(body.centerMm.y) > EPS || Math.abs(body.centerMm.z) > EPS) {
      changes.push(
        `위치: STEP 좌표 (${round(body.centerMm.x)}, ${round(body.centerMm.y)}, ${round(body.centerMm.z)}) mm 로 배치`,
      );
    }
  }
  return changes;
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6;

function addCadSource(project: ProjectFile, result: StepImportResult, fileName: string, stepText: string): boolean {
  if (!Array.isArray(project.cadSources)) project.cadSources = [];
  if (project.cadSources.some((s) => s.hash === result.hash)) return false;
  const source: CadSource = {
    hash: result.hash,
    fileName,
    stepText,
    importedAt: new Date().toISOString(),
    bodyCount: result.bodies.length,
    unit: result.unit,
    schema: result.schema,
  };
  project.cadSources.push(source);
  return true;
}

/**
 * Apply one imported exchange file to the project.
 *
 * `stepText` must be the exact text the worker parsed (its hash is the geometry
 * identity stored in every Part).
 */
export function applyStepImport(
  project: ProjectFile,
  result: StepImportResult,
  stepText: string,
  input: ApplyStepInput,
): ApplyStepReport {
  const warnings = [...result.warnings];
  const created: ApplyStepReport['created'] = [];
  const reused: string[] = [];
  let replaced: ApplyStepReport['replaced'] = null;
  const changes: string[] = [];
  if (!result.ok || result.bodies.length === 0) {
    return {
      ok: false,
      mode: input.mode,
      created,
      replaced,
      changes,
      warnings: [...warnings, 'STEP 파일에서 CAD Body를 찾지 못했습니다.'],
      cadSourceAdded: false,
      reused,
    };
  }
  const cadSourceAdded = addCadSource(project, result, input.fileName, stepText);
  if (result.unit !== 'mm') {
    changes.push(`단위: 파일 선언 ${result.unit} — 커널이 mm 로 변환해 읽었습니다`);
  }
  if (!result.assembly.hasStructure) {
    warnings.push('STEP에 조립 구조(NEXT_ASSEMBLY_USAGE_OCCURRENCE)가 없어 PRODUCT 순서로 이름을 매핑했습니다.');
  }

  if (input.mode === 'replace') {
    const target = input.targetPartId ? partById(project, input.targetPartId) : null;
    if (!target) {
      return {
        ok: false,
        mode: 'replace',
        created,
        replaced,
        changes,
        warnings: [...warnings, '교체 대상 Part를 찾지 못했습니다.'],
        cadSourceAdded,
        reused,
      };
    }
    const body = bodyIdFor(result, input.bodyId);
    if (!body) {
      return {
        ok: false,
        mode: 'replace',
        created,
        replaced,
        changes,
        warnings: [...warnings, '선택한 Body를 찾지 못했습니다.'],
        cadSourceAdded,
        reused,
      };
    }
    if (result.bodies.length > 1) {
      warnings.push(
        `STEP에 Body가 ${result.bodies.length}개 있습니다 — ${body.name} 하나만 교체했습니다 (나머지는 Assembly Import로 추가).`,
      );
    }
    const previousSource = target.geometrySource === 'imported' ? `STEP ${target.cad?.bodyId}` : 'Native';
    const preserved =
      target.cad?.hash === result.hash &&
      target.cad?.bodyId === body.bodyId &&
      target.cad?.faceMapping === 'preserved';
    const facesLost = (target.faceRoles?.length ?? 0) > 0 && !preserved;
    replacePartGeometryWithCad(project, target.id, {
      sourceFile: input.fileName,
      bodyId: body.bodyId,
      units: 'mm',
      hash: result.hash,
      faceMapping: preserved ? 'preserved' : 'unavailable',
      faces: body.faces,
      bboxMm: {
        min: { x: body.bbox.min[0], y: body.bbox.min[1], z: body.bbox.min[2] },
        max: { x: body.bbox.max[0], y: body.bbox.max[1], z: body.bbox.max[2] },
        size: { x: body.bbox.size[0], y: body.bbox.size[1], z: body.bbox.size[2] },
      },
      sourceUnit: result.unit,
    });
    const placed = placeBody(project, target, body);
    changes.push(...placed);
    changes.push(`형상 출처: ${previousSource} → STEP ${body.name} (${body.faces} faces)`);
    if (!preserved) {
      changes.push('Face Mapping 보존 불가 — Face별 Optical Role을 재지정해야 합니다 (자동 승계하지 않음)');
      if (facesLost) warnings.push('이전 Face별 Optical Role/발광 Face를 지웠습니다 — Face를 다시 지정하세요.');
    }
    if (target.opticalRole === 'non-optical') {
      // Keep the Role the user had. A brand-new imported Part starts unassigned,
      // but replacing an existing Part is a geometry exchange, not a role reset.
      setPartOpticalRole(project, target.id, target.kind === 'lgp' ? 'dielectric' : 'non-optical');
    }
    replaced = {
      partId: target.id,
      name: target.name,
      previousSource,
      bodyId: body.bodyId,
    };
    return { ok: true, mode: 'replace', created, replaced, changes, warnings, cadSourceAdded, reused };
  }

  // Import as New Part (assembly import: one Part per body).
  const bodies = input.allBodies === false ? [bodyIdFor(result, input.bodyId)].filter((b): b is StepBodyMeta => b != null) : result.bodies;
  for (const body of bodies) {
    const existing = project.parts.find((p) => p.cad?.hash === result.hash && p.cad?.bodyId === body.bodyId);
    if (existing) {
      reused.push(existing.id);
      continue;
    }
    const seq = project.parts.length + 1;
    const part: PartConfig = {
      id: `part-step-${seq}-${created.length + 1}`,
      name: body.name || `STEP Part ${seq}`,
      kind: 'imported',
      geometrySource: 'imported',
      cad: {
        sourceFile: input.fileName,
        bodyId: body.bodyId,
        units: 'mm',
        hash: result.hash,
        faceMapping: 'unavailable',
        faces: body.faces,
        bboxMm: {
          min: { x: body.bbox.min[0], y: body.bbox.min[1], z: body.bbox.min[2] },
          max: { x: body.bbox.max[0], y: body.bbox.max[1], z: body.bbox.max[2] },
          size: { x: body.bbox.size[0], y: body.bbox.size[1], z: body.bbox.size[2] },
        },
        sourceUnit: result.unit,
      },
      transform: { positionMm: { ...body.centerMm }, rotationDeg: { x: 0, y: 0, z: 0 } },
      geometryRevision: 1,
      material: 'custom',
      // GEISLI never guesses an optical property: an imported Body stays
      // unassigned until an engineer picks a Role (CP5 §7).
      opticalRole: 'non-optical',
      opticalProperties: {},
      enabled: true,
      visible: true,
    };
    project.parts.push(part);
    created.push({ partId: part.id, name: part.name, bodyId: body.bodyId });
  }
  if (created.length > 0) {
    changes.push(`${created.length}개 CAD Body를 개별 Part로 가져왔습니다 (병합하지 않음)`);
    warnings.push('가져온 Body는 Optical Role이 지정되기 전까지 시뮬레이션에서 제외됩니다.');
  }
  if (reused.length > 0) warnings.push(`${reused.length}개 Body는 이미 같은 STEP으로 가져와 재사용했습니다.`);
  return { ok: created.length > 0 || reused.length > 0, mode: 'new-part', created, replaced, changes, warnings, cadSourceAdded, reused };
}

/** Format a short human summary of one import for the Status Bar / report. */
export function summarizeApply(report: ApplyStepReport): string {
  const bits: string[] = [];
  if (report.created.length) bits.push(`${report.created.length} Body → 신규 Part`);
  if (report.replaced) bits.push(`${report.replaced.name} 교체 (${report.replaced.previousSource} → STEP)`);
  if (report.reused.length) bits.push(`${report.reused.length} 재사용`);
  return bits.join(' · ') || 'STEP Import 결과 없음';
}

/** True when two bounding boxes describe the same size (round-trip check). */
export function sameSize(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  tolerance = 1e-4,
): boolean {
  return Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance && Math.abs(a.z - b.z) <= tolerance;
}

export { sameVec };
