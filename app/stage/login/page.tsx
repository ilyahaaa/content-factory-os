import { redirect } from 'next/navigation';
import { stageSession } from '../../../lib/stage/session';
import { signIn } from '../actions';
import { SignInForm } from '../forms';
import { StageUnavailable } from '../status';

export default async function LoginPage() {
  const session = await stageSession();
  if (session.status === 'ready') redirect('/stage');
  if (session.status === 'unconfigured') return <StageUnavailable configuration />;
  if (session.status === 'unavailable') return <StageUnavailable />;
  return <main className="main stage-main">
    <section className="panel detail-panel stage-login">
      <h1>Вход в Content Factory OS</h1>
      <p>Войдите с учётной записью, которую выдал администратор вашей организации.</p>
      <SignInForm action={signIn} />
    </section>
  </main>;
}
