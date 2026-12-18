export type MediaUpload = { tenant_id:string;project_id:string;id:string;name:string;tags:string;rights:string;mime:string;bytes:number;
  state:'reserved'|'queued'|'ready'|'failed'|'deleting'; created_at:string; grant_until:string };
export type MediaJob = { tenant_id:string;project_id:string;id:string;asset:string;kind:'prepare'|'render'|'delete';
  publication:string|null;board_version:number|null;scene_index:number|null;detail:string|null;
  state:'queued'|'running'|'ready'|'failed'; attempts:number };
import type { Asset, Board } from '../production/multimedia';
import type { PublicReport, StoryContent, StoryKind, StoryVersion } from './storytelling';
import type { StrategyContent, StrategyKind, StrategyVersion } from './strategy-center';
import type { CurrencyVersion } from './currency';
import type { DailyMetrics } from './metrics';
import type { ProjectTemplate } from './project-template';
import type { formats, Status } from '../../app/workflow.ts';

export type VisualRecord = { tenant_id:string; project_id:string; publication_id:string; version:number;
  strategy_version:number; board:Board; status:'draft'|'awaiting'|'approved'; approved_at:string|null };
export type Role = 'owner' | 'editor' | 'reviewer';
export type Format = keyof typeof formats;
export type Scope = { tenant: string; project: string };

type Tenant = { id: string; name: string };
type Membership = { tenant_id: string; user_id: string; role: Role };
type Project = { tenant_id: string; id: string; name: string; editorial_timezone: string };
export type EditorialProfile = { language: 'en' | 'ru'; theme: 'midnight' | 'paper' | 'cobalt'; topic: string; pillars: string; monetization: string;
  platforms: ('threads' | 'instagram')[] };
