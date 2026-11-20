import type { ProjectConfig, ProjectSetup } from './types.ts';

export function secondProject(setup: ProjectSetup): ProjectConfig {
  return {
    id: 'second-demo',
    name: setup.name,
    audience: setup.audience,
    brandVoice: { voice: setup.voice, evidence: 'Record sources and mark illustrative claims.' },
    channels: ['Threads', 'Instagram'],
    publications: [],
    tasks: [],
  };
}
