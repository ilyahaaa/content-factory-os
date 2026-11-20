import type { formats, Status } from '../../app/workflow.ts';

export type Role = 'owner' | 'editor' | 'reviewer';
export type Format = keyof typeof formats;
export type Scope = { tenant: string; project: string };

type Tenant = { id: string; name: string };
type Membership = { tenant_id: string; user_id: string; role: Role };
type Project = { tenant_id: string; id: string; name: string };
type Brand = { tenant_id: string; project_id: string; audience: string; voice: string };
export type ServerPublication = {
  tenant_id: string; project_id: string; id: string; title: string; body: string;
  format: Format; status: Status; revision: number; scheduled_on: string | null;
  deleted_at: string | null; updated_at: string;
};
type Audit = {
  id: string; tenant_id: string; project_id: string; publication_id: string | null;
  action: string; actor_id: string; note: string | null; created_at: string; publication_revision: number | null;
};

export type PublicationArgs = {
  p_tenant: string; p_project: string; p_action: string; p_publication?: string; p_revision?: number;
  p_title?: string; p_body?: string; p_format?: Format; p_initial_status?: 'idea' | 'draft';
  p_note?: string; p_date?: string;
};
export type ProjectArgs = { p_tenant: string; p_name: string; p_audience: string; p_voice: string };

type ReadOnlyTable<Row> = { Row: Row; Insert: never; Update: never; Relationships: [] };
export type Database = {
  public: {
    Tables: {
      tenants: ReadOnlyTable<Tenant>;
      memberships: ReadOnlyTable<Membership>;
      projects: ReadOnlyTable<Project>;
      brand_configurations: ReadOnlyTable<Brand>;
      publications: ReadOnlyTable<ServerPublication>;
      audit_events: ReadOnlyTable<Audit>;
    };
    Views: Record<never, never>;
    Functions: {
      cfos_create_project: { Args: ProjectArgs; Returns: string };
      cfos_apply_publication: { Args: PublicationArgs; Returns: string };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