export type ProjectStrategy = {
  audience: string; voice: string; strategy_revision: number; hook: string; cta: string;
  editorial_profile: EditorialProfile;
  evidence_notes: string; reviewed_source_url: string; reviewed_source_at: string | null;
};
type Brand = { tenant_id: string; project_id: string } & ProjectStrategy;
export type StrategyArgs = {
  p_tenant: string; p_project: string; p_revision: number; p_audience: string; p_voice: string;
  p_hook: string; p_cta: string; p_evidence_notes: string; p_reviewed_source_url: string; p_profile: EditorialProfile;
};
export type ServerPublication = {
  tenant_id: string; project_id: string; id: string; title: string; body: string;
  format: Format; status: Status; revision: number; planned_on?: string | null; scheduled_on: string | null;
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

export type StrategyEvent = {
  id: number; tenant_id: string; project_id: string; kind: StrategyKind; version: number;
  action: string; actor_id: string; note: string | null; created_at: string;
};

type ReadOnlyTable<Row> = { Row: Row; Insert: never; Update: never; Relationships: [] };
export type Database = {
  public: {
    Tables: {
      tenants: ReadOnlyTable<Tenant>;
      project_currency_versions: ReadOnlyTable<CurrencyVersion>;
      owner_editorial_time: ReadOnlyTable<{tenant_id:string;project_id:string;owner_id:string;day:string;minutes:number;operations:number}>;
      private_media_uploads: ReadOnlyTable<MediaUpload>;
      private_media_jobs: ReadOnlyTable<MediaJob>;
      multimedia_assets: ReadOnlyTable<Asset & { tenant_id:string;project_id:string;created_at:string }>;
      multimedia_boards: ReadOnlyTable<VisualRecord>;
      storytelling_versions: ReadOnlyTable<StoryVersion>;
      storytelling_publications: ReadOnlyTable<{
        tenant_id: string; project_id: string; publication_id: string; stream: string;
        report_revision: number; week_version: number; content_format: string;
      }>;
      strategy_center_versions: ReadOnlyTable<StrategyVersion>;
      strategy_center_events: ReadOnlyTable<StrategyEvent>;
      memberships: ReadOnlyTable<Membership>;
      projects: ReadOnlyTable<Project>;
      brand_configurations: ReadOnlyTable<Brand>;
      publications: ReadOnlyTable<ServerPublication>;
      audit_events: ReadOnlyTable<Audit>;
      publication_metrics: ReadOnlyTable<DailyMetrics & { tenant_id: string; project_id: string; publication_id: string }>;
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
      cfos_currency_save: {
        Args:{p_tenant:string;p_project:string;p_version:number;p_base:string;p_reporting:string;p_public:string;
          p_source:string;p_date:string;p_rate:string;p_url:string;p_step:number}; Returns:number
      };
      cfos_owner_time_save: {
        Args:{p_tenant:string;p_project:string;p_day:string;p_minutes:number;p_operations:number}; Returns:boolean
      };
      cfos_media_reserve: { Args:{p_tenant:string;p_project:string;p_asset:string;p_name:string;p_tags:string;p_rights:string;
        p_mime:string;p_bytes:number}; Returns:string };
      cfos_media_uploaded: { Args:{p_tenant:string;p_project:string;p_asset:string}; Returns:boolean };
      cfos_media_delete: { Args:{p_tenant:string;p_project:string;p_asset:string}; Returns:boolean };
      cfos_media_render: { Args:{p_tenant:string;p_project:string;p_publication:string;p_version:number;p_scene:number;
        p_plan:Record<string,unknown>;p_overlay:string}; Returns:string };
      cfos_multimedia_write: { Args:{p_tenant:string;p_project:string;p_publication:string;p_version:number;
        p_action:string;p_board?:Board}; Returns:number };
      cfos_media_upload: { Args:{p_tenant:string;p_project:string;p_name:string;p_tags:string;p_rights:string;p_mime:string;
        p_width:number;p_height:number;p_seconds:number;p_payload:string}; Returns:string };
      cfos_media_read: { Args:{p_tenant:string;p_project:string;p_asset:string}; Returns:string|null };
      cfos_media_clear: { Args:{p_tenant:string;p_project:string;p_asset:string}; Returns:boolean };
      cfos_storytelling_save: { Args: { p_tenant: string; p_project: string; p_kind: StoryKind;
        p_stream: string; p_revision: number; p_content: StoryContent; p_currency_version?:number }; Returns: number };
      cfos_storytelling_approve: { Args: { p_tenant: string; p_project: string; p_stream: string; p_revision: number }; Returns: number };
      cfos_story_public_report: { Args: { p_tenant: string; p_project: string; p_stream: string; p_revision: number }; Returns: PublicReport | null };
      cfos_story_produce: { Args: { p_tenant: string; p_project: string; p_stream: string; p_revision: number; p_format: string; p_order?: number[] }; Returns: string };
      cfos_strategy_center_write: {
        Args: { p_tenant: string; p_project: string; p_kind: StrategyKind; p_version: number; p_action: string;
          p_content?: StrategyContent; p_note?: string }; Returns: number;
      };
      cfos_create_project: { Args: ProjectArgs; Returns: string };
      cfos_plan_drafts: { Args: { p_tenant: string; p_project: string; p_revision: number; p_start: string;
        p_items: import('./month').PlanItem[] }; Returns: string[] };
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
      cfos_import_extended_metrics: { Args: { p_tenant: string; p_project: string; p_publication: string;
        p_day: string; p_views: number; p_reactions: number; p_comments: number; p_shares: number;
        p_reach: number | null; p_saves: number | null; p_clicks: number | null; p_follows: number | null };
        Returns: boolean };
      cfos_import_project_template: { Args: { p_tenant: string; p_template: ProjectTemplate }; Returns: string };
      cfos_export_project_template: { Args: { p_tenant: string; p_project: string }; Returns: ProjectTemplate | null };
      cfos_set_editorial_intent: {
        Args: { p_tenant: string; p_project: string; p_publication: string; p_revision: number; p_day: string | null };
        Returns: number;
      };
      cfos_update_project_profile: { Args: StrategyArgs; Returns: number };
      cfos_mock_publish: {
        Args: { p_tenant: string; p_project: string; p_publication: string; p_revision: number };
        Returns: { status: 'simulated'; channel: 'threads' | 'instagram'; scheduledOn: string; idempotencyKey: string };
      };
      cfos_strategy_launch_export: Database['public']['Functions']['cfos_approved_export'];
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
