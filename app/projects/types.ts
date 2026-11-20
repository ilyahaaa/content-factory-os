import type { Publication } from '../workflow.ts';

export type ProjectId = 'russia-real-cost' | 'second-demo';
export type ProjectConfig = {
  id: ProjectId;
  name: string;
  brandVoice: { voice: string; evidence: string };
  audience: string;
  channels: readonly string[];
  publications: readonly Publication[];
  tasks: readonly { title: string; owner: string; date: string }[];
};

export type ProjectSetup = Pick<ProjectConfig, 'name' | 'audience'> & { voice: string };
