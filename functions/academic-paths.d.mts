export type PathRecord = { id: string; active: boolean; semesters?: number; programmeIds?: string[] };
export type Mapping = { active: boolean; verificationStatus?: string; campus: string; school: string; programme: string; branch: string };
export type Catalogue<R extends PathRecord, P extends Mapping> = { campuses: R[]; schools: R[]; programmes: R[]; branches: R[]; mappings: P[] };
export const academicDimensions: { campus: 'campuses'; school: 'schools'; programme: 'programmes'; branch: 'branches' };
export type Dimension = keyof typeof academicDimensions;
export type Target = Partial<Record<Dimension | 'year', string | readonly string[]>>;
export function academicYearChoices(semesters?: number): string[];
export function configuredPaths<R extends PathRecord, P extends Mapping>(master: Catalogue<R, P>): P[];
export function filterAcademicPaths<R extends PathRecord, P extends Mapping>(master: Catalogue<R, P>, filters?: Target): P[];
export function academicOptions<R extends PathRecord, P extends Mapping>(master: Catalogue<R, P>, dimension: Dimension, filters?: Target): R[];
export function validAcademicTarget<R extends PathRecord, P extends Mapping>(master: Catalogue<R, P>, target: Target): boolean;
export function retainAcademicTarget<R extends PathRecord, P extends Mapping, T extends Partial<Record<Dimension | 'year', string>>>(
  master: Catalogue<R, P>, target: T, changed: keyof T & (Dimension | 'year'), value: string): T;
