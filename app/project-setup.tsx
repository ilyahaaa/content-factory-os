'use client';

import { useState } from 'react';
import { validSetup } from './demo-store';
import type { ProjectSetup } from './projects/types';

export default function ProjectSetupWizard({ create }: { create: (setup: ProjectSetup) => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [audience, setAudience] = useState('');
  const [voice, setVoice] = useState('');
  const [error, setError] = useState('');
  const setup = { name: name.trim(), audience: audience.trim(), voice: voice.trim() };

  return <section className="panel detail-panel settings-panel" aria-labelledby="setup-heading">
    <h2 id="setup-heading">Set up a second demo project</h2>
    <p>Start with an empty workspace. Project data stays in this browser.</p>
    {step === 0 ? <button className="button primary" onClick={() => setStep(1)}>Start setup</button> :
      <form onSubmit={event => {
        event.preventDefault();
        if (step === 1 && setup.name) {
          setError('');
          setStep(2);
        } else if (step === 2 && validSetup(setup)) {
          create(setup);
        } else setError('Complete all fields before continuing.');
      }}>
        <fieldset key={step}>
          <legend>{step === 1 ? 'Step 1 of 2 · Project identity' : 'Step 2 of 2 · Editorial profile'}</legend>
          {step === 1 ? <label className="field">Project name<input autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label> :
            <>
              <label className="field">Audience<textarea autoFocus required maxLength={300} rows={3} value={audience} onChange={event => setAudience(event.target.value)} /></label>
              <label className="field">Brand voice<textarea required maxLength={300} rows={3} value={voice} onChange={event => setVoice(event.target.value)} /></label>
              <p>Channels · Threads and Instagram</p>
            </>}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="action-row">
          <button className="button secondary" type="button" onClick={() => { setError(''); setStep(step - 1); }}>{step === 1 ? 'Cancel' : 'Back'}</button>
          <button className="button primary" type="submit">{step === 1 ? 'Continue' : 'Create and switch'}</button>
        </div>
      </form>}
  </section>;
}
