export type ReportStatus = 'draft' | 'submitted' | 'approved' | 'issued';

export interface Report {
  id: string; company_id: string; job_id: string; report_number: string; template: string; method_code: string; title: string;
  status: ReportStatus; revision: number; content: Record<string, unknown>;
  technician_id: string | null; technician_signed_at: string | null; reviewer_id: string | null; reviewed_at: string | null; review_comment: string | null;
  issued_at: string | null; locked_at: string | null; voided_at: string | null; created_at: string; updated_at: string;
  job?: { job_number: string; title: string; client_id: string; site_id: string | null; client?: { name: string } | null; site?: { name: string } | null } | null;
  technician?: { full_name: string } | null; reviewer?: { full_name: string } | null;
}

export interface Reading {
  id: string; report_id: string; seq: number; location: string; value: number | null;
  nominal: number | null; min_allowed: number | null; comment: string | null; voided_at: string | null;
}

export interface ReportEquipment {
  id: string; equipment_id: string | null; description: string | null; snapshot: Record<string, unknown> | null; voided_at: string | null;
  equipment?: { category: string; make: string | null; model: string | null; serial_no: string; asset_no: string | null } | null;
}

export interface Issue {
  id: string; report_id: string; revision: number; issued_at: string; issued_to: string | null; content_hash: string;
  revision_reason: string | null; snapshot: Snapshot;
}

export interface Snapshot {
  report_number: string; revision: number; title: string; template: string; issued_at: string;
  method: { code: string; name: string };
  content: Record<string, unknown>;
  company: { name: string; abn: string | null; address: string | null; phone: string | null; email: string | null };
  client: { name: string; address: string | null };
  site: { name: string; address: string | null } | null;
  job: { job_number: string; client_po: string | null; title: string };
  technician: { name: string; signed_at: string; qualification: { scheme: string; level: number; cert_number: string | null } | null };
  reviewer: { name: string; reviewed_at: string; qualification: { scheme: string; level: number; cert_number: string | null } | null } | null;
  equipment: { category?: string; make?: string; model?: string; serial_no?: string; asset_no?: string; cal_due_on?: string; description?: string }[];
  readings: { location: string; value: number | null; nominal: number | null; min_allowed: number | null; comment: string | null }[];
}

export const STATUS_LABEL: Record<ReportStatus, string> = { draft: 'Draft', submitted: 'Awaiting review', approved: 'Approved — ready to issue', issued: 'Issued' };
