'use client';

import { FormatField, StageForm, Submit, type FormState } from './forms';

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export function TelegramLinkForm({ action }: { action: Action }) {
  return <StageForm action={action}>{() => <>
    <label className="field">Verified Telegram user ID<input name="user" inputMode="numeric" required pattern="[1-9][0-9]{0,15}" /></label>
    <label className="field">Verified private chat ID<input name="chat" inputMode="numeric" required pattern="[1-9][0-9]{0,15}" /></label>
    <label><input name="commands" type="checkbox" /> Enable production commands for this member</label>
    <label className="field">Member Auth UUID for commands<input name="actor" maxLength={36} placeholder="Leave empty to use your Owner account" /></label>
    <Submit>Generate pairing code</Submit>
  </>}</StageForm>;
}

export function TelegramRevokeForm({ action, id }: { action: Action; id: string }) {
  return <StageForm action={action}>{() => <>
    <input name="connection" type="hidden" value={id} />
    <Submit secondary>Revoke link</Submit>
  </>}</StageForm>;
}

export function TelegramIdeaForm({ action, id }: { action: Action; id: string }) {
  return <StageForm action={action}>{() => <>
    <input name="idea" type="hidden" value={id} />
    <FormatField />
    <div className="action-row">
      <Submit operation="convert">Convert to draft</Submit>
      <Submit operation="dismiss" secondary>Dismiss idea</Submit>
    </div>
  </>}</StageForm>;
}
