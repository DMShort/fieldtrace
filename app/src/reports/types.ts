export type PackStatus = 'planned' | 'in_progress' | 'done' | 'not_done' | 'replaced';
export type ChangeType = 'technique_change' | 'supplementary' | 'scope_change' | 'added';

export interface PackItem {
  id: string; company_id: string; job_id: string; seq: number; method_code: string; template: string; scope: string;
  standard: string | null; procedure: string | null; acceptance: string | null; extent: string | null; notes: string | null;
  status: PackStatus; change_type: ChangeType | null; change_reason: string | null; changed_at: string | null;
  related_item_id: string | null; procedure_id?: string | null; manager_reviewed_at: string | null; manager_note: string | null; voided_at: string | null;
  changer?: { full_name: string } | null;
  worksheets?: { id: string; status: 'draft' | 'completed'; voided_at: string | null }[];
}

export interface LibraryItem {
  id: string; name: string; method_code: string; template: string; standard: string | null; procedure: string | null;
  acceptance: string | null; extent: string | null; notes: string | null; voided_at: string | null;
  procedure_id?: string | null; client_id?: string | null; site_id?: string | null;
  proc?: { number: string; revision: string; status: 'draft' | 'approved' | 'superseded' | 'withdrawn' } | null;
  client?: { name: string } | null; site?: { name: string } | null;
}

export type WorksheetStatus = 'draft' | 'completed';
export interface Worksheet {
  id: string; company_id: string; job_id: string; pack_item_id: string; template: string; method_code: string;
  content: Record<string, unknown>; status: WorksheetStatus; technician_id: string | null; completed_at: string | null;
  locked_at: string | null; voided_at: string | null; updated_at: string;
  /** site = raw data sheet filled in on the job (Raw data module); office = results typed into the report. */
  entry: 'site' | 'office';
  revision: number; revision_reason: string | null; revised_at: string | null;
  reviser?: { full_name: string } | null;
  job?: { job_number: string; title: string; client?: { name: string } | null; site?: { name: string } | null } | null;
  item?: { scope: string; seq: number } | null;
  technician?: { full_name: string } | null;
}

export interface Row { id: string; seq: number; data: Record<string, unknown>; voided_at: string | null }

export interface WsEquipment {
  id: string; equipment_id: string | null; description: string | null; snapshot: Record<string, unknown> | null;
  equipment?: { category: string; make: string | null; model: string | null; serial_no: string; asset_no: string | null } | null;
}

export interface WsConsumable {
  id: string; consumable_id: string | null; description: string | null; batch_no: string | null; expires_on: string | null; snapshot: Record<string, unknown> | null;
  consumable?: { product: string; manufacturer: string | null; batch_no: string; expires_on: string | null } | null;
}

export type ReportStatus = 'draft' | 'submitted' | 'approved' | 'issued';
export interface Report {
  id: string; company_id: string; job_id: string; report_number: string; title: string; status: ReportStatus; revision: number;
  content: Record<string, unknown>; prepared_by: string | null; submitted_at: string | null; reviewer_id: string | null; reviewed_at: string | null;
  review_comment: string | null; issued_at: string | null; locked_at: string | null; voided_at: string | null; updated_at: string;
  assigned_reviewer_id: string | null; revision_reason: string | null; revised_at: string | null;
  job?: { job_number: string; title: string; client?: { name: string } | null; site?: { name: string } | null } | null;
  preparer?: { full_name: string } | null; reviewer?: { full_name: string } | null;
  assigned?: { full_name: string } | null; reviser?: { full_name: string } | null;
}

export interface Issue {
  id: string; report_id: string; revision: number; issued_at: string; issued_to: string | null; content_hash: string;
  revision_reason: string | null; snapshot: Snapshot;
}

export interface SnapshotSection {
  template: string; method: { code: string; name: string }; scope: string; content: Record<string, unknown>;
  technician: { name: string; completed_at: string; qualification: { scheme: string; level: number; cert_number: string | null } | null };
  equipment: { category?: string; make?: string; model?: string; serial_no?: string; asset_no?: string; cal_due_on?: string; description?: string }[];
  consumables: { product: string; manufacturer: string | null; batch_no: string | null; expires_on: string | null }[];
  rows: Record<string, unknown>[];
  photos?: { path: string; caption: string | null; sha256: string; mime: string; row: number | null; item: string | null }[];
}

export interface Snapshot {
  /** A preview of a report not yet issued (nothing frozen). */
  preview?: boolean;
  report_number: string; revision: number; title: string; issued_at: string; content: Record<string, unknown>;
  supersedes?: { revision: number; issued_at: string; reason: string | null; revised_by: string | null; revised_at: string | null } | null;
  company: { name: string; abn: string | null; address: string | null; phone: string | null; email: string | null; logo_path?: string; brand_colour?: string; footer?: string; accreditation?: { text: string; logo_path?: string } };
  client: { name: string; address: string | null };
  site: { name: string; address: string | null } | null;
  job: { job_number: string; client_po: string | null; title: string };
  reviewer: { name: string; reviewed_at: string; qualifications: { method: string; scheme?: string; level?: number; cert_number?: string | null }[] } | null;
  sections: SnapshotSection[];
}

export const STATUS_LABEL: Record<ReportStatus, string> = { draft: 'Draft', submitted: 'Awaiting review', approved: 'Approved — ready to issue', issued: 'Issued' };
export const PACK_STATUS_LABEL: Record<PackStatus, string> = { planned: 'To do', in_progress: 'In progress', done: 'Done', not_done: 'Not done', replaced: 'Replaced' };
export const CHANGE_LABEL: Record<ChangeType, string> = { technique_change: 'Technique changed', supplementary: 'Supplementary', scope_change: 'Scope changed', added: 'Added on site' };
