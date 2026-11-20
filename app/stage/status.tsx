import Link from 'next/link';
import { appMode } from '../../lib/stage/config';

export function StageUnavailable({ configuration = false }: { configuration?: boolean }) {
  const demo = appMode() === 'demo';
  return <main className="main stage-main">
    <section className="panel detail-panel stage-login">
      <h1>{configuration ? 'Staging unavailable' : 'Connection unavailable'}</h1>
      <p>{configuration
        ? demo ? 'The server workspace is disabled in demo mode.' : 'Ask your administrator to configure staging authentication.'
        : 'The workspace service could not validate your session. Try again shortly.'}</p>
      {demo && <Link href="/" className="button secondary">Open browser demo</Link>}
    </section>
  </main>;
}
