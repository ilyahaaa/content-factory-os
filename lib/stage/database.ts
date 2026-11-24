import type { formats, Status } from '../../app/workflow.ts';

export type Role = 'owner' | 'editor' | 'reviewer';
export type Format = keyof typeof formats;
export type Scope = { tenant: string; project: string };

type Tenant = { id: string; name: string };
type Membership = { tenant_id: string; user_id: string; role: Role };
type Project = { tenant_id: string; id: string; name: string; editorial_timezone: string };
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

export type TelegramIdea = {
  tenant_id: string; project_id: string; id: string; bot_id: number; update_id: number; body: string;
  status: 'new' | 'dismissed' | 'converted'; publication_id: string | null;
  created_at: string; message_at: string;
};
export type TelegramConnection = {
  tenant_id: string; project_id: string; id: string; bot_id: number; telegram_user_id: number; telegram_chat_id: number;
  activated_at: string | null; revoked_at: string | null; pairing_expires_at: string;
};
export type TelegramDelivery = {
  tenant_id: string; project_id: string; bot_id: number; update_id: number;
  status: 'sending' | 'retry' | 'sent' | 'failed' | 'uncertain';
  retry_at: string; created_at: string;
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
      content_jobs: ReadOnlyTable<{
        id: string; tenant_id: string; project_id: string; format: string; status: string;
        attempt: number; failure: string | null; publication_id: string | null; created_at: string;
      }>;
      incoming_ideas: ReadOnlyTable<TelegramIdea>;
      telegram_connections: ReadOnlyTable<TelegramConnection>;
      telegram_deliveries: ReadOnlyTable<TelegramDelivery>;
    };
    Views: Record<never, never>;
    Functions: {
      cfos_create_project: { Args: ProjectArgs; Returns: string };
      cfos_apply_publication: { Args: PublicationArgs; Returns: string };
      cfos_telegram_request_link: {
        Args: { p_tenant: string; p_project: string; p_bot: number; p_user: string; p_chat: string }; Returns: string;
      };
      cfos_telegram_request_actor_link: {
        Args: { p_tenant: string; p_project: string; p_bot: number; p_user: string; p_chat: string; p_actor?: string };
        Returns: string;
      };
      cfos_telegram_revoke_link: {
        Args: { p_tenant: string; p_project: string; p_link: string }; Returns: boolean;
      };
      cfos_approved_export: {
        Args: { p_tenant: string; p_project: string; p_publication: string; p_revision: number };
        Returns: {
          schemaVersion: number; mode: 'manual'; idempotencyKey: string; tenant: string; project: string;
          publication: string; reviewRevision: number; title: string; body: string; format: Format;
        } | null;
      };
      cfos_telegram_triage: {
        Args: { p_tenant: string; p_project: string; p_idea: string; p_action: 'dismiss' | 'convert'; p_format?: Format };
        Returns: string | null;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
