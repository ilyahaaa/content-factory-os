import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import Workspace, { StudioWorkspace } from '../workspace';
import { sections } from '../demo';

export function generateStaticParams() {
  return sections.slice(1).map(section => ({ section }));
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const match = sections.find(item => item === section && item !== 'dashboard');
  if (!match) notFound();
  if (match === 'content-studio') {
    return <Suspense fallback={<Workspace section={match} />}><StudioWorkspace /></Suspense>;
  }
  return <Workspace section={match} />;
}
